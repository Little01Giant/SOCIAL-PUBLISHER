import { Injectable } from '@nestjs/common';
import { setTimeout as sleep } from 'node:timers/promises';
import { MAX_RETRIES } from '../../queue/queue.constants.js';
import { Platform } from '../../tenants/schemas/account.schema.js';
import { forTikTok, redact } from '../caption.js';
import type { PlatformPublisher, PublishContext, PublishOutcome } from '../platform-publisher.js';

export const TIKTOK_API = 'https://open.tiktokapis.com/v2';
export const POLL_INTERVAL_MS = 5000;
export const MAX_POLL_ATTEMPTS = 60;
const TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 300_000;
/** TikTok accepts a whole file in one chunk up to 64 MB. */
const MAX_SINGLE_CHUNK = 64 * 1024 * 1024;

export interface TiktokCredentials {
  readonly clientKey: string;
  readonly clientSecret: string;
  readonly refreshToken: string;
}

export function parseTiktokCredentials(raw: string): TiktokCredentials {
  try {
    const parsed = JSON.parse(raw) as Partial<TiktokCredentials>;
    if (parsed.clientKey && parsed.clientSecret && parsed.refreshToken) {
      return { clientKey: parsed.clientKey, clientSecret: parsed.clientSecret, refreshToken: parsed.refreshToken };
    }
  } catch {
    // Falls through to the error below.
  }
  throw new Error('TikTok credentials need clientKey, clientSecret and refreshToken');
}

interface TiktokEnvelope {
  readonly data?: Record<string, unknown>;
  readonly error?: { code?: string; message?: string };
}

/**
 * Posts a video to TikTok with the Content Posting API, uploading the file itself (FILE_UPLOAD) because TikTok's
 * pull-from-URL needs a verified domain. The access token lasts a day, so each attempt first trades the refresh
 * token for a new one and saves any new refresh token TikTok returns. The publish id is the "container".
 * `TIKTOK_PRIVACY_LEVEL` stays SELF_ONLY (private) until the app passes TikTok's audit; before that TikTok refuses public posts.
 */
@Injectable()
export class TiktokPublisherService implements PlatformPublisher {
  readonly platform = Platform.TIKTOK;
  readonly leadTimeMs = 0;
  pollIntervalMs = POLL_INTERVAL_MS;
  privacyLevel = process.env.TIKTOK_PRIVACY_LEVEL ?? 'SELF_ONLY';

  async publish(context: PublishContext): Promise<PublishOutcome> {
    const credentials = parseTiktokCredentials(context.credentials);
    const access = await this.accessToken(credentials, context);
    const secrets = [credentials.clientSecret, credentials.refreshToken, access];
    try {
      let publishId = context.containerId;
      if (publishId) {
        const status = await this.status(access, publishId);
        if (status.state === 'PUBLISH_COMPLETE') {
          return status.postId ? { externalId: status.postId } : {};
        }
        if (status.state === 'FAILED') {
          publishId = undefined;
        }
      }
      if (context.retryCount >= MAX_RETRIES) {
        throw new Error(context.previousError ?? 'Publishing was interrupted too many times');
      }
      if (!publishId) {
        publishId = await this.start(access, context);
      }
      return await this.waitUntilPublished(access, publishId);
    } catch (error) {
      throw new Error(redact(error instanceof Error ? error.message : String(error), secrets));
    }
  }

  async recover(context: PublishContext): Promise<PublishOutcome | null> {
    if (!context.containerId) {
      return null;
    }
    try {
      const credentials = parseTiktokCredentials(context.credentials);
      const status = await this.status(await this.accessToken(credentials, context), context.containerId);
      return status.state === 'PUBLISH_COMPLETE' ? (status.postId ? { externalId: status.postId } : {}) : null;
    } catch {
      return null;
    }
  }

