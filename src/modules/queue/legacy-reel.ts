import type { Types } from 'mongoose';
import { PostStatus, SourceType } from './schemas/post.schema.js';

/** A row of the old `travel-backend` `scheduled_reels` collection. */
export interface LegacyReel {
  readonly driveFileId: string;
  readonly fileName: string;
  readonly caption: string;
  readonly scheduledAt: Date;
  readonly status: string;
  readonly igContainerId?: string;
  readonly igMediaId?: string;
  readonly errorMessage?: string;
  readonly retryCount?: number;
  readonly publishedAt?: Date;
}

export interface MigrationTarget {
  readonly tenantId: Types.ObjectId;
  readonly accountId: Types.ObjectId;
}

const STATUSES: ReadonlySet<string> = new Set(Object.values(PostStatus));

/**
 * Maps an old row to a new post, keeping its status. Published rows stay published, which is what stops
 * the new service from posting them again. A row that was mid-flight (`processing`) keeps its container
 * id and goes back to `pending`, so the new queue asks Meta about it before creating anything.
 */
export function mapLegacyReel(old: LegacyReel, target: MigrationTarget) {
  if (!STATUSES.has(old.status)) {
    throw new Error(`Unknown status "${old.status}" for ${old.fileName}`);
  }
  const status = old.status === PostStatus.PROCESSING ? PostStatus.PENDING : (old.status as PostStatus);
  return {
    tenantId: target.tenantId,
    accountId: target.accountId,
    platform: 'instagram' as const,
    sourceType: SourceType.DRIVE,
    sourceFileId: old.driveFileId,
    fileName: old.fileName,
    caption: old.caption,
    scheduledAt: old.scheduledAt,
    status,
    retryCount: old.retryCount ?? 0,
    ...(old.igContainerId ? { containerId: old.igContainerId } : {}),
    ...(old.igMediaId ? { externalId: old.igMediaId } : {}),
    ...(old.errorMessage ? { errorMessage: old.errorMessage } : {}),
    ...(old.publishedAt ? { publishedAt: old.publishedAt } : {}),
  };
}
