/** The few object-storage operations the app needs. R2 implements it; tests use an in-memory copy. */
export interface ObjectStore {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  /** Size in bytes, or null when the object does not exist. */
  head(key: string): Promise<{ size: number } | null>;
  /** A link anyone can download the object from until it expires; the bucket itself stays private. */
  signedUrl(key: string, ttlSeconds: number): Promise<string>;
  delete(keys: readonly string[]): Promise<void>;
  /** Every key under a prefix. */
  list(prefix: string): Promise<string[]>;
}

/**
 * Keys this app is allowed to create and delete: `<tenantSlug>/<YYYY-MM>/<fileId>.mp4`.
 * Cleanup refuses anything else, so a bug can never delete another folder of the bucket.
 */
export const MEDIA_KEY_PATTERN = /^[a-z0-9][a-z0-9-]{1,40}\/\d{4}-(0[1-9]|1[0-2])\/[A-Za-z0-9_-]{1,200}\.mp4$/;

export function mediaKeyFor(tenantSlug: string, month: string, fileId: string): string {
  const key = `${tenantSlug}/${month}/${fileId}.mp4`;
  if (!MEDIA_KEY_PATTERN.test(key)) {
    throw new Error(`Refusing to build an unsafe media key for ${fileId}`);
  }
  return key;
}
