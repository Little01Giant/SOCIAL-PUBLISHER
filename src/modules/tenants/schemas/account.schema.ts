import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type AccountDocument = Account & Document;

export enum Platform {
  INSTAGRAM = 'instagram',
  FACEBOOK = 'facebook',
  THREADS = 'threads',
  YOUTUBE = 'youtube',
  TIKTOK = 'tiktok',
  X = 'x',
}

export enum AccountHealth {
  UNKNOWN = 'unknown',
  OK = 'ok',
  TOKEN_EXPIRED = 'token_expired',
  ERROR = 'error',
}

/** One social account (a Facebook Page, an Instagram business account, …) owned by a tenant. */
@Schema({ timestamps: true, collection: 'accounts' })
export class Account {
  @Prop({ type: Types.ObjectId, ref: 'Tenant', required: true, index: true })
  tenantId: Types.ObjectId;

  @Prop({ type: String, required: true, enum: Platform })
  platform: Platform;

  /** Page id, IG business id, channel id … */
  @Prop({ type: String, required: true })
  externalId: string;

  @Prop({ type: String, required: true, trim: true })
  displayName: string;

  /**
   * AES-256-GCM output of SecretBoxService. `select: false` keeps it out of every query unless a
   * publisher asks for it explicitly, so it cannot leak into a list or an API response by accident.
   */
  @Prop({ type: String, required: true, select: false })
  encryptedCredentials: string;

  @Prop({ type: Date })
  tokenExpiresAt?: Date;

  @Prop({ type: String, enum: AccountHealth, default: AccountHealth.UNKNOWN })
  health: AccountHealth;

  @Prop({ type: Date })
  lastCheckedAt?: Date;

  createdAt?: Date;
  updatedAt?: Date;
}

export const AccountSchema = SchemaFactory.createForClass(Account);
AccountSchema.index({ tenantId: 1, platform: 1, externalId: 1 }, { unique: true });
