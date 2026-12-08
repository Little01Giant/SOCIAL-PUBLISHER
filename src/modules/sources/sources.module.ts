import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Post, PostSchema } from '../queue/schemas/post.schema.js';
import { ObjectStoreProvider } from '../storage/object-store.provider.js';
import { GoogleDriveService } from './google-drive.service.js';
import { MediaController } from './media.controller.js';
import { MediaUrlService } from './media-url.service.js';

@Module({
  imports: [MongooseModule.forFeature([{ name: Post.name, schema: PostSchema }])],
  controllers: [MediaController],
  providers: [GoogleDriveService, MediaUrlService, ObjectStoreProvider],
  exports: [GoogleDriveService, MediaUrlService, ObjectStoreProvider],
})
export class SourcesModule {}