  private async accessToken(credentials: TiktokCredentials, context: PublishContext): Promise<string> {
    const response = await fetch(`${TIKTOK_API}/oauth/token/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_key: credentials.clientKey,
        client_secret: credentials.clientSecret,
        grant_type: 'refresh_token',
        refresh_token: credentials.refreshToken,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await response.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; error?: string; error_description?: string };
    if (!response.ok || !body.access_token) {
      throw new Error(redact(`TikTok token refresh failed (${response.status}): ${body.error ?? 'unknown'} ${body.error_description ?? ''}`.trim(), [credentials.clientSecret, credentials.refreshToken]));
    }
    if (body.refresh_token && body.refresh_token !== credentials.refreshToken) {
      await context.saveCredentials(JSON.stringify({ ...credentials, refreshToken: body.refresh_token }));
    }
    return body.access_token;
  }

  /** Initialises the post, uploads the file in one chunk, and returns the publish id. */
  private async start(access: string, context: PublishContext): Promise<string> {
    const download = await fetch(context.videoUrl, { signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) });
    if (!download.ok) {
      throw new Error(`Could not read the video from storage (${download.status})`);
    }
    const video = new Uint8Array(await download.arrayBuffer());
    if (video.byteLength > MAX_SINGLE_CHUNK) {
      throw new Error(`Video is ${video.byteLength} bytes; this publisher sends at most 64 MB in one chunk`);
    }
    const init = await this.api(access, 'post/publish/video/init/', {
      post_info: { title: forTikTok(context.caption), privacy_level: this.privacyLevel },
      source_info: { source: 'FILE_UPLOAD', video_size: video.byteLength, chunk_size: video.byteLength, total_chunk_count: 1 },
    });
    const publishId = String(init.data?.publish_id ?? '');
    const uploadUrl = String(init.data?.upload_url ?? '');
    if (!publishId || !uploadUrl) {
      throw new Error('TikTok init returned no publish_id or upload_url');
    }
    await context.rememberContainer(publishId);
    const upload = await fetch(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': 'video/mp4',
        'Content-Length': String(video.byteLength),
        'Content-Range': `bytes 0-${video.byteLength - 1}/${video.byteLength}`,
      },
      body: video,
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    });
    if (!upload.ok) {
      throw new Error(`TikTok upload failed (${upload.status})`);
    }
    return publishId;
  }

  private async status(access: string, publishId: string): Promise<{ state: string; postId?: string; reason?: string }> {
    const body = await this.api(access, 'post/publish/status/fetch/', { publish_id: publishId });
    const ids = body.data?.publicaly_available_post_id ?? body.data?.publicly_available_post_id;
    const postId = Array.isArray(ids) && ids.length > 0 ? String(ids[0]) : undefined;
    return {
      state: String(body.data?.status ?? 'PROCESSING_UPLOAD'),
      ...(postId ? { postId } : {}),
      ...(body.data?.fail_reason ? { reason: String(body.data.fail_reason) } : {}),
    };
  }

  private async waitUntilPublished(access: string, publishId: string): Promise<PublishOutcome> {
    for (let attempt = 1; attempt <= MAX_POLL_ATTEMPTS; attempt += 1) {
      await sleep(this.pollIntervalMs);
      const status = await this.status(access, publishId);
      if (status.state === 'PUBLISH_COMPLETE') {
        return status.postId ? { externalId: status.postId } : {};
      }
      if (status.state === 'FAILED') {
        throw new Error(`TikTok publish ${publishId} failed: ${status.reason ?? 'no reason given'}`);
      }
    }
    throw new Error(`TikTok publish ${publishId} was not complete after ${MAX_POLL_ATTEMPTS} checks`);
  }

  private async api(access: string, path: string, payload: Record<string, unknown>): Promise<TiktokEnvelope> {
    const response = await fetch(`${TIKTOK_API}/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await response.json().catch(() => ({}))) as TiktokEnvelope;
    if (!response.ok || (body.error?.code && body.error.code !== 'ok')) {
      throw new Error(`TikTok API ${response.status} (${body.error?.code ?? '?'}): ${body.error?.message ?? 'unknown error'}`);
    }
    return body;
  }
}
