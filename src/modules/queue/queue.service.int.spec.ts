import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Types, type Model } from 'mongoose';
import type { PlatformPublisher, PublishContext, PublishOutcome } from '../platforms/platform-publisher.js';
import { PublisherRegistry } from '../platforms/publisher-registry.service.js';
import { MediaUrlService } from '../sources/media-url.service.js';
import { AccountsService } from '../tenants/accounts.service.js';
import { Platform } from '../tenants/schemas/account.schema.js';
import { QueueService } from './queue.service.js';
import { Post, PostSchema, PostStatus, SourceType, type PostDocument } from './schemas/post.schema.js';

let mongo: MongoMemoryServer;
let posts: Model<PostDocument>;

const tenantId = new Types.ObjectId();
const accountId = new Types.ObjectId();
const past = (minutes: number): Date => new Date(Date.now() - minutes * 60_000);

function makePost(fileId: string, overrides: Record<string, unknown> = {}): Promise<PostDocument> {
  return posts.create({
    tenantId,
    accountId,
    platform: Platform.INSTAGRAM,
    sourceType: SourceType.DRIVE,
    sourceFileId: fileId,
    fileName: `${fileId}.mp4`,
    caption: 'caption',
    scheduledAt: past(5),
    ...overrides,
  });
}

/** A publisher whose behaviour a test controls; counts calls so double posting is visible. */
function fakePublisher(
  behaviour: (context: PublishContext) => Promise<PublishOutcome>,
  recover?: () => Promise<PublishOutcome | null>,
  extra: Partial<PlatformPublisher> = {},
) {
  const calls: PublishContext[] = [];
  const publisher: PlatformPublisher = {
    platform: Platform.INSTAGRAM,
    leadTimeMs: 0,
    publish: async (context) => {
      calls.push(context);
      return behaviour(context);
    },
    recover: recover ?? (async () => null),
    ...extra,
  };
  return { publisher, calls };
}

function makeQueue(publisher: PlatformPublisher): QueueService {
  const accounts = {
    getPublishingAccount: async () => ({ platform: Platform.INSTAGRAM, externalId: 'ig-1', credentials: '{"accessToken":"t"}' }),
  } as unknown as AccountsService;
  const registry = {
    get: () => publisher,
    leadTimes: () => [{ platform: publisher.platform, leadTimeMs: publisher.leadTimeMs }],
  } as unknown as PublisherRegistry;
  const urls = {
    urlFor: (source: { sourceType: SourceType; sourceFileId: string; mediaKey?: string }) =>
      source.sourceType === SourceType.R2 ? `https://r2.test/${source.mediaKey}` : `https://example.test/${source.sourceFileId}`,
  } as unknown as MediaUrlService;
  return new QueueService(posts, accounts, registry, urls);
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('queue-test'));
  posts = mongoose.model(Post.name, PostSchema) as unknown as Model<PostDocument>;
  await posts.createIndexes();
}, 120_000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await posts.deleteMany({});
});

describe('Post unique index', () => {
  it('rejects the same file twice for one account but allows it for another account', async () => {
    await makePost('dup');
    await expect(makePost('dup')).rejects.toMatchObject({ code: 11000 });
    await expect(makePost('dup', { accountId: new Types.ObjectId() })).resolves.toBeDefined();
  });
});

