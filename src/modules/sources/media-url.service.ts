import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SourceType } from '../queue/schemas/post.schema.js';

export interface MediaSource {
  readonly sourceType: SourceType;
  readonly sourceFileId: string;
  readonly mediaKey?: string | undefined;
}

/** Builds the public URL a platform downloads a video from. */
@Injectable()
export class MediaUrlService {
  constructor(private readonly config: ConfigService) {}

  urlFor(source: MediaSource): string {
    if (source.sourceType === SourceType.LOCAL) {
      throw new Error(`Video ${source.sourceFileId} is not uploaded yet (run npm run r2:upload)`);
    }
    if (source.sourceType === SourceType.R2) {
      if (!source.mediaKey) {
        throw new Error(`Post for ${source.sourceFileId} is on R2 but has no mediaKey`);
      }
      const base = this.config.getOrThrow<string>('R2_PUBLIC_BASE_URL').replace(/\/+$/, '');
      return `${base}/${source.mediaKey.split('/').map(encodeURIComponent).join('/')}`;
    }
    const base = this.config.getOrThrow<string>('PUBLIC_BASE_URL').replace(/\/+$/, '');
    return `${base}/api/media/drive/${encodeURIComponent(source.sourceFileId)}`;
  }
}
