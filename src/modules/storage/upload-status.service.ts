import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { monthOf } from '../../common/utils/month.js';
import { Post, PostStatus, SourceType, type PostDocument } from '../queue/schemas/post.schema.js';
import { Tenant, type TenantDocument } from '../tenants/schemas/tenant.schema.js';
import type { LocalIndex } from './local-videos.js';
import type { ObjectStore } from './object-store.js';

export interface MonthStatus {
  readonly month: string;
  /** Posts not published yet that need a video on R2. */
  readonly posts: number;
  /** Their video is on R2 (and, when R2 was checked, really there). */
  readonly uploaded: number;
  readonly notUploaded: string[];
  /** On the post, but the object is not on R2 (deleted by hand?). Needs a re-upload. */
  readonly missingOnR2: string[];
  /** Not uploaded and the file is not found under the local folder either. */
  readonly missingLocally: string[];
}

export interface StatusReport {
  readonly months: MonthStatus[];
  readonly published: number;
  /** Local videos no post refers to, i.e. not scheduled at all. */
  readonly unscheduled: string[];
  /** R2 was reachable, so "uploaded" was verified against the bucket. */
  readonly verifiedAgainstR2: boolean;
}

/** Answers "which videos are on R2 and which are not" without changing anything. */
@Injectable()
export class UploadStatusService {
  constructor(
    @InjectModel(Post.name) private readonly posts: Model<PostDocument>,
    @InjectModel(Tenant.name) private readonly tenants: Model<TenantDocument>,
  ) {}

  async run(options: { tenantSlug?: string; local?: LocalIndex; store?: ObjectStore }): Promise<StatusReport> {
    const tenant = options.tenantSlug ? await this.tenants.findOne({ slug: options.tenantSlug }).lean() : null;
    if (options.tenantSlug && !tenant) {
      throw new Error(`Tenant "${options.tenantSlug}" not found`);
    }
    const all = await this.posts.find(tenant ? { tenantId: tenant._id } : {}).lean();
    const onBucket = options.store
      ? new Set(await options.store.list(tenant ? `${tenant.slug}/` : ''))
      : null;

    const months = new Map<string, { posts: number; uploaded: number; notUploaded: Set<string>; missingOnR2: Set<string>; missingLocally: Set<string> }>();
    let published = 0;
    for (const post of all) {
      if (post.status === PostStatus.PUBLISHED) {
        published += 1;
        continue;
      }
      const month = monthOf(post.scheduledAt);
      const entry = months.get(month) ?? { posts: 0, uploaded: 0, notUploaded: new Set(), missingOnR2: new Set(), missingLocally: new Set() };
      months.set(month, entry);
      entry.posts += 1;
      if (post.sourceType === SourceType.R2 && post.mediaKey) {
        if (onBucket && !onBucket.has(post.mediaKey)) {
          entry.missingOnR2.add(post.fileName);
        } else {
          entry.uploaded += 1;
        }
      } else {
        entry.notUploaded.add(post.fileName);
        if (options.local && !options.local.has(post.fileName.normalize('NFC'))) {
          entry.missingLocally.add(post.fileName);
        }
      }
    }

    const scheduled = new Set(all.map((post) => post.fileName.normalize('NFC')));
    return {
      months: [...months.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, e]) => ({
          month,
          posts: e.posts,
          uploaded: e.uploaded,
          notUploaded: [...e.notUploaded].sort(),
          missingOnR2: [...e.missingOnR2].sort(),
          missingLocally: [...e.missingLocally].sort(),
        })),
      published,
      unscheduled: options.local ? [...options.local.keys()].filter((name) => !scheduled.has(name)).sort() : [],
      verifiedAgainstR2: onBucket !== null,
    };
  }
}
