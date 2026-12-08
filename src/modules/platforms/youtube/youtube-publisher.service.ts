import { Injectable } from '@nestjs/common';
import { MAX_RETRIES } from '../../queue/queue.constants.js';
import { Platform } from '../../tenants/schemas/account.schema.js';
import { redact, youtubeDescription, youtubeTitle } from '../caption.js';
import type { PlatformPublisher, PublishContext, PublishOutcome } from '../platform-publisher.js';

export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const YOUTUBE_UPLOAD_URL = 'https://www.googleapis.com/upload/youtube/v3/videos';
export const YOUTUBE_VIDEOS_URL = 'https://www.googleapis.com/youtube/v3/videos';
const TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 300_000;
/** A schedule closer than this is published at once instead. */
export const MIN_REMOTE_LEAD_MS = 15 * 60_000;
export const DEFAULT_SCHEDULE_DAYS = 25;
/** "Travel & Events". */
const CATEGORY_ID = '19';

export interface YoutubeCredentials {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly refreshToken: string;
}

export function parseYoutubeCredentials(raw: string): YoutubeCredentials {
  try {
    const parsed = JSON.parse(raw) as Partial<YoutubeCredentials>;
    if (parsed.clientId && parsed.clientSecret && parsed.refreshToken) {
      return { clientId: parsed.clientId, clientSecret: parsed.clientSecret, refreshToken: parsed.refreshToken };
    }
  } catch {
    // Falls through to the error below.
  }
  throw new Error('YouTube credentials need clientId, clientSecret and refreshToken');
}

export function scheduleDaysFromEnv(raw: string | undefined): number {
  const days = Number(raw);
  return Number.isInteger(days) && days >= 1 && days <= 365 ? days : DEFAULT_SCHEDULE_DAYS;
}

/**
 * Uploads a Short to a channel with the YouTube Data API (resumable upload; the video is downloaded from its
 * signed URL here, because YouTube cannot fetch by URL). A post far enough ahead is uploaded as private with
 * `publishAt`, so YouTube itself makes it public on time. The upload session address is the "container":
 * after a restart we ask that session whether the upload finished instead of uploading a second copy.
 * Note: a project that has not passed Google's API audit gets every upload locked to private.
 */
@Injectable()
export class YoutubePublisherService implements PlatformPublisher {
  readonly platform = Platform.YOUTUBE;
  scheduleDays = scheduleDaysFromEnv(process.env.YOUTUBE_SCHEDULE_DAYS);

  get leadTimeMs(): number {
    return this.scheduleDays * 86_400_000;
  }

  async publish(context: PublishContext): Promise<PublishOutcome> {
    const credentials = parseYoutubeCredentials(context.credentials);
    const remote = context.scheduledAt.getTime() - Date.now() >= MIN_REMOTE_LEAD_MS;
    const outcome = (id: string): PublishOutcome => (remote ? { externalId: id, scheduled: true } : { externalId: id });
    const secrets = [credentials.clientSecret, credentials.refreshToken];
    const access = await this.accessToken(credentials);
    try {
      if (context.containerId) {
        const resumed = await this.checkSession(access, context.containerId);
        if (resumed) {
          return outcome(resumed);
        }
      }
      if (context.retryCount >= MAX_RETRIES) {
        throw new Error(context.previousError ?? 'Publishing was interrupted too many times');
      }
      const video = await this.download(context.videoUrl);
      const session = await this.startSession(access, context, video.byteLength, remote);
      await context.rememberContainer(session);
      return outcome(await this.upload(access, session, video));
    } catch (error) {
      throw new Error(redact(error instanceof Error ? error.message : String(error), [...secrets, access]));
    }
  }

  async recover(context: PublishContext): Promise<PublishOutcome | null> {
    if (!context.containerId) {
      return null;
    }
    const credentials = parseYoutubeCredentials(context.credentials);
    const remote = context.scheduledAt.getTime() - Date.now() >= MIN_REMOTE_LEAD_MS;
    try {
      const id = await this.checkSession(await this.accessToken(credentials), context.containerId);
      return id ? (remote ? { externalId: id, scheduled: true } : { externalId: id }) : null;
    } catch {
      return null;
    }
  }

  async confirmPublished(rawCredentials: string, externalId: string): Promise<boolean> {
    const access = await this.accessToken(parseYoutubeCredentials(rawCredentials));
    const response = await fetch(`${YOUTUBE_VIDEOS_URL}?${new URLSearchParams({ part: 'status', id: externalId })}`, {
      headers: { Authorization: `Bearer ${access}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await response.json().catch(() => ({}))) as { items?: { status?: { privacyStatus?: string } }[] };
    return response.ok && body.items?.[0]?.status?.privacyStatus === 'public';
  }

  private async accessToken(credentials: YoutubeCredentials): Promise<string> {
    const response = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
        refresh_token: credentials.refreshToken,
        grant_type: 'refresh_token',
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await response.json().catch(() => ({}))) as { access_token?: string; error?: string; error_description?: string };
    if (!response.ok || !body.access_token) {
      throw new Error(redact(`Google token refresh failed (${response.status}): ${body.error ?? 'unknown'} ${body.error_description ?? ''}`.trim(), [credentials.clientSecret, credentials.refreshToken]));
    }
    return body.access_token;
  }

  private async download(url: string): Promise<Uint8Array<ArrayBuffer>> {
    const response = await fetch(url, { signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) });
    if (!response.ok) {
      throw new Error(`Could not read the video from storage (${response.status})`);
    }
    return new Uint8Array(await response.arrayBuffer());
  }

  private async startSession(access: string, context: PublishContext, size: number, remote: boolean): Promise<string> {
    const status = remote
      ? { privacyStatus: 'private', publishAt: context.scheduledAt.toISOString(), selfDeclaredMadeForKids: false }
      : { privacyStatus: 'public', selfDeclaredMadeForKids: false };
    const response = await fetch(`${YOUTUBE_UPLOAD_URL}?${new URLSearchParams({ uploadType: 'resumable', part: 'snippet,status' })}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${access}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': 'video/mp4',
        'X-Upload-Content-Length': String(size),
      },
      body: JSON.stringify({
        snippet: { title: youtubeTitle(context.caption), description: youtubeDescription(context.caption), categoryId: CATEGORY_ID },
        status,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const session = response.headers.get('location');
    if (!response.ok || !session) {
      const body = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
      throw new Error(`YouTube upload could not start (${response.status}): ${body.error?.message ?? 'no upload address'}`);
    }
    return session;
  }

  private async upload(access: string, session: string, video: Uint8Array<ArrayBuffer>, offset = 0): Promise<string> {
    const response = await fetch(session, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${access}`,
        'Content-Type': 'video/mp4',
        'Content-Length': String(video.byteLength - offset),
        ...(offset > 0 ? { 'Content-Range': `bytes ${offset}-${video.byteLength - 1}/${video.byteLength}` } : {}),
      },
      body: video.subarray(offset),
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    });
    const body = (await response.json().catch(() => ({}))) as { id?: string; error?: { message?: string } };
    if (!response.ok || !body.id) {
      throw new Error(`YouTube upload failed (${response.status}): ${body.error?.message ?? 'no video id returned'}`);
    }
    return body.id;
  }

  /** Asks an earlier upload session what happened: the video id if it finished, otherwise null. */
  private async checkSession(access: string, session: string): Promise<string | null> {
    const response = await fetch(session, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${access}`, 'Content-Length': '0', 'Content-Range': 'bytes */*' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 200 || response.status === 201) {
      return ((await response.json().catch(() => ({}))) as { id?: string }).id ?? null;
    }
    return null;
  }
}
