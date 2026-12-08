import { ConfigService } from '@nestjs/config';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Types, type Model } from 'mongoose';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { Post, PostSchema, PostStatus, SourceType, type PostDocument } from '../queue/schemas/post.schema.js';
import { GoogleDriveService } from '../sources/google-drive.service.js';
import { Platform } from '../tenants/schemas/account.schema.js';
import { Tenant, TenantSchema, type TenantDocument } from '../tenants/schemas/tenant.schema.js';
import { indexLocalVideos, localFileId } from './local-videos.js';
import { MonthUploadService } from './month-upload.service.js';
import { UploadStatusService } from './upload-status.service.js';
import type { ObjectStore } from './object-store.js';
import { ObjectStoreProvider } from './object-store.provider.js';
import { StorageCleanupService } from './storage-cleanup.service.js';

class MemoryStore implements ObjectStore {
  readonly objects = new Map<string, Buffer>();
  async put(key: string, body: Buffer): Promise<void> {
    this.objects.set(key, body);
  }
  async head(key: string) {
    const body = this.objects.get(key);
    return body ? { size: body.length } : null;
  }
  async signedUrl(key: string): Promise<string> {
    return `https://signed.example.test/${key}?sig=1`;
  }
  async delete(keys: readonly string[]): Promise<void> {
    keys.forEach((key) => this.objects.delete(key));
  }
  async list(prefix: string): Promise<string[]> {
    return [...this.objects.keys()].filter((key) => key.startsWith(prefix));
  }
}

let mongo: MongoMemoryServer;
let posts: Model<PostDocument>;
let tenants: Model<TenantDocument>;
let tenantId: Types.ObjectId;
const accountA = new Types.ObjectId();
const accountB = new Types.ObjectId();

const NOW = new Date('2026-12-15T05:00:00Z'); // December 2026 in Ulaanbaatar
const inMonth = (month: string, day = 10): Date => new Date(`${month}-${String(day).padStart(2, '0')}T12:00:00+08:00`);

function makePost(fileId: string, scheduledAt: Date, overrides: Record<string, unknown> = {}) {
  return posts.create({
    tenantId,
    accountId: accountA,
    platform: Platform.INSTAGRAM,
    sourceType: SourceType.DRIVE,
    sourceFileId: fileId,
    fileName: `${fileId}.mp4`,
    caption: 'c',
    scheduledAt,
    ...overrides,
  });
}

function providerFor(store: ObjectStore): ObjectStoreProvider {
  return { get: () => store } as unknown as ObjectStoreProvider;
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('storage-test'));
  posts = mongoose.model(Post.name, PostSchema) as unknown as Model<PostDocument>;
  tenants = mongoose.model(Tenant.name, TenantSchema) as unknown as Model<TenantDocument>;
  await posts.createIndexes();
}, 120_000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await posts.deleteMany({});
  await tenants.deleteMany({});
  tenantId = (await tenants.create({ name: 'GoAylal', slug: 'goaylal' }))._id;
});

