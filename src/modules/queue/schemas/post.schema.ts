import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';
import { Platform } from '../../tenants/schemas/account.schema.js';

export type PostDocument = Post & Document;

export enum PostStatus {
  PENDING = 'pending',
  PROCESSING = 'processing',
  /** Handed to the platform's own scheduler (Facebook); it publishes at `scheduledAt` without us. */
  SCHEDULED = 'scheduled',
  PUBLISHED = 'published',
  FAILED = 'failed',
}

export enum SourceType {
  DRIVE = 'drive',
  R2 = 'r2',
  /** The video is only on the owner's computer and not uploaded yet. The queue never publishes these. */
  LOCAL = 'local',
}

/** One video scheduled to one account. The same file can go to many accounts, but only once to each. */
@Schema({ timestamps: true, collection: 'posts' })
export class Post {
  @Prop({ type: Types.ObjectId, ref: 'Tenant', required: true, index: true })
  tenantId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Account', required: true })
  accountId: Types.ObjectId;

  /** Copied from the account so the queue can route without a join. */
  @Prop({ type: String, required: true, enum: Platform, index: true })
  platform: Platform;

  /** Where the video lives. Drive until R2 is set up; R2 keys are `<tenantSlug>/…`. */
  @Prop({ type: String, required: true, enum: SourceType, default: SourceType.DRIVE })
  sourceType: SourceType;

  /** The Drive file id. It stays the post's identity (the unique index), even after the video moves to R2. */
  @Prop({ type: String, required: true })
  sourceFileId: string;

  /** R2 object key (`<tenantSlug>/<YYYY-MM>/<fileId>.mp4`); set when `sourceType` is `r2`. */
  @Prop({ type: String, index: true, sparse: true })
  mediaKey?: string;

  /** Set when the monthly cleanup removed the R2 object of an already published post. */
  @Prop({ type: Date })
  mediaDeletedAt?: Date;

  @Prop({ type: String, required: true })
  fileName: string;

  @Prop({ type: String, required: true })
  caption: string;

  /** UTC; schedule input without an offset is read as Asia/Ulaanbaatar time. */
  @Prop({ type: Date, required: true, index: true })
  scheduledAt: Date;

  @Prop({ type: String, required: true, enum: PostStatus, default: PostStatus.PENDING, index: true })
  status: PostStatus;

  /** Platform post id once published. */
  @Prop({ type: String })
  externalId?: string;

  /** Platform upload container id (Instagram), kept so a restart can ask Meta before creating a second one. */
  @Prop({ type: String })
  containerId?: string;

  @Prop({ type: Number, default: 0 })
  retryCount: number;

  @Prop({ type: String })
  errorMessage?: string;

  /** Set while a worker owns the job; an old value marks a job orphaned by a restart. */
  @Prop({ type: Date })
  lockedAt?: Date | null;

  @Prop({ type: Date })
  publishedAt?: Date;

  createdAt?: Date;
  updatedAt?: Date;
}

export const PostSchema = SchemaFactory.createForClass(Post);
/** Duplicate protection: a file is posted once per account. */
PostSchema.index({ accountId: 1, sourceFileId: 1 }, { unique: true });
/** Fast lookup of the next due job. */
PostSchema.index({ status: 1, scheduledAt: 1 });
