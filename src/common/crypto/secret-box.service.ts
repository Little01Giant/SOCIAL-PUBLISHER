import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const VERSION = 'v1';
const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Parses MASTER_KEY (base64, exactly 32 bytes). The key is never logged or put in an error message. */
export function parseMasterKey(raw: string | undefined): Buffer {
  const key = Buffer.from((raw ?? '').trim(), 'base64');
  if (key.length !== KEY_BYTES) {
    throw new Error(`MASTER_KEY must be ${KEY_BYTES} bytes encoded as base64`);
  }
  return key;
}

/**
 * Encrypts small secrets (page tokens, API keys) for storage in the database, using AES-256-GCM.
 * Stored form: `v1.<iv>.<tag>.<ciphertext>` (base64url). Decrypt only at the moment of publishing.
 */
@Injectable()
export class SecretBoxService {
  private readonly key: Buffer;

  constructor(configService: ConfigService) {
    this.key = parseMasterKey(configService.get<string>('MASTER_KEY'));
  }

  encrypt(plaintext: string): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.key, iv, { authTagLength: TAG_BYTES });
    const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [VERSION, iv.toString('base64url'), tag.toString('base64url'), body.toString('base64url')].join('.');
  }

  decrypt(stored: string): string {
    const [version, iv, tag, body, extra] = stored.split('.');
    // An empty plaintext legitimately gives an empty `body`, so only a missing part is malformed.
    if (version !== VERSION || !iv || !tag || body === undefined || extra !== undefined) {
      throw new Error('Unsupported secret format');
    }
    try {
      const decipher = createDecipheriv(ALGORITHM, this.key, Buffer.from(iv, 'base64url'), { authTagLength: TAG_BYTES });
      decipher.setAuthTag(Buffer.from(tag, 'base64url'));
      return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
    } catch {
      // Wrong key or tampered data; never echo the input.
      throw new Error('Secret could not be decrypted');
    }
  }
}
