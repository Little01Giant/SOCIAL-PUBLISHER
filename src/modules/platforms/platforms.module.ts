import { Module } from '@nestjs/common';
import { FacebookPublisherService } from './facebook/facebook-publisher.service.js';
import { ThreadsPublisherService } from './threads/threads-publisher.service.js';
import { TiktokPublisherService } from './tiktok/tiktok-publisher.service.js';
import { YoutubePublisherService } from './youtube/youtube-publisher.service.js';
import { InstagramPublisherService } from './instagram/instagram-publisher.service.js';
import { PublisherRegistry } from './publisher-registry.service.js';

@Module({
  providers: [InstagramPublisherService, FacebookPublisherService, ThreadsPublisherService, YoutubePublisherService, TiktokPublisherService, PublisherRegistry],
  exports: [PublisherRegistry],
})
export class PlatformsModule {}
