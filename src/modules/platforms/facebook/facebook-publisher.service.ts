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

type VideoStatus = 'uploading' | 'processing' | 'ready' | 'error' | 'expired';

interface GraphResponse {
  readonly id?: string;
  readonly status?: { video_status?: VideoStatus; processing_progress?: number };
  readonly error?: { message?: string; code?: number; error_subcode?: number; error_user_msg?: string };
}

/**
 * Publishes a video to a Facebook Page through the Graph API. Meta downloads it from `videoUrl`
 * (`file_url`), so nothing passes through this server. `accountExternalId` is the Page id and the stored
 * credential is the Page access token. The Facebook video id is the "container": it is saved before waiting,
 * so a restart asks Facebook about that video instead of uploading a second copy.
 */
@Injectable()
export class FacebookPublisherService implements PlatformPublisher {
  readonly platform = Platform.FACEBOOK;
  /** Public so tests can run without waiting. */
  pollIntervalMs = POLL_INTERVAL_MS;

  async publish(context: PublishContext): Promise<PublishOutcome> {
    const token = parseMetaCredentials(context.credentials);
    let videoId = context.containerId;
    if (videoId) {
      const status = await this.getStatus(token, videoId);
      if (status === 'ready') {
        return { externalId: videoId };
      }
      if (status === 'error' || status === 'expired') {
        videoId = undefined;
      }
    }
    if (context.retryCount >= MAX_RETRIES) {
      throw new Error(context.previousError ?? 'Publishing was interrupted too many times');
    }
    if (!videoId) {
      videoId = await this.upload(token, context);
      await context.rememberContainer(videoId);
    }
    await this.waitUntilReady(token, videoId, context);
    return { externalId: videoId };
  }

  async recover(context: PublishContext): Promise<PublishOutcome | null> {
    if (!context.containerId) {
      return null;
    }
    const token = parseMetaCredentials(context.credentials);
    const status = await this.getStatus(token, context.containerId).catch(() => null);
    return status === 'ready' ? { externalId: context.containerId } : null;
  }

  private async upload(token: string, context: PublishContext): Promise<string> {
    const body = await this.request(token, GRAPH_VIDEO_BASE, `${context.accountExternalId}/videos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        file_url: context.videoUrl,
        description: context.caption,
        published: true,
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
