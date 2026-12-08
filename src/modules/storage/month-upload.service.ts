import { Injectable, Logger } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { monthStart, nextMonth } from '../../common/utils/month.js';
import { Post, PostStatus, SourceType, type PostDocument } from '../queue/schemas/post.schema.js';
import { GoogleDriveService } from '../sources/google-drive.service.js';
import { Tenant, type TenantDocument } from '../tenants/schemas/tenant.schema.js';
import type { LocalIndex } from './local-videos.js';
import { mediaKeyFor, type ObjectStore } from './object-store.js';
import { ObjectStoreProvider } from './object-store.provider.js';

export interface UploadOptions {
  /** `YYYY-MM`: upload the videos of posts scheduled in this month (Ulaanbaatar time). */
  readonly month: string;
  readonly tenantSlug?: string;
  /** Without it nothing is uploaded or changed; the report says what would be. */
  readonly apply: boolean;
  /** Check the public URL answers before switching posts to it. On by default. */
  readonly checkPublic?: boolean;
  /** Videos on this computer, by file name. Needed for posts whose source is `local`. */
  readonly local?: LocalIndex;
}

export interface UploadReport {
  readonly month: string;
  readonly dryRun: boolean;
  /** Distinct videos that need to be on R2 for this month. */
  readonly videos: number;
  readonly uploaded: number;
  readonly alreadyOnR2: number;
  /** Posts switched from Drive to R2. */
  readonly postsSwitched: number;
  readonly failed: { fileName: string; reason: string }[];
}

