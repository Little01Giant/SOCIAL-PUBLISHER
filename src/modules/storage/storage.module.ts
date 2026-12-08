import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Post, PostSchema } from '../queue/schemas/post.schema.js';
import { SourcesModule } from '../sources/sources.module.js';
import { Tenant, TenantSchema } from '../tenants/schemas/tenant.schema.js';
import { MonthUploadService } from './month-upload.service.js';
import { StorageCleanupService } from './storage-cleanup.service.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Post.name, schema: PostSchema },
      { name: Tenant.name, schema: TenantSchema },
    ]),
    SourcesModule,
  ],
  providers: [MonthUploadService, StorageCleanupService],
  exports: [MonthUploadService, StorageCleanupService],
})
export class StorageModule {}
