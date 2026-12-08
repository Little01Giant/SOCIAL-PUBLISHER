import { Injectable } from '@nestjs/common';
import { setTimeout as sleep } from 'node:timers/promises';
import { MAX_RETRIES } from '../../queue/queue.constants.js';
import { Platform } from '../../tenants/schemas/account.schema.js';
import { GRAPH_API_BASE, GRAPH_TIMEOUT_MS, parseMetaCredentials } from '../instagram/instagram-publisher.service.js';
import type { PlatformPublisher, PublishContext, PublishOutcome } from '../platform-publisher.js';

/** Video uploads go to a separate host; the same version number as the rest of the Graph API. */
export const GRAPH_VIDEO_BASE = GRAPH_API_BASE.replace('https://graph.', 'https://graph-video.');
export const POLL_INTERVAL_MS = 5000;
/** Facebook can take a few minutes to process a video. */
export const MAX_POLL_ATTEMPTS = 60;
/** Facebook's scheduler reaches about 30 days ahead; 28 keeps a safe margin. Override with FACEBOOK_SCHEDULE_DAYS. */
export const DEFAULT_SCHEDULE_DAYS = 28;
/** Facebook refuses a schedule closer than ~10 minutes; anything nearer is published at once. */
export const MIN_REMOTE_LEAD_MS = 15 * 60_000;

/** A whole number of days from 1 to 29; anything else falls back to the default. */
export function scheduleDaysFromEnv(raw: string | undefined): number {
  const days = Number(raw);
  return Number.isInteger(days) && days >= 1 && days <= 29 ? days : DEFAULT_SCHEDULE_DAYS;
}

type VideoStatus = 'uploading' | 'processing' | 'ready' | 'error' | 'expired';

interface GraphResponse {
  readonly id?: string;
  readonly published?: boolean;
  readonly status?: { video_status?: VideoStatus; processing_progress?: number };
  readonly error?: { message?: string; code?: number; error_subcode?: number; error_user_msg?: string };
}

/**
 * Publishes a video to a Facebook Page through the Graph API. A post far enough ahead is handed to Facebook's own
 * scheduler (`scheduled_publish_time`), so it goes live on time even if this server is asleep; a post due now is
 * published at once. Meta downloads it from `videoUrl`
 * (`file_url`), so nothing passes through this server. `accountExternalId` is the Page id and the stored
 * credential is the Page access token. The Facebook video id is the "container": it is saved before waiting,
 * so a restart asks Facebook about that video instead of uploading a second copy.
 */
@Injectable()
export class FacebookPublisherService implements PlatformPublisher {
  readonly platform = Platform.FACEBOOK;
  /** Public so tests can run without waiting. */
  pollIntervalMs = POLL_INTERVAL_MS;
  /** Public so tests (and a different setting) can change how far ahead Facebook schedules. */
  scheduleDays = scheduleDaysFromEnv(process.env.FACEBOOK_SCHEDULE_DAYS);

  get leadTimeMs(): number {
    return this.scheduleDays * 86_400_000;
  }

  async publish(context: PublishContext): Promise<PublishOutcome> {
    const token = parseMetaCredentials(context.credentials);
    const remote = context.scheduledAt.getTime() - Date.now() >= MIN_REMOTE_LEAD_MS;
    const outcome = (externalId: string): PublishOutcome => (remote ? { externalId, scheduled: true } : { externalId });
    let videoId = context.containerId;
    if (videoId) {
      const status = await this.getStatus(token, videoId);
      if (status === 'ready') {
        return outcome(videoId);
      }
      if (status === 'error' || status === 'expired') {
        videoId = undefined;
      }
    }
    if (context.retryCount >= MAX_RETRIES) {
      throw new Error(context.previousError ?? 'Publishing was interrupted too many times');
    }
    if (!videoId) {
      videoId = await this.upload(token, context, remote);
      await context.rememberContainer(videoId);
    }
    await this.waitUntilReady(token, videoId, context);
    return outcome(videoId);
  }

  async recover(context: PublishContext): Promise<PublishOutcome | null> {
    if (!context.containerId) {
      return null;
    }
    const token = parseMetaCredentials(context.credentials);
    const status = await this.getStatus(token, context.containerId).catch(() => null);
    if (status !== 'ready') {
      return null;
    }
    const remote = context.scheduledAt.getTime() - Date.now() >= MIN_REMOTE_LEAD_MS;
    return remote ? { externalId: context.containerId, scheduled: true } : { externalId: context.containerId };
  }

  async confirmPublished(credentials: string, externalId: string): Promise<boolean> {
    const token = parseMetaCredentials(credentials);
    const query = new URLSearchParams({ fields: 'published', access_token: token });
    const body = await this.request(token, GRAPH_API_BASE, `${encodeURIComponent(externalId)}?${query.toString()}`, { method: 'GET' });
    return body.published === true;
  }

  private async upload(token: string, context: PublishContext, remote: boolean): Promise<string> {
    const body = await this.request(token, GRAPH_VIDEO_BASE, `${context.accountExternalId}/videos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        file_url: context.videoUrl,
        description: context.caption,
        ...(remote
          ? { published: false, unpublished_content_type: 'SCHEDULED', scheduled_publish_time: Math.floor(context.scheduledAt.getTime() / 1000) }
          : { published: true }),
        access_token: token,
      }),
    });
    if (!body.id) {
      throw new Error('Facebook videos returned no id');
    }
    return body.id;
  }

  private async getStatus(token: string, videoId: string): Promise<VideoStatus> {
    const query = new URLSearchParams({ fields: 'status', access_token: token });
    const body = await this.request(token, GRAPH_API_BASE, `${encodeURIComponent(videoId)}?${query.toString()}`, { method: 'GET' });
    return body.status?.video_status ?? 'processing';
  }

  /** Resolves once Facebook finished processing (the video is then live); throws on an error or after the last check. */
  private async waitUntilReady(token: string, videoId: string, context: PublishContext): Promise<void> {
    for (let attempt = 1; attempt <= MAX_POLL_ATTEMPTS; attempt += 1) {
      await sleep(this.pollIntervalMs);
      const status = await this.getStatus(token, videoId);
      if (status === 'ready') {
        return;
      }
      if (status === 'error' || status === 'expired') {
        throw new Error(`Facebook video ${videoId} ${status}`);
      }
      await context.renewLock();
    }
    throw new Error(`Facebook video ${videoId} was not ready after ${MAX_POLL_ATTEMPTS} checks`);
  }

  private async request(token: string, base: string, path: string, init: RequestInit): Promise<GraphResponse> {
    const response = await fetch(`${base}/${path}`, { ...init, signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS) });
    const body = (await response.json().catch(() => ({}))) as GraphResponse;
    if (!response.ok || body.error) {
      const error = body.error ?? {};
      const detail = [error.message, error.error_user_msg].filter(Boolean).join(' - ') || 'unknown error';
      const message = `Facebook API ${response.status} (code ${error.code ?? '?'}/${error.error_subcode ?? '?'}): ${detail}`;
      throw new Error(message.replaceAll(token, '[token]'));
    }
    return body;
  }
}
