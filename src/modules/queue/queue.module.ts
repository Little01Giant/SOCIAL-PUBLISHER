import { Module, type OnModuleInit } from '@nestjs/common';
import { InjectModel, MongooseModule } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { PlatformsModule } from '../platforms/platforms.module.js';
import { SourcesModule } from '../sources/sources.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { TenantsModule } from '../tenants/tenants.module.js';
import { CronController } from './cron.controller.js';
import { CronSecretGuard } from './cron-secret.guard.js';
import { QueueService } from './queue.service.js';
import { Post, PostSchema, type PostDocument } from './schemas/post.schema.js';

@Module({
  imports: [MongooseModule.forFeature([{ name: Post.name, schema: PostSchema }]), TenantsModule, PlatformsModule, SourcesModule, StorageModule],
  controllers: [CronController],
  providers: [QueueService, CronSecretGuard],
  exports: [MongooseModule, QueueService],
})
export class QueueModule implements OnModuleInit {
  constructor(@InjectModel(Post.name) private readonly posts: Model<PostDocument>) {}

  /** Production runs with autoIndex off, and the unique (accountId, sourceFileId) index is what prevents double posting. */
  async onModuleInit(): Promise<void> {
    await this.posts.createIndexes();
  }
}
