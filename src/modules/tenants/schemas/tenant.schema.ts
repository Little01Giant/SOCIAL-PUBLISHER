import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type TenantDocument = Tenant & Document;

export enum TenantStatus {
  ACTIVE = 'active',
  PAUSED = 'paused',
}

/** A business (GoAylal, Хямд цэг, …). Everything else hangs off a tenant so businesses stay separated. */
@Schema({ timestamps: true, collection: 'tenants' })
export class Tenant {
  @Prop({ type: String, required: true, trim: true })
  name: string;

  /** Lowercase ASCII; also the prefix of this tenant's keys in the shared R2 bucket (`<slug>/…`). */
  @Prop({ type: String, required: true, unique: true, match: /^[a-z0-9][a-z0-9-]{1,40}$/ })
  slug: string;

  @Prop({ type: String, required: true, enum: TenantStatus, default: TenantStatus.ACTIVE })
  status: TenantStatus;

  /** Google Drive folder with this tenant's videos (until the move to R2). */
  @Prop({ type: String })
  driveFolderId?: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export const TenantSchema = SchemaFactory.createForClass(Tenant);
