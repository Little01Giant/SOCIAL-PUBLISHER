import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ObjectStore } from './object-store.js';
import { R2ObjectStore } from './r2-object-store.js';

/**
 * Builds the R2 client on first use. The app must still start (and publish from Drive) before R2 is set up,
 * so missing R2 settings fail only the operations that need them.
 */
@Injectable()
export class ObjectStoreProvider {
  private store?: ObjectStore;

  constructor(private readonly config: ConfigService) {}

  get(): ObjectStore {
    if (!this.store) {
      const accountId = this.config.get<string>('R2_ACCOUNT_ID');
      const accessKeyId = this.config.get<string>('R2_ACCESS_KEY_ID');
      const secretAccessKey = this.config.get<string>('R2_SECRET_ACCESS_KEY');
      const bucket = this.config.get<string>('R2_BUCKET');
      if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
        throw new ServiceUnavailableException('R2 тохиргоо хийгдээгүй байна (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET).');
      }
      this.store = new R2ObjectStore({ accountId, accessKeyId, secretAccessKey, bucket });
    }
    return this.store;
  }
}