describe('MonthUploadService', () => {
  const VIDEO = Buffer.from('fake-video-bytes');

  function makeService(store: ObjectStore, options: { driveSize?: number; publicStatus?: number } = {}) {
    const drive = {
      getFileMetadata: async () => ({ size: options.driveSize ?? VIDEO.length }),
      createDriveStream: async () => ({ body: Readable.from([VIDEO.subarray(0, 4), VIDEO.subarray(4)]) }),
    } as unknown as GoogleDriveService;
    const service = new MonthUploadService(
      posts,
      tenants,
      drive,
      providerFor(store),
      new ConfigService({ R2_PUBLIC_BASE_URL: 'https://media.example.test' }),
    );
    const checked: string[] = [];
    service.fetchFn = async (url) => {
      checked.push(url);
      const status = options.publicStatus ?? 200;
      return { ok: status < 400, status };
    };
    return { service, checked };
  }

  it('only reports in a dry run: nothing uploaded, no post changed', async () => {
    await makePost('fileone0001', inMonth('2027-01'));
    const store = new MemoryStore();

    const report = await makeService(store).service.run({ month: '2027-01', apply: false });

    expect(report).toMatchObject({ dryRun: true, videos: 1, uploaded: 0 });
    expect(store.objects.size).toBe(0);
    expect((await posts.findOne({}).lean())?.sourceType).toBe(SourceType.DRIVE);
  });

  it('uploads the month, checks the public URL, and switches every post that uses the video', async () => {
    await makePost('fileone0001', inMonth('2027-01'));
    await makePost('fileone0001', inMonth('2027-01', 11), { accountId: accountB }); // same video, other account
    await makePost('filetwo0002', inMonth('2027-02')); // another month: untouched
    const store = new MemoryStore();
    const { service, checked } = makeService(store);

    const report = await service.run({ month: '2027-01', apply: true });

    expect(report).toMatchObject({ dryRun: false, videos: 1, uploaded: 1, postsSwitched: 2, failed: [] });
    expect(store.objects.get('goaylal/2027-01/fileone0001.mp4')).toEqual(VIDEO);
    expect(checked).toEqual(['https://media.example.test/goaylal/2027-01/fileone0001.mp4']);
    const switched = await posts.find({ sourceFileId: 'fileone0001' }).lean();
    expect(switched.every((p) => p.sourceType === SourceType.R2 && p.mediaKey === 'goaylal/2027-01/fileone0001.mp4')).toBe(true);
    expect((await posts.findOne({ sourceFileId: 'filetwo0002' }).lean())?.sourceType).toBe(SourceType.DRIVE);
  });

  it('does not upload again when the right object is already there (safe to re-run)', async () => {
    await makePost('fileone0001', inMonth('2027-01'));
    const store = new MemoryStore();
    store.objects.set('goaylal/2027-01/fileone0001.mp4', VIDEO);

    const report = await makeService(store).service.run({ month: '2027-01', apply: true });

    expect(report).toMatchObject({ uploaded: 0, alreadyOnR2: 1, postsSwitched: 1 });
  });

  it('leaves a post on Drive when the public URL does not answer', async () => {
    await makePost('fileone0001', inMonth('2027-01'));

    const report = await makeService(new MemoryStore(), { publicStatus: 403 }).service.run({ month: '2027-01', apply: true });

    expect(report.failed).toHaveLength(1);
    expect(report.failed[0]?.reason).toContain('403');
    expect(report.postsSwitched).toBe(0);
    expect((await posts.findOne({}).lean())?.sourceType).toBe(SourceType.DRIVE);
  });

  it('leaves a post on Drive when the download is a different size than Drive reports', async () => {
    await makePost('fileone0001', inMonth('2027-01'));

    const report = await makeService(new MemoryStore(), { driveSize: 999 }).service.run({ month: '2027-01', apply: true });

    expect(report.failed[0]?.reason).toContain('expected 999');
    expect((await posts.findOne({}).lean())?.sourceType).toBe(SourceType.DRIVE);
  });

  it('skips posts that are already published or in progress', async () => {
    await makePost('fileone0001', inMonth('2027-01'), { status: PostStatus.PUBLISHED });

    const report = await makeService(new MemoryStore()).service.run({ month: '2027-01', apply: true });

    expect(report.videos).toBe(0);
  });
});

