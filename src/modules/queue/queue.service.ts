import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { PublishContext, PublishOutcome } from '../platforms/platform-publisher.js';
import { PublisherRegistry } from '../platforms/publisher-registry.service.js';
import { MediaUrlService } from '../sources/media-url.service.js';
import { AccountsService } from '../tenants/accounts.service.js';
import { CONFIRM_AFTER_MS, MAX_RETRIES, STALE_LOCK_MS } from './queue.constants.js';
import { Post, PostStatus, SourceType, type PostDocument } from './schemas/post.schema.js';

/** The worker lost its lock (another run took the job over), so it must not touch the job again. */
class LockLostError extends Error {}

export interface DuePostPreview {
  readonly id: string;
  readonly platform: string;
  readonly fileName: string;
  readonly scheduledAt: Date;
}

/** Publishes due posts one at a time, for every tenant and platform. */
@Injectable()
export class QueueService {
  private readonly logger = new Logger(QueueService.name);
  private running = false;

  constructor(
    @InjectModel(Post.name) private readonly posts: Model<PostDocument>,
    private readonly accounts: AccountsService,
    private readonly publishers: PublisherRegistry,
    private readonly mediaUrls: MediaUrlService,
  ) {}

  /**
   * Which pending posts the queue may take now. A platform with its own scheduler (Facebook) takes posts up to its
   * lead time early; every other platform, including one without a publisher yet, only at the due time.
   */
  private dueFilter(now: Date): Record<string, unknown> {
    const leads = this.publishers.leadTimes();
    return {
      status: PostStatus.PENDING,
      sourceType: { $ne: SourceType.LOCAL },
      retryCount: { $lt: MAX_RETRIES },
      $or: [
        ...leads.map(({ platform, leadTimeMs }) => ({ platform, scheduledAt: { $lte: new Date(now.getTime() + leadTimeMs) } })),
        { platform: { $nin: leads.map((lead) => lead.platform) }, scheduledAt: { $lte: now } },
      ],
    };
  }

  /** Read-only: what the next run would publish. Nothing is claimed, locked or sent. */
  async previewDue(now = new Date()): Promise<DuePostPreview[]> {
    const due = await this.posts
      .find(this.dueFilter(now))
      .sort({ scheduledAt: 1 })
      .lean();
    return due.map((post) => ({
      id: String(post._id),
      platform: post.platform,
      fileName: post.fileName,
      scheduledAt: post.scheduledAt,
    }));
  }

  /** Publishes due posts. A trigger that arrives while a run is active does nothing. */
  async processQueue(): Promise<void> {
    if (this.running) {
      this.logger.log('Queue is already running; trigger ignored');
      return;
    }
    this.running = true;
    try {
      await this.confirmScheduled();
      // Each job gets one attempt per run, so a failure is retried by a later trigger, not immediately.
      const attempted: Types.ObjectId[] = [];
      for (let job = await this.claimNext(attempted); job; job = await this.claimNext(attempted)) {
        attempted.push(job._id as Types.ObjectId);
        await this.processJob(job);
      }
    } finally {
      this.running = false;
    }
  }

