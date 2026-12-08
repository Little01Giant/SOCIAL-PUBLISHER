import { auth, drive, type drive_v3 } from '@googleapis/drive';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Readable } from 'node:stream';

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
export const VIDEO_MIME_TYPE = 'video/mp4';
export const DRIVE_FILE_ID_PATTERN = /^[A-Za-z0-9_-]{10,200}$/;

export interface DriveVideo {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  readonly createdTime: string;
}

export interface DriveFileMetadata {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  readonly mimeType: string;
  readonly parents: readonly string[];
  readonly trashed: boolean;
}

export interface DriveStream {
  readonly status: number;
  readonly contentLength: string | null;
  readonly contentRange: string | null;
  readonly body: Readable;
}

/** The HTTP status carried by a Google API error, if any. */
export function driveErrorStatus(error: unknown): number | undefined {
  const status = (error as { response?: { status?: unknown } } | null)?.response?.status;
  return typeof status === 'number' ? status : undefined;
}

/** Read-only Google Drive access through a service account. Folders are per tenant, so every call names one. */
@Injectable()
export class GoogleDriveService {
  private client?: drive_v3.Drive;

  constructor(private readonly configService: ConfigService) {}

  async listDriveVideos(folderId: string): Promise<DriveVideo[]> {
    const videos: DriveVideo[] = [];
    let pageToken: string | undefined;
    do {
      const { data }: { data: drive_v3.Schema$FileList } = await this.drive().files.list({
        q: `'${folderId}' in parents and mimeType = '${VIDEO_MIME_TYPE}' and trashed = false`,
        fields: 'nextPageToken, files(id, name, size, createdTime)',
        orderBy: 'name',
        pageSize: 1000,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
        ...(pageToken ? { pageToken } : {}),
      });
      for (const file of data.files ?? []) {
        if (file.id && file.name) {
          videos.push({ id: file.id, name: file.name, size: Number(file.size ?? 0), createdTime: file.createdTime ?? '' });
        }
      }
      pageToken = data.nextPageToken ?? undefined;
    } while (pageToken);
    return videos;
  }

  async getFileMetadata(fileId: string): Promise<DriveFileMetadata> {
    const { data } = await this.drive().files.get({
      fileId,
      fields: 'id, name, size, mimeType, parents, trashed',
      supportsAllDrives: true,
    });
    return {
      id: fileId,
      name: data.name ?? '',
      size: Number(data.size ?? 0),
      mimeType: data.mimeType ?? '',
      parents: data.parents ?? [],
      trashed: data.trashed === true,
    };
  }

  /** Opens the file's bytes as a stream; nothing is buffered. `signal` cancels the download. */
  async createDriveStream(fileId: string, rangeHeader?: string, signal?: AbortSignal): Promise<DriveStream> {
    const response = await this.drive().files.get(
      { fileId, alt: 'media', supportsAllDrives: true },
      {
        responseType: 'stream',
        headers: { 'Accept-Encoding': 'identity', ...(rangeHeader ? { Range: rangeHeader } : {}) },
        ...(signal ? { signal } : {}),
      },
    );
    // The runtime value is a fetch `Headers`, which the generated typings do not reflect.
    const headers = new Headers(response.headers as unknown as Headers);
    return {
      status: response.status,
      contentLength: headers.get('content-length'),
      contentRange: headers.get('content-range'),
      body: response.data as Readable,
    };
  }

  private drive(): drive_v3.Drive {
    const email = this.configService.get<string>('GOOGLE_SERVICE_ACCOUNT_EMAIL');
    const key = this.configService.get<string>('GOOGLE_PRIVATE_KEY');
    if (!email || !key) {
      throw new ServiceUnavailableException('Google Drive тохиргоо хийгдээгүй байна.');
    }
    this.client ??= drive({
      version: 'v3',
      // Env files hold the key on one line with literal "\n".
      auth: new auth.JWT({ email, key: key.replaceAll('\\n', '\n'), scopes: [DRIVE_SCOPE] }),
    });
    return this.client;
  }
}
