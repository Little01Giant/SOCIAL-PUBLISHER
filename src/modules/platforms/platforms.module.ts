import { Module } from '@nestjs/common';
import { FacebookPublisherService } from './facebook/facebook-publisher.service.js';
import { InstagramPublisherService } from './instagram/instagram-publisher.service.js';
import { PublisherRegistry } from './publisher-registry.service.js';

@Module({
  providers: [InstagramPublisherService, FacebookPublisherService, PublisherRegistry],
  exports: [PublisherRegistry],
})
export class PlatformsModule {}
