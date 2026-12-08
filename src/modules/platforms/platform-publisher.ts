import type { Platform } from '../tenants/schemas/account.schema.js';

/** What a publisher returns. `externalId` is absent when the platform already had the post and the id was lost. */
export interface PublishOutcome {
  readonly externalId?: string;
}

/** Everything a publisher needs for one attempt. Credentials are decrypted just for this call. */
export interface PublishContext {
  /** Decrypted account credentials (a JSON string); never log it. */
  readonly credentials: string;
  /** The platform's id of the account (Instagram business id, Page id …). */
  readonly accountExternalId: string;
  readonly videoUrl: string;
  readonly caption: string;
  readonly fileName: string;
  /** Upload container of an earlier attempt, if any. */
  readonly containerId: string | undefined;
  readonly retryCount: number;
  readonly previousError: string | undefined;
  /** Saves the container id with the job, proving the worker still owns it (throws if the lock was lost). */
  rememberContainer(containerId: string): Promise<void>;
  /** Renews the worker's lock during a long wait (throws if the lock was lost). */
  renewLock(): Promise<void>;
}

/** One social network. The queue knows nothing about a network beyond this interface. */
export interface PlatformPublisher {
  readonly platform: Platform;
  publish(context: PublishContext): Promise<PublishOutcome>;
  /** After a failed attempt: did the platform publish anyway (the response may have been lost)? */
  recover(context: PublishContext): Promise<PublishOutcome | null>;
}
