import { Controller, ForbiddenException, Get, HttpException, Logger, Param, Req, Res } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Request, Response } from 'express';
import { Model } from 'mongoose';
import { pipeline } from 'node:stream/promises';
import { Post, PostStatus, SourceType, type PostDocument } from '../queue/schemas/post.schema.js';
import { DRIVE_FILE_ID_PATTERN, driveErrorStatus, GoogleDriveService, VIDEO_MIME_TYPE, type DriveFileMetadata } from './google-drive.service.js';

/** One byte range; anything else (including multi-range) is answered with the whole file, as HTTP allows. */
const SINGLE_RANGE = /^bytes=(\d+-\d*|-\d+)$/;
const FORBIDDEN_FILE = 'Энэ файлд хандах эрхгүй.';

/**
 * Public on purpose: Meta's servers download the video from here without credentials. So it serves only a
 * file that a job is publishing right now. This is temporary, until videos are served from R2.
 */
@Controller('api/media')
export class MediaController {
  private readonly logger = new Logger(MediaController.name);

  constructor(
    private readonly drive: GoogleDriveService,
    @InjectModel(Post.name) private readonly posts: Model<PostDocument>,
  ) {}

  @Get('drive/:fileId')
  async stream(@Param('fileId') fileId: string, @Req() req: Request, @Res() res: Response): Promise<void> {
    const file = await this.authorize(fileId);
    const requested = req.headers.range;
    const range = requested && SINGLE_RANGE.test(requested) ? requested : undefined;

    if (req.method === 'HEAD') {
      res.writeHead(200, this.headers(String(file.size)));
      res.end();
      return;
    }

    const abort = new AbortController();
    res.once('close', () => abort.abort());

    try {
      const upstream = await this.drive.createDriveStream(fileId, range, abort.signal);
      const partial = upstream.status === 206 && upstream.contentRange !== null;
      res.writeHead(partial ? 206 : 200, {
        ...this.headers(upstream.contentLength ?? (partial ? null : String(file.size))),
        ...(partial ? { 'Content-Range': upstream.contentRange ?? '' } : {}),
      });
      await pipeline(upstream.body, res);
    } catch (error) {
      // The client hanging up is normal (players and crawlers do it all the time).
      if (abort.signal.aborted || res.destroyed) {
        return;
      }
      if (res.headersSent) {
        this.logger.warn(`Stream of ${fileId} broke off: ${error instanceof Error ? error.message : String(error)}`);
        res.destroy();
        return;
      }
      if (driveErrorStatus(error) === 416) {
        res.writeHead(416, { 'Content-Range': `bytes */${file.size}` });
        res.end();
        return;
      }
      this.logger.error(`Streaming ${fileId} failed: ${error instanceof Error ? error.message : String(error)}`);
      throw new HttpException('Видеог Google Drive-аас авч чадсангүй.', 502);
    }
  }

  /** Allows only a live MP4 that a job is publishing right now. */
  private async authorize(fileId: string): Promise<DriveFileMetadata> {
    if (!DRIVE_FILE_ID_PATTERN.test(fileId)) {
      throw new ForbiddenException(FORBIDDEN_FILE);
    }
    const processing = await this.posts.exists({
      sourceType: SourceType.DRIVE,
      sourceFileId: fileId,
      status: PostStatus.PROCESSING,
    });
    if (!processing) {
      throw new ForbiddenException(FORBIDDEN_FILE);
    }
    const file = await this.drive.getFileMetadata(fileId).catch((error: unknown) => {
      const status = driveErrorStatus(error);
      if (status === 403 || status === 404) {
        throw new ForbiddenException(FORBIDDEN_FILE);
      }
      throw error;
    });
    if (file.trashed || file.mimeType !== VIDEO_MIME_TYPE) {
      throw new ForbiddenException(FORBIDDEN_FILE);
    }
    return file;
  }

  private headers(contentLength: string | null): Record<string, string> {
    return {
      'Content-Type': VIDEO_MIME_TYPE,
      'Accept-Ranges': 'bytes',
      ...(contentLength ? { 'Content-Length': contentLength } : {}),
    };
  }
}
