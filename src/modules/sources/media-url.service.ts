import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SourceType } from '../queue/schemas/post.schema.js';
import { ObjectStoreProvider } from '../storage/object-store.provider.js';

/** Long enough for Meta to fetch and process a video after the container is created. */
export const SIGNED_URL_TTL_SECONDS = 6 * 3600;

export interface MediaSource {
  readonly sourceType: SourceType;
  readonly sourceFileId: string;
  readonly mediaKey?: string | undefined;
}

/** Builds the public URL a platform downloads a video from. */
@Injectable()
export class MediaUrlService {
  constructor(
    private readonly config: ConfigService,
    private readonly stores: ObjectStoreProvider,
  ) {}

  async urlFor(source: MediaSource): Promise<string> {
    if (source.sourceType === SourceType.LOCAL) {
      throw new Error(`Video ${source.sourceFileId} is not uploaded yet (run npm run r2:upload)`);
    }
    if (source.sourceType === SourceType.R2) {
      if (!source.mediaKey) {
        throw new Error(`Post for ${source.sourceFileId} is on R2 but has no mediaKey`);
      }
      const publicBase = this.config.get<string>('R2_PUBLIC_BASE_URL');
      if (publicBase) {
        return `${publicBase.replace(/\/+$/, '')}/${source.mediaKey.split('/').map(encodeURIComponent).join('/')}`;
      }
      // No public domain: hand out a short-lived signed link, the bucket stays private.
      return this.stores.get().signedUrl(source.mediaKey, SIGNED_URL_TTL_SECONDS);
    }
    const base = this.config.getOrThrow<string>('PUBLIC_BASE_URL').replace(/\/+$/, '');
    return `${base}/api/media/drive/${encodeURIComponent(source.sourceFileId)}`;
  }
}
