import { Injectable } from '@nestjs/common';
import type { Platform } from '../tenants/schemas/account.schema.js';
import { FacebookPublisherService } from './facebook/facebook-publisher.service.js';
import { ThreadsPublisherService } from './threads/threads-publisher.service.js';
import { TiktokPublisherService } from './tiktok/tiktok-publisher.service.js';
import { YoutubePublisherService } from './youtube/youtube-publisher.service.js';
import { InstagramPublisherService } from './instagram/instagram-publisher.service.js';
import type { PlatformPublisher } from './platform-publisher.js';

/** Finds the publisher for a platform. Adding a network = one publisher class + one line here. */
@Injectable()
export class PublisherRegistry {
  private readonly publishers: ReadonlyMap<Platform, PlatformPublisher>;

  constructor(
    instagram: InstagramPublisherService,
    facebook: FacebookPublisherService,
    threads: ThreadsPublisherService,
    youtube: YoutubePublisherService,
    tiktok: TiktokPublisherService,
  ) {
    this.publishers = new Map<Platform, PlatformPublisher>([instagram, facebook, threads, youtube, tiktok].map((publisher) => [publisher.platform, publisher]));
  }

  /** Lead time per platform; platforms without a publisher yet count as 0 so their jobs still fail visibly. */
  leadTimes(): { platform: Platform; leadTimeMs: number }[] {
    return [...this.publishers.values()].map((publisher) => ({ platform: publisher.platform, leadTimeMs: publisher.leadTimeMs }));
  }

  /** Throws for a platform with no publisher yet, so its jobs fail visibly instead of being skipped. */
  get(platform: Platform): PlatformPublisher {
    const publisher = this.publishers.get(platform);
    if (!publisher) {
      throw new Error(`No publisher for platform "${platform}" yet`);
    }
    return publisher;
  }
}
