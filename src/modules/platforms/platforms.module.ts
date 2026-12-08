import { Module } from '@nestjs/common';
import { InstagramPublisherService } from './instagram/instagram-publisher.service.js';
import { PublisherRegistry } from './publisher-registry.service.js';

@Module({
  providers: [InstagramPublisherService, PublisherRegistry],
  exports: [PublisherRegistry],
})
export class PlatformsModule {}