  /** Posts Facebook scheduled itself: once their time has passed, ask Facebook whether they went live. */
  private async confirmScheduled(now = new Date()): Promise<void> {
    const waiting = await this.posts
      .find({ status: PostStatus.SCHEDULED, scheduledAt: { $lte: new Date(now.getTime() - CONFIRM_AFTER_MS) } })
      .sort({ scheduledAt: 1 })
      .limit(100);
    for (const post of waiting) {
      try {
        const publisher = this.publishers.get(post.platform);
        if (!publisher.confirmPublished || !post.externalId) {
          continue;
        }
        const account = await this.accounts.getPublishingAccount(post.accountId);
        if (await publisher.confirmPublished(account.credentials, post.externalId)) {
          await this.posts.updateOne({ _id: post._id, status: PostStatus.SCHEDULED }, { $set: { status: PostStatus.PUBLISHED, publishedAt: post.scheduledAt } });
          this.logger.log(`Confirmed ${post.fileName} (${post.platform}) went live`);
        }
      } catch (error) {
        this.logger.warn(`Could not confirm ${post.fileName}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  /** Atomically locks the oldest due job, or one orphaned in `processing` by a restart. */
  private async claimNext(exclude: Types.ObjectId[]): Promise<PostDocument | null> {
    const now = new Date();
    const staleBefore = new Date(now.getTime() - STALE_LOCK_MS);
    // A recovered job counts as a failed attempt, so one that keeps killing the server cannot loop forever.
    const recovered = await this.posts.findOneAndUpdate(
      { _id: { $nin: exclude }, status: PostStatus.PROCESSING, lockedAt: { $lt: staleBefore } },
      { $set: { lockedAt: now }, $inc: { retryCount: 1 } },
      { returnDocument: 'after', sort: { scheduledAt: 1 } },
    );
    if (recovered) {
      this.logger.warn(`Recovering stale job ${recovered.fileName}`);
      return recovered;
    }
    return this.posts.findOneAndUpdate(
      { _id: { $nin: exclude }, ...this.dueFilter(now) },
      { $set: { status: PostStatus.PROCESSING, lockedAt: now } },
      { returnDocument: 'after', sort: { scheduledAt: 1 } },
    );
  }

  private async processJob(job: PostDocument): Promise<void> {
    let context: PublishContext | undefined;
    try {
      context = await this.buildContext(job);
      const outcome = await this.publishers.get(job.platform).publish(context);
      await this.markPublished(job, outcome);
    } catch (error) {
      if (error instanceof LockLostError) {
        this.logger.warn(error.message);
        return;
      }
      await this.handleFailure(job, context, error instanceof Error ? error.message : String(error));
    }
  }

  private async buildContext(job: PostDocument): Promise<PublishContext> {
    const account = await this.accounts.getPublishingAccount(job.accountId);
    return {
      credentials: account.credentials,
      accountExternalId: account.externalId,
      videoUrl: await this.mediaUrls.urlFor(job),
      scheduledAt: job.scheduledAt,
      caption: job.caption,
      fileName: job.fileName,
      containerId: job.containerId,
      retryCount: job.retryCount,
      previousError: job.errorMessage,
      rememberContainer: async (containerId) => {
        job.containerId = containerId;
        await this.holdLock(job, { containerId });
      },
      renewLock: () => this.holdLock(job),
      saveCredentials: (credentials) => this.accounts.updateCredentials(job.accountId, credentials),
    };
  }

  /** Renews the lock (saving `changes` with it), proving this worker still owns the job. */
  private async holdLock(job: PostDocument, changes: { containerId?: string } = {}): Promise<void> {
    const lockedAt = new Date();
    const result = await this.posts.updateOne(
      { _id: job._id, status: PostStatus.PROCESSING, lockedAt: job.lockedAt },
      { $set: { ...changes, lockedAt } },
    );
    if (result.matchedCount === 0) {
      throw new LockLostError(`Lock on ${job.fileName} was taken over; leaving it alone`);
    }
    job.lockedAt = lockedAt;
  }

  private async markPublished(job: PostDocument, outcome: PublishOutcome): Promise<void> {
    const { scheduled, externalId } = outcome;
    await this.posts.updateOne(
      { _id: job._id, lockedAt: job.lockedAt },
      {
        $set: {
          status: scheduled ? PostStatus.SCHEDULED : PostStatus.PUBLISHED,
          ...(scheduled ? {} : { publishedAt: new Date() }),
          lockedAt: null,
          ...(externalId ? { externalId } : {}),
        },
        $unset: { errorMessage: 1 },
      },
    );
    this.logger.log(`${scheduled ? 'Scheduled' : 'Published'} ${job.fileName} (${job.platform})${externalId ? ` as ${externalId}` : ''}`);
  }

  private async handleFailure(job: PostDocument, context: PublishContext | undefined, message: string): Promise<void> {
    // The publish call can succeed on the platform's side while its response is lost.
    const recovered = context ? await this.publishers.get(job.platform).recover(context).catch(() => null) : null;
    if (recovered) {
      await this.markPublished(job, recovered);
      return;
    }
    // A recovered job was already counted when it was claimed, hence the cap.
    const retryCount = Math.min(job.retryCount + 1, MAX_RETRIES);
    await this.posts.updateOne(
      { _id: job._id, lockedAt: job.lockedAt },
      {
        $set: {
          retryCount,
          errorMessage: message,
          status: retryCount < MAX_RETRIES ? PostStatus.PENDING : PostStatus.FAILED,
          lockedAt: null,
        },
      },
    );
    this.logger.error(`Publishing ${job.fileName} failed (attempt ${retryCount}/${MAX_RETRIES}): ${message}`);
  }
}
