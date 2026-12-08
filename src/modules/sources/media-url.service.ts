import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SourceType } from '../queue/schemas/post.schema.js';

/** Builds the public URL a platform downloads a video from. */
@Injectable()
export class MediaUrlService {
  constructor(private readonly config: ConfigService) {}

  urlFor(sourceType: SourceType, sourceFileId: string): string {
    if (sourceType === SourceType.R2) {
      const base = this.config.getOrThrow<string>('R2_PUBLIC_BASE_URL').replace(/\/+$/, '');
      return `${base}/${sourceFileId.split('/').map(encodeURIComponent).join('/')}`;
    }
    const base = this.config.getOrThrow<string>('PUBLIC_BASE_URL').replace(/\/+$/, '');
    return `${base}/api/media/drive/${encodeURIComponent(sourceFileId)}`;
  }
}
