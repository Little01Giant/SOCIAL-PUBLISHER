import { Injectable } from '@nestjs/common';
import { setTimeout as sleep } from 'node:timers/promises';
import { MAX_RETRIES } from '../../queue/queue.constants.js';
import { Platform } from '../../tenants/schemas/account.schema.js';
import { forThreads, redact } from '../caption.js';
import type { PlatformPublisher, PublishContext, PublishOutcome } from '../platform-publisher.js';

export const THREADS_API_BASE = 'https://graph.threads.net/v1.0';
export const THREADS_REFRESH_URL = 'https://graph.threads.net/refresh_access_token';
export const POLL_INTERVAL_MS = 5000;
export const MAX_POLL_ATTEMPTS = 40;
const TIMEOUT_MS = 30_000;
/** A long-lived Threads token lasts 60 days; renew it when it is older than this. */
const REFRESH_AFTER_MS = 30 * 86_400_000;

type ContainerStatus = 'IN_PROGRESS' | 'FINISHED' | 'PUBLISHED' | 'ERROR' | 'EXPIRED';

interface GraphResponse {
  readonly id?: string;
  readonly status?: ContainerStatus;
  readonly error_message?: string;
  readonly access_token?: string;
  readonly error?: { message?: string; code?: number; error_subcode?: number };
}

interface ThreadsCredentials {
  readonly accessToken: string;
  /** ISO time the token was issued or last renewed; absent for a token pasted in by hand. */
  readonly refreshedAt?: string;
}

export function parseThreadsCredentials(raw: string): ThreadsCredentials {
  try {
    const parsed = JSON.parse(raw) as Partial<ThreadsCredentials>;
    if (typeof parsed.accessToken === 'string' && parsed.accessToken.length > 0) {
      return { accessToken: parsed.accessToken, ...(parsed.refreshedAt ? { refreshedAt: parsed.refreshedAt } : {}) };
    }
  } catch {
    // A bare token string is accepted below.
  }
  if (raw.length > 0 && !raw.trim().startsWith('{')) {
    return { accessToken: raw.trim() };
  }
  throw new Error('Threads credentials have no accessToken');
}

/** Publishes a video post to Threads: create a container from the video URL, wait until FINISHED, publish. Instant only. */
@Injectable()
export class ThreadsPublisherService implements PlatformPublisher {
  readonly platform = Platform.THREADS;
  readonly leadTimeMs = 0;
  /** Public so tests can run without waiting. */
  pollIntervalMs = POLL_INTERVAL_MS;

  async publish(context: PublishContext): Promise<PublishOutcome> {
    const token = await this.currentToken(context);
    let containerId = context.containerId;
    if (containerId) {
      const status = await this.status(token, containerId);
      if (status === 'PUBLISHED') {
        return {};
      }
      if (status === 'ERROR' || status === 'EXPIRED') {
        containerId = undefined;
      }
    }
    if (context.retryCount >= MAX_RETRIES) {
      throw new Error(context.previousError ?? 'Publishing was interrupted too many times');
    }
    if (!containerId) {
      const created = await this.call(token, `${context.accountExternalId}/threads`, 'POST', {
        media_type: 'VIDEO',
        video_url: context.videoUrl,
        text: forThreads(context.caption),
      });
      containerId = this.requireId(created, 'threads');
      await context.rememberContainer(containerId);
    }
    await this.waitUntilFinished(token, containerId);
    await context.renewLock();
    const published = await this.call(token, `${context.accountExternalId}/threads_publish`, 'POST', { creation_id: containerId });
    return { externalId: this.requireId(published, 'threads_publish') };
  }

  async recover(context: PublishContext): Promise<PublishOutcome | null> {
    if (!context.containerId) {
      return null;
    }
    const { accessToken } = parseThreadsCredentials(context.credentials);
    const status = await this.status(accessToken, context.containerId).catch(() => null);
    return status === 'PUBLISHED' ? {} : null;
  }

  /** Renews an old token first, saving the new one; a failed renewal keeps the old token (it may still work). */
  private async currentToken(context: PublishContext): Promise<string> {
    const credentials = parseThreadsCredentials(context.credentials);
    const age = credentials.refreshedAt ? Date.now() - Date.parse(credentials.refreshedAt) : Number.POSITIVE_INFINITY;
    if (!credentials.refreshedAt || age < REFRESH_AFTER_MS) {
      return credentials.accessToken;
    }
    try {
      const query = new URLSearchParams({ grant_type: 'th_refresh_token', access_token: credentials.accessToken });
      const response = await this.request(credentials.accessToken, `${THREADS_REFRESH_URL}?${query.toString()}`, { method: 'GET' });
      if (response.access_token) {
        await context.saveCredentials(JSON.stringify({ accessToken: response.access_token, refreshedAt: new Date().toISOString() }));
        return response.access_token;
      }
    } catch {
      // Keep using the old token.
    }
    return credentials.accessToken;
  }

  private async status(token: string, containerId: string): Promise<ContainerStatus> {
    const query = new URLSearchParams({ fields: 'status,error_message', access_token: token });
    const body = await this.request(token, `${THREADS_API_BASE}/${encodeURIComponent(containerId)}?${query.toString()}`, { method: 'GET' });
    return body.status ?? 'IN_PROGRESS';
  }

  private async waitUntilFinished(token: string, containerId: string): Promise<void> {
    for (let attempt = 1; attempt <= MAX_POLL_ATTEMPTS; attempt += 1) {
      await sleep(this.pollIntervalMs);
      const status = await this.status(token, containerId);
      if (status === 'FINISHED') {
        return;
      }
      if (status === 'ERROR' || status === 'EXPIRED') {
        throw new Error(`Threads container ${containerId} ${status}`);
      }
    }
    throw new Error(`Threads container ${containerId} was not FINISHED after ${MAX_POLL_ATTEMPTS} checks`);
  }

  private call(token: string, path: string, method: 'POST', payload: Record<string, string>): Promise<GraphResponse> {
    return this.request(token, `${THREADS_API_BASE}/${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, access_token: token }),
    });
  }

  private requireId(body: GraphResponse, endpoint: string): string {
    if (!body.id) {
      throw new Error(`Threads ${endpoint} returned no id`);
    }
    return body.id;
  }

  private async request(token: string, url: string, init: RequestInit): Promise<GraphResponse> {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body = (await response.json().catch(() => ({}))) as GraphResponse;
    if (!response.ok || body.error) {
      const error = body.error ?? {};
      throw new Error(redact(`Threads API ${response.status} (code ${error.code ?? '?'}/${error.error_subcode ?? '?'}): ${error.message ?? 'unknown error'}`, [token]));
    }
    return body;
  }
}
