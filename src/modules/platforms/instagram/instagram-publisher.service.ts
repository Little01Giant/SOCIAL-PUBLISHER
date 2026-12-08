import { Injectable } from '@nestjs/common';
import { setTimeout as sleep } from 'node:timers/promises';
import { Platform } from '../../tenants/schemas/account.schema.js';
import type { PlatformPublisher, PublishContext, PublishOutcome } from '../platform-publisher.js';

import { MAX_RETRIES } from '../../queue/queue.constants.js';

export const GRAPH_API_BASE = 'https://graph.facebook.com/v26.0';
export const POLL_INTERVAL_MS = 5000;
export const MAX_POLL_ATTEMPTS = 30;
export const GRAPH_TIMEOUT_MS = 30_000;

export type ContainerStatusCode = 'IN_PROGRESS' | 'FINISHED' | 'PUBLISHED' | 'ERROR' | 'EXPIRED';

interface GraphResponse {
  readonly id?: string;
  readonly status_code?: ContainerStatusCode;
  readonly status?: string;
  readonly error?: { message?: string; code?: number; error_subcode?: number; error_user_msg?: string };
}

/** Credentials JSON stored for an Instagram/Facebook account: `{"accessToken":"…"}`. */
export function parseMetaCredentials(raw: string): string {
  try {
    const token = (JSON.parse(raw) as { accessToken?: unknown }).accessToken;
    if (typeof token === 'string' && token.length > 0) {
      return token;
    }
  } catch {
    // Fall through: a bare token string is also accepted below.
  }
  if (raw.length > 0 && !raw.trim().startsWith('{')) {
    return raw.trim();
  }
  throw new Error('Account credentials have no accessToken');
}

/** Meta Graph API client for publishing Instagram Reels. The access token is never put in a log or error message. */
@Injectable()
export class InstagramPublisherService implements PlatformPublisher {
  readonly platform = Platform.INSTAGRAM;
  /** Instagram's API cannot schedule Reels here, so the queue publishes at the due time. */
  readonly leadTimeMs = 0;
  /** Public so tests can run without waiting. */
  pollIntervalMs = POLL_INTERVAL_MS;

  async publish(context: PublishContext): Promise<PublishOutcome> {
    const token = parseMetaCredentials(context.credentials);
    // An earlier attempt may have got further than the database knows; ask Meta before creating anything,
    // otherwise a restart right after publishing would post the same Reel twice.
    let containerId = context.containerId;
    if (containerId) {
      const { statusCode } = await this.getContainerStatus(token, containerId);
      if (statusCode === 'PUBLISHED') {
        return {};
      }
      if (statusCode === 'ERROR' || statusCode === 'EXPIRED') {
        containerId = undefined;
      }
    }
    if (context.retryCount >= MAX_RETRIES) {
      throw new Error(context.previousError ?? 'Publishing was interrupted too many times');
    }
    if (!containerId) {
      containerId = await this.createContainer(token, context);
      await context.rememberContainer(containerId);
    }
    await this.waitUntilFinished(token, containerId);
    await context.renewLock();
    return { externalId: await this.publishContainer(token, context.accountExternalId, containerId) };
  }

  async recover(context: PublishContext): Promise<PublishOutcome | null> {
    if (!context.containerId) {
      return null;
    }
    const token = parseMetaCredentials(context.credentials);
    const status = await this.getContainerStatus(token, context.containerId).catch(() => null);
    return status?.statusCode === 'PUBLISHED' ? {} : null;
  }

  private async createContainer(token: string, context: PublishContext): Promise<string> {
    const body = await this.post(token, `${context.accountExternalId}/media`, {
      media_type: 'REELS',
      video_url: context.videoUrl,
      caption: context.caption,
      share_to_feed: true,
    });
    return this.requireId(body, 'media');
  }

  private async getContainerStatus(token: string, creationId: string): Promise<{ statusCode: ContainerStatusCode; detail: string }> {
    const query = new URLSearchParams({ fields: 'status_code,status', access_token: token });
    const body = await this.request(token, `${encodeURIComponent(creationId)}?${query.toString()}`, { method: 'GET' });
    return { statusCode: body.status_code ?? 'IN_PROGRESS', detail: body.status ?? '' };
  }

  /** Resolves once Meta has processed the video; throws on ERROR, EXPIRED or after the last attempt. */
  private async waitUntilFinished(token: string, creationId: string): Promise<void> {
    for (let attempt = 1; attempt <= MAX_POLL_ATTEMPTS; attempt += 1) {
      await sleep(this.pollIntervalMs);
      const { statusCode, detail } = await this.getContainerStatus(token, creationId);
      if (statusCode === 'FINISHED') {
        return;
      }
      if (statusCode === 'ERROR' || statusCode === 'EXPIRED') {
        throw new Error(`Instagram container ${creationId} ${statusCode}: ${detail || 'no details from Meta'}`);
      }
    }
    throw new Error(`Instagram container ${creationId} was not FINISHED after ${MAX_POLL_ATTEMPTS} checks`);
  }

  private async publishContainer(token: string, businessId: string, creationId: string): Promise<string> {
    const body = await this.post(token, `${businessId}/media_publish`, { creation_id: creationId });
    return this.requireId(body, 'media_publish');
  }

  private post(token: string, path: string, payload: Record<string, string | boolean>): Promise<GraphResponse> {
    return this.request(token, path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, access_token: token }),
    });
  }

  private requireId(body: GraphResponse, endpoint: string): string {
    if (!body.id) {
      throw new Error(`Instagram ${endpoint} returned no id`);
    }
    return body.id;
  }

  private async request(token: string, path: string, init: RequestInit): Promise<GraphResponse> {
    const response = await fetch(`${GRAPH_API_BASE}/${path}`, { ...init, signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS) });
    const body = (await response.json().catch(() => ({}))) as GraphResponse;
    if (!response.ok || body.error) {
      const error = body.error ?? {};
      const detail = [error.message, error.error_user_msg].filter(Boolean).join(' - ') || 'unknown error';
      const message = `Instagram API ${response.status} (code ${error.code ?? '?'}/${error.error_subcode ?? '?'}): ${detail}`;
      throw new Error(message.replaceAll(token, '[token]'));
    }
    return body;
  }
}
