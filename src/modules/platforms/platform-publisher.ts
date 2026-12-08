import type { Platform } from '../tenants/schemas/account.schema.js';

/** What a publisher returns. `externalId` is absent when the platform already had the post and the id was lost. */
export interface PublishOutcome {
  readonly externalId?: string;
  /** True when the platform accepted the post into its own scheduler and will publish it at the set time. */
  readonly scheduled?: boolean;
}

/** Everything a publisher needs for one attempt. Credentials are decrypted just for this call. */
export interface PublishContext {
  /** Decrypted account credentials (a JSON string); never log it. */
  readonly credentials: string;
  /** The platform's id of the account (Instagram business id, Page id …). */
  readonly accountExternalId: string;
  readonly videoUrl: string;
  /** When the post should go live. A publisher with its own scheduler hands this time to the platform. */
  readonly scheduledAt: Date;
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
  /** Stores new credentials (a refreshed token) encrypted on the account, so the next attempt uses them. */
  saveCredentials(credentials: string): Promise<void>;
}

/** One social network. The queue knows nothing about a network beyond this interface. */
export interface PlatformPublisher {
  readonly platform: Platform;
  /**
   * How long before `scheduledAt` the queue hands the post over. 0 = at the due time (we publish instantly);
   * more = the platform schedules it itself, up to this far ahead.
   */
  readonly leadTimeMs: number;
  publish(context: PublishContext): Promise<PublishOutcome>;
  /** After a failed attempt: did the platform publish anyway (the response may have been lost)? */
  recover(context: PublishContext): Promise<PublishOutcome | null>;
  /** For posts the platform scheduled itself: has it published them now? */
  confirmPublished?(credentials: string, externalId: string): Promise<boolean>;
}