type Fetch = (url: string, init?: { method: string; headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number }>;

/**
 * Copies next month's videos from Drive to R2, then points their posts at R2. Run it from a computer, not
 * from the free server: every video passes through it, which would eat the server's monthly bandwidth.
 * A post is switched only after its object is on R2 with the right size and (by default) its public URL
 * answers, so a post never points at a video Meta cannot fetch.
 */
@Injectable()
export class MonthUploadService {
  private readonly logger = new Logger(MonthUploadService.name);
  /** Public so tests can stand in for the network. Not a constructor parameter: Nest would try to inject it. */
  fetchFn: Fetch = (url, init) => fetch(url, init);

  constructor(
    @InjectModel(Post.name) private readonly posts: Model<PostDocument>,
    @InjectModel(Tenant.name) private readonly tenants: Model<TenantDocument>,
    private readonly drive: GoogleDriveService,
    private readonly stores: ObjectStoreProvider,
    private readonly config: ConfigService,
  ) {}

  async run(options: UploadOptions): Promise<UploadReport> {
    const from = monthStart(options.month);
    const to = monthStart(nextMonth(options.month));
    const tenantFilter = options.tenantSlug ? await this.tenantIds(options.tenantSlug) : null;
    const due = await this.posts
      .find({
        status: PostStatus.PENDING,
        sourceType: { $in: [SourceType.DRIVE, SourceType.LOCAL] },
        scheduledAt: { $gte: from, $lt: to },
        ...(tenantFilter ? { tenantId: { $in: tenantFilter } } : {}),
      })
      .lean();

    const slugs = new Map((await this.tenants.find({ _id: { $in: [...new Set(due.map((p) => String(p.tenantId)))] } }).lean()).map((t) => [String(t._id), t.slug]));
    // One upload per (tenant, Drive file), even when several accounts post the same video.
    const videos = new Map<string, { tenantId: PostDocument['tenantId']; fileId: string; fileName: string; key: string; local: boolean }>();
    for (const post of due) {
      const slug = slugs.get(String(post.tenantId));
      if (!slug) {
        continue;
      }
      const key = mediaKeyFor(slug, options.month, post.sourceFileId);
      videos.set(key, { tenantId: post.tenantId, fileId: post.sourceFileId, fileName: post.fileName, key, local: post.sourceType === SourceType.LOCAL });
    }

    const report = { month: options.month, dryRun: !options.apply, videos: videos.size, uploaded: 0, alreadyOnR2: 0, postsSwitched: 0, failed: [] as UploadReport['failed'] };
    if (!options.apply) {
      return report;
    }

    const store = this.stores.get();
    for (const video of videos.values()) {
      try {
        const wasThere = video.local
          ? await this.ensureUploadedFromDisk(store, video.fileName, video.key, options.local)
          : await this.ensureUploaded(store, video.fileId, video.key);
        if (options.checkPublic !== false) {
          await this.assertReachable(store, video.key);
        }
        const result = await this.posts.updateMany(
          {
            tenantId: video.tenantId,
            sourceFileId: video.fileId,
            status: PostStatus.PENDING,
            sourceType: { $in: [SourceType.DRIVE, SourceType.LOCAL] },
            scheduledAt: { $gte: from, $lt: to },
          },
          { $set: { sourceType: SourceType.R2, mediaKey: video.key } },
        );
        report.postsSwitched += result.modifiedCount;
        if (wasThere) {
          report.alreadyOnR2 += 1;
        } else {
          report.uploaded += 1;
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        this.logger.error(`Upload of ${video.fileName} failed: ${reason}`);
        report.failed.push({ fileName: video.fileName, reason });
      }
    }
    return report;
  }

  private async tenantIds(slug: string): Promise<PostDocument['tenantId'][]> {
    const tenant = await this.tenants.findOne({ slug }).lean();
    if (!tenant) {
      throw new Error(`Tenant "${slug}" not found`);
    }
    return [tenant._id];
  }

  /** Uploads unless an object of the right size is already there. Returns true if it already was. */
  private async ensureUploaded(store: ObjectStore, fileId: string, key: string): Promise<boolean> {
    const expected = (await this.drive.getFileMetadata(fileId)).size;
    const existing = await store.head(key);
    if (existing && (expected === 0 || existing.size === expected)) {
      return true;
    }
    const stream = await this.drive.createDriveStream(fileId);
    const chunks: Buffer[] = [];
    for await (const chunk of stream.body) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
    }
    const body = Buffer.concat(chunks);
    if (expected > 0 && body.length !== expected) {
      throw new Error(`Downloaded ${body.length} bytes from Drive, expected ${expected}`);
    }
    await store.put(key, body, 'video/mp4');
    const stored = await store.head(key);
    if (stored?.size !== body.length) {
      throw new Error(`R2 holds ${stored?.size ?? 0} bytes for ${key}, expected ${body.length}`);
    }
    return false;
  }

  /** Same as `ensureUploaded`, reading the file from this computer. A name found twice is refused, not guessed. */
  private async ensureUploadedFromDisk(store: ObjectStore, fileName: string, key: string, local?: LocalIndex): Promise<boolean> {
    const paths = local?.get(fileName.normalize('NFC')) ?? [];
    if (paths.length !== 1 || !paths[0]) {
      throw new Error(paths.length === 0 ? 'File not found under the local folder' : `File name is not unique locally: ${paths.join(', ')}`);
    }
    const body = await readFile(paths[0]);
    const existing = await store.head(key);
    if (existing?.size === body.length) {
      return true;
    }
    await store.put(key, body, 'video/mp4');
    const stored = await store.head(key);
    if (stored?.size !== body.length) {
      throw new Error(`R2 holds ${stored?.size ?? 0} bytes for ${key}, expected ${body.length}`);
    }
    return false;
  }

  /**
   * Fetches the video the way Meta will: from the public domain when there is one (HEAD), else through a signed
   * link (a one-byte GET, because a signed link is valid for one HTTP method only).
   */
  private async assertReachable(store: ObjectStore, key: string): Promise<void> {
    const base = this.config.get<string>('R2_PUBLIC_BASE_URL');
    const response = base
      ? await this.fetchFn(`${base.replace(/\/+$/, '')}/${key.split('/').map(encodeURIComponent).join('/')}`, { method: 'HEAD' })
      : await this.fetchFn(await store.signedUrl(key, 600), { method: 'GET', headers: { Range: 'bytes=0-0' } });
    if (!response.ok) {
      throw new Error(`The video URL answered ${response.status}; Meta would not be able to fetch it`);
    }
  }
}