describe('QueueService', () => {
  it('publishes a due post once, hands the publisher the video URL, and leaves future posts alone', async () => {
    const due = await makePost('due');
    const future = await makePost('later', { scheduledAt: new Date(Date.now() + 3_600_000) });
    const { publisher, calls } = fakePublisher(async () => ({ externalId: 'media-1' }));

    await makeQueue(publisher).processQueue();

    const published = await posts.findById(due._id).lean();
    expect(published).toMatchObject({ status: PostStatus.PUBLISHED, externalId: 'media-1', lockedAt: null });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ videoUrl: 'https://example.test/due', accountExternalId: 'ig-1', caption: 'caption' });
    expect((await posts.findById(future._id).lean())?.status).toBe(PostStatus.PENDING);
  });

  it('hands a post to a platform with its own scheduler early, and marks it scheduled, not published', async () => {
    const day = 86_400_000;
    const soon = await makePost('soon', { scheduledAt: new Date(Date.now() + 10 * day) });
    const far = await makePost('far', { scheduledAt: new Date(Date.now() + 40 * day) });
    const { publisher, calls } = fakePublisher(async () => ({ externalId: 'fb-1', scheduled: true }), undefined, { leadTimeMs: 28 * day });

    await makeQueue(publisher).processQueue();

    expect(calls).toHaveLength(1);
    expect(calls[0]?.scheduledAt.getTime()).toBe(soon.scheduledAt.getTime());
    expect(await posts.findById(soon._id).lean()).toMatchObject({ status: PostStatus.SCHEDULED, externalId: 'fb-1', lockedAt: null });
    expect((await posts.findById(soon._id).lean())?.publishedAt).toBeUndefined();
    expect((await posts.findById(far._id).lean())?.status).toBe(PostStatus.PENDING);
  });

  it('does not hand a future post to a platform that publishes instantly', async () => {
    await makePost('later', { scheduledAt: new Date(Date.now() + 3 * 86_400_000) });
    const { publisher, calls } = fakePublisher(async () => ({ externalId: 'x' }));

    await makeQueue(publisher).processQueue();

    expect(calls).toHaveLength(0);
  });

  it('marks a scheduled post published once the platform confirms it went live, not before', async () => {
    const past = await makePost('gone-live', { status: PostStatus.SCHEDULED, externalId: 'fb-9', scheduledAt: new Date(Date.now() - 3_600_000) });
    const recent = await makePost('about-to', { status: PostStatus.SCHEDULED, externalId: 'fb-10', scheduledAt: new Date(Date.now() - 60_000) });
    const asked: string[] = [];
    const { publisher } = fakePublisher(async () => ({}), undefined, {
      confirmPublished: async (_credentials, id) => {
        asked.push(id);
        return true;
      },
    });

    await makeQueue(publisher).processQueue();

    expect(asked).toEqual(['fb-9']);
    expect(await posts.findById(past._id).lean()).toMatchObject({ status: PostStatus.PUBLISHED });
    expect((await posts.findById(recent._id).lean())?.status).toBe(PostStatus.SCHEDULED);
  });

  it('never publishes a video that is not uploaded to R2 yet, even when it is due', async () => {
    const local = await makePost('notuploaded', { sourceType: SourceType.LOCAL });
    const { publisher, calls } = fakePublisher(async () => ({ externalId: 'x' }));
    const queue = makeQueue(publisher);

    await queue.processQueue();

    expect(calls).toHaveLength(0);
    expect((await posts.findById(local._id).lean())?.status).toBe(PostStatus.PENDING);
    expect(await queue.previewDue()).toHaveLength(0);
  });

  it('never publishes a post twice when two workers run at the same time', async () => {
    for (const id of ['a', 'b', 'c', 'd']) {
      await makePost(id);
    }
    const { publisher, calls } = fakePublisher(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { externalId: 'ok' };
    });

    await Promise.all([makeQueue(publisher).processQueue(), makeQueue(publisher).processQueue()]);

    expect(calls.map((call) => call.fileName).sort()).toEqual(['a.mp4', 'b.mp4', 'c.mp4', 'd.mp4']);
    expect(await posts.countDocuments({ status: PostStatus.PUBLISHED })).toBe(4);
  });

  it('retries a failure on a later run and gives up as failed after three attempts', async () => {
    const post = await makePost('flaky');
    const { publisher, calls } = fakePublisher(async () => {
      throw new Error('boom');
    });
    const queue = makeQueue(publisher);

    await queue.processQueue();
    expect(await posts.findById(post._id).lean()).toMatchObject({ status: PostStatus.PENDING, retryCount: 1, errorMessage: 'boom' });
    await queue.processQueue();
    await queue.processQueue();
    expect(await posts.findById(post._id).lean()).toMatchObject({ status: PostStatus.FAILED, retryCount: 3 });
    await queue.processQueue();
    expect(calls).toHaveLength(3);
  });

  it('counts a post as published when the platform did publish but the response was lost', async () => {
    const post = await makePost('lost-response');
    const { publisher } = fakePublisher(
      async () => {
        throw new Error('network dropped');
      },
      async () => ({}),
    );

    await makeQueue(publisher).processQueue();

    expect(await posts.findById(post._id).lean()).toMatchObject({ status: PostStatus.PUBLISHED, lockedAt: null });
  });

  it('recovers a job orphaned by a restart and counts it as an attempt', async () => {
    const post = await makePost('orphan', { status: PostStatus.PROCESSING, lockedAt: past(30) });
    const { publisher, calls } = fakePublisher(async () => ({ externalId: 'back' }));

    await makeQueue(publisher).processQueue();

    expect(calls).toHaveLength(1);
    expect(calls[0]?.retryCount).toBe(1);
    expect(await posts.findById(post._id).lean()).toMatchObject({ status: PostStatus.PUBLISHED, externalId: 'back' });
  });

  it('leaves a job that is being processed by a live worker alone', async () => {
    await makePost('busy', { status: PostStatus.PROCESSING, lockedAt: past(1) });
    const { publisher, calls } = fakePublisher(async () => ({ externalId: 'x' }));

    await makeQueue(publisher).processQueue();

    expect(calls).toHaveLength(0);
  });

  it('previewDue reports due posts without touching them', async () => {
    const post = await makePost('peek');
    const queue = makeQueue(fakePublisher(async () => ({ externalId: 'x' })).publisher);

    const due = await queue.previewDue();

    expect(due.map((item) => item.fileName)).toEqual(['peek.mp4']);
    expect(await posts.findById(post._id).lean()).toMatchObject({ status: PostStatus.PENDING, retryCount: 0 });
  });
});