describe('uploading from a local folder', () => {
  const BYTES = Buffer.from('local-video-bytes');
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'reels-'));
    await mkdir(join(root, 'Reels', 'single_city'), { recursive: true });
    await writeFile(join(root, 'Reels', 'single_city', 'bali.mp4'), BYTES);
    await writeFile(join(root, 'Reels', 'single_city', 'extra.mp4'), BYTES);
  });

  function service(store: ObjectStore): MonthUploadService {
    const s = new MonthUploadService(posts, tenants, {} as GoogleDriveService, providerFor(store), new ConfigService({ R2_PUBLIC_BASE_URL: 'https://media.example.test' }));
    s.fetchFn = async () => ({ ok: true, status: 200 });
    return s;
  }
  const localPost = (name: string, month = '2027-01') =>
    makePost(localFileId(name), inMonth(month), { sourceType: SourceType.LOCAL, fileName: name });

  it('uploads the file from disk and switches the post to R2', async () => {
    await localPost('bali.mp4');
    const store = new MemoryStore();

    const report = await service(store).run({ month: '2027-01', apply: true, local: await indexLocalVideos(root) });

    expect(report).toMatchObject({ uploaded: 1, postsSwitched: 1, failed: [] });
    expect(store.objects.get(`goaylal/2027-01/${localFileId('bali.mp4')}.mp4`)).toEqual(BYTES);
    expect((await posts.findOne({}).lean())?.sourceType).toBe(SourceType.R2);
  });

  it('leaves the post local when the file is not in the folder', async () => {
    await localPost('missing.mp4');

    const report = await service(new MemoryStore()).run({ month: '2027-01', apply: true, local: await indexLocalVideos(root) });

    expect(report.failed[0]?.reason).toContain('not found');
    expect((await posts.findOne({}).lean())?.sourceType).toBe(SourceType.LOCAL);
  });

  it('refuses a name that exists twice instead of guessing', async () => {
    await mkdir(join(root, 'Other'), { recursive: true });
    await writeFile(join(root, 'Other', 'bali.mp4'), Buffer.from('different'));
    await localPost('bali.mp4');

    const report = await service(new MemoryStore()).run({ month: '2027-01', apply: true, local: await indexLocalVideos(root) });

    expect(report.failed[0]?.reason).toContain('not unique');
  });

  it('reports what is uploaded, what is not, and which local videos are unscheduled', async () => {
    await localPost('bali.mp4');
    await makePost('uploaded0001', inMonth('2027-01'), { sourceType: SourceType.R2, mediaKey: 'goaylal/2027-01/uploaded0001.mp4', fileName: 'seoul.mp4' });
    await makePost('gone0000001', inMonth('2027-01'), { sourceType: SourceType.R2, mediaKey: 'goaylal/2027-01/gone0000001.mp4', fileName: 'gone.mp4' });
    const store = new MemoryStore();
    store.objects.set('goaylal/2027-01/uploaded0001.mp4', BYTES);

    const report = await new UploadStatusService(posts, tenants).run({ tenantSlug: 'goaylal', local: await indexLocalVideos(root), store });

    expect(report.verifiedAgainstR2).toBe(true);
    expect(report.months).toEqual([
      { month: '2027-01', posts: 3, uploaded: 1, notUploaded: ['bali.mp4'], missingOnR2: ['gone.mp4'], missingLocally: [] },
    ]);
    expect(report.unscheduled).toEqual(['extra.mp4']);
  });
});

