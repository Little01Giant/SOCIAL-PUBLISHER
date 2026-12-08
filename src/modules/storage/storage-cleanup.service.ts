import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { monthOf, monthStart } from '../../common/utils/month.js';
import { Post, PostStatus, SourceType, type PostDocument } from '../queue/schemas/post.schema.js';
import { Tenant, type TenantDocument } from '../tenants/schemas/tenant.schema.js';
import { MEDIA_KEY_PATTERN } from './object-store.js';
import { ObjectStoreProvider } from './object-store.provider.js';

export interface CleanupOptions {
  /** Delete videos of posts scheduled BEFORE this moment. Cannot be later than the start of the current month. */
  readonly before: Date;
  /** Without it nothing is deleted; the report says what would be. */
  readonly apply: boolean;
}

export interface CleanupReport {
  readonly dryRun: boolean;
  readonly before: Date;
  /** Videos removed (or that would be). */
  readonly deleted: string[];
  /** Videos kept because a post using them is not published yet. */
  readonly kept: { key: string; notPublished: number }[];
  /** Objects under a tenant folder that no post refers to. Reported, never deleted. */
  readonly orphans: string[];
}

/**
 * Monthly cleanup: when a new month starts, the previous months' videos leave R2, which keeps storage
 * inside the free 10 GB. Only videos whose EVERY post is published are removed (a video shared by an
 * Instagram and a Facebook post stays until both are out), and only keys of the expected shape.
 */
@Injectable()
export class StorageCleanupService {
  private readonly logger = new Logger(StorageCleanupService.name);

  constructor(
    @InjectModel(Post.name) private readonly posts: Model<PostDocument>,
    @InjectModel(Tenant.name) private readonly tenants: Model<TenantDocument>,
    private readonly stores: ObjectStoreProvider,
  ) {}

  /** The default cutoff: the start of the current month in Ulaanbaatar. */
  static defaultBefore(now = new Date()): Date {
    return monthStart(monthOf(now));
  }

  async run(options: CleanupOptions, now = new Date()): Promise<CleanupReport> {
    if (options.before.getTime() > StorageCleanupService.defaultBefore(now).getTime()) {
      throw new Error('Refusing to clean up the current month or later: `before` cannot be after the start of this month');
    }
    const candidates = await this.posts
      .find({ sourceType: SourceType.R2, mediaKey: { $exists: true }, mediaDeletedAt: { $exists: false }, scheduledAt: { $lt: options.before } })
      .lean();
    const keys = [...new Set(candidates.map((post) => post.mediaKey).filter((key): key is string => Boolean(key)))];

    const deletable: string[] = [];
    const kept: CleanupReport['kept'] = [];
    for (const key of keys) {
      if (!MEDIA_KEY_PATTERN.test(key)) {
        this.logger.warn(`Skipping a key of unexpected shape: ${key}`);
        continue;
      }
      // Every post using the key counts, whatever its date: another account may still have to post it.
      const notPublished = await this.posts.countDocuments({ mediaKey: key, status: { $ne: PostStatus.PUBLISHED } });
      if (notPublished > 0) {
        kept.push({ key, notPublished });
      } else {
        deletable.push(key);
      }
    }

    const orphans = await this.findOrphans();
    const report: CleanupReport = { dryRun: !options.apply, before: options.before, deleted: deletable, kept, orphans };
    if (!options.apply || deletable.length === 0) {
      return report;
    }
    await this.stores.get().delete(deletable);
    // Only after R2 confirmed the delete: remember it, so a re-run does not look for them again.
    await this.posts.updateMany({ mediaKey: { $in: deletable } }, { $set: { mediaDeletedAt: new Date() } });
    this.logger.log(`Deleted ${deletable.length} video(s) older than ${options.before.toISOString()} from R2`);
    return report;
  }

  /** Objects in tenant folders that no post has as its mediaKey (for example an interrupted upload). */
  private async findOrphans(): Promise<string[]> {
    let store;
    try {
      store = this.stores.get();
    } catch {
      return [];
    }
    const referenced = new Set((await this.posts.distinct('mediaKey', { mediaKey: { $exists: true } })) as string[]);
    const orphans: string[] = [];
    for (const tenant of await this.tenants.find({}).lean()) {
      for (const key of await store.list(`${tenant.slug}/`)) {
        if (!referenced.has(key)) {
          orphans.push(key);
        }
      }
    }
    return orphans;
  }
}
