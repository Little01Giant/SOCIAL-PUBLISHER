import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { ObjectStore } from './object-store.js';

export interface R2Settings {
  readonly accountId: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly bucket: string;
}

/** R2 accepts up to 1000 keys per delete request. */
const DELETE_BATCH = 1000;

/** Cloudflare R2 through its S3-compatible API. Credentials stay inside the S3 client and are never logged. */
export class R2ObjectStore implements ObjectStore {
  private readonly bucket: string;

  constructor(
    settings: R2Settings,
    private readonly client: Pick<S3Client, 'send'> = new S3Client(clientConfig(settings)),
  ) {
    this.bucket = settings.bucket;
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        // Keys are unique per file and month, so a cached copy is never stale.
        CacheControl: 'public, max-age=31536000, immutable',
      }),
    );
  }

  async head(key: string): Promise<{ size: number } | null> {
    try {
      const response = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { size: response.ContentLength ?? 0 };
    } catch (error) {
      const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 404 || (error as { name?: string }).name === 'NotFound') {
        return null;
      }
      throw error;
    }
  }

  async signedUrl(key: string, ttlSeconds: number): Promise<string> {
    // Signing is computed locally from the credentials; no request is made to R2.
    return getSignedUrl(this.client as S3Client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn: ttlSeconds });
  }

  async delete(keys: readonly string[]): Promise<void> {
    for (let start = 0; start < keys.length; start += DELETE_BATCH) {
      const batch = keys.slice(start, start + DELETE_BATCH);
      const response = await this.client.send(
        new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true } }),
      );
      if (response.Errors && response.Errors.length > 0) {
        throw new Error(`R2 failed to delete ${response.Errors.length} object(s), first: ${response.Errors[0]?.Key ?? '?'}`);
      }
    }
  }

  async list(prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let token: string | undefined;
    do {
      const response = await this.client.send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ...(token ? { ContinuationToken: token } : {}) }),
      );
      for (const object of response.Contents ?? []) {
        if (object.Key) {
          keys.push(object.Key);
        }
      }
      token = response.IsTruncated ? response.NextContinuationToken : undefined;
    } while (token);
    return keys;
  }
}

function clientConfig(settings: R2Settings): S3ClientConfig {
  return {
    region: 'auto',
    endpoint: `https://${settings.accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: settings.accessKeyId, secretAccessKey: settings.secretAccessKey },
  };
}