describe('StorageCleanupService', () => {
  const KEY = (month: string, id: string): string => `goaylal/${month}/${id}.mp4`;

  function makeCleanup(store: MemoryStore): StorageCleanupService {
    return new StorageCleanupService(posts, tenants, providerFor(store));
  }

  async function onR2(id: string, month: string, status: PostStatus, extra: Record<string, unknown> = {}) {
    return makePost(id, inMonth(month), { sourceType: SourceType.R2, mediaKey: KEY(month, id), status, ...extra });
  }

  it('removes earlier months once published, keeps the current month, and remembers the delete', async () => {
    const store = new MemoryStore();
    for (const [month, id] of [['2026-11', 'oldvideo0001'], ['2026-12', 'currentvid01']] as const) {
      store.objects.set(KEY(month, id), Buffer.from('x'));
      await onR2(id, month, PostStatus.PUBLISHED);
    }
    const cleanup = makeCleanup(store);

    const report = await cleanup.run({ before: StorageCleanupService.defaultBefore(NOW), apply: true }, NOW);

    expect(report.deleted).toEqual([KEY('2026-11', 'oldvideo0001')]);
    expect([...store.objects.keys()]).toEqual([KEY('2026-12', 'currentvid01')]);
    expect((await posts.findOne({ sourceFileId: 'oldvideo0001' }).lean())?.mediaDeletedAt).toBeInstanceOf(Date);
    expect((await posts.findOne({ sourceFileId: 'currentvid01' }).lean())?.mediaDeletedAt).toBeUndefined();

    const again = await cleanup.run({ before: StorageCleanupService.defaultBefore(NOW), apply: true }, NOW);
    expect(again.deleted).toEqual([]);
  });

  it('keeps a video while any post using it is not published, even from another account', async () => {
    const store = new MemoryStore();
    store.objects.set(KEY('2026-11', 'sharedvid001'), Buffer.from('x'));
    await onR2('sharedvid001', '2026-11', PostStatus.PUBLISHED);
    await onR2('sharedvid001', '2026-11', PostStatus.PENDING, { accountId: accountB });

    const report = await makeCleanup(store).run({ before: StorageCleanupService.defaultBefore(NOW), apply: true }, NOW);

    expect(report.deleted).toEqual([]);
    expect(report.kept).toEqual([{ key: KEY('2026-11', 'sharedvid001'), notPublished: 1 }]);
    expect(store.objects.size).toBe(1);
  });

  it('keeps a video whose post is failed or still pending', async () => {
    const store = new MemoryStore();
    for (const [id, status] of [['failedvid001', PostStatus.FAILED], ['pendingvid01', PostStatus.PENDING]] as const) {
      store.objects.set(KEY('2026-11', id), Buffer.from('x'));
      await onR2(id, '2026-11', status);
    }

    const report = await makeCleanup(store).run({ before: StorageCleanupService.defaultBefore(NOW), apply: true }, NOW);

    expect(report.deleted).toEqual([]);
    expect(store.objects.size).toBe(2);
  });

  it('deletes nothing in a dry run', async () => {
    const store = new MemoryStore();
    store.objects.set(KEY('2026-11', 'oldvideo0001'), Buffer.from('x'));
    await onR2('oldvideo0001', '2026-11', PostStatus.PUBLISHED);

    const report = await makeCleanup(store).run({ before: StorageCleanupService.defaultBefore(NOW), apply: false }, NOW);

    expect(report).toMatchObject({ dryRun: true, deleted: [KEY('2026-11', 'oldvideo0001')] });
    expect(store.objects.size).toBe(1);
    expect((await posts.findOne({}).lean())?.mediaDeletedAt).toBeUndefined();
  });

  it('refuses a cutoff that would reach the current month', async () => {
    await expect(makeCleanup(new MemoryStore()).run({ before: new Date('2027-01-01T00:00:00+08:00'), apply: true }, NOW)).rejects.toThrow(
      'current month',
    );
  });

  it('never deletes a key of an unexpected shape', async () => {
    const store = new MemoryStore();
    store.objects.set('attractions/bk-att-01/1.webp', Buffer.from('keep me'));
    await makePost('weirdkey0001', inMonth('2026-11'), {
      sourceType: SourceType.R2,
      mediaKey: 'attractions/bk-att-01/1.webp',
      status: PostStatus.PUBLISHED,
    });

    const report = await makeCleanup(store).run({ before: StorageCleanupService.defaultBefore(NOW), apply: true }, NOW);

    expect(report.deleted).toEqual([]);
    expect(store.objects.has('attractions/bk-att-01/1.webp')).toBe(true);
  });

  it('reports objects no post refers to, but never deletes them', async () => {
    const store = new MemoryStore();
    store.objects.set(KEY('2026-11', 'strayupload1'), Buffer.from('x'));

    const report = await makeCleanup(store).run({ before: StorageCleanupService.defaultBefore(NOW), apply: true }, NOW);

    expect(report.orphans).toEqual([KEY('2026-11', 'strayupload1')]);
    expect(store.objects.size).toBe(1);
  });
});
