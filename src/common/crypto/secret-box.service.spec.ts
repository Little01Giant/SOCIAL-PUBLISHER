import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { SecretBoxService, parseMasterKey } from './secret-box.service.js';

const makeKey = (): string => randomBytes(32).toString('base64');
const makeBox = (key = makeKey()): SecretBoxService =>
  new SecretBoxService(new ConfigService({ MASTER_KEY: key }));

describe('SecretBoxService', () => {
  it('round-trips a secret, including Cyrillic', () => {
    const box = makeBox();
    for (const value of ['EAAB-token-123', 'Монгол нууц үг ✓', '']) {
      expect(box.decrypt(box.encrypt(value))).toBe(value);
    }
  });

  it('never repeats the ciphertext for the same plaintext and hides it', () => {
    const box = makeBox();
    const a = box.encrypt('same-secret');
    const b = box.encrypt('same-secret');
    expect(a).not.toBe(b);
    expect(a).not.toContain('same-secret');
    expect(a.startsWith('v1.')).toBe(true);
  });

  it('rejects the wrong key and tampered data without leaking input', () => {
    const stored = makeBox().encrypt('top-secret');
    expect(() => makeBox().decrypt(stored)).toThrow('could not be decrypted');
    const parts = stored.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => makeBox(makeKey()).decrypt(parts.join('.'))).toThrow();
  });

  it('rejects unknown formats', () => {
    const box = makeBox();
    expect(() => box.decrypt('plain')).toThrow('Unsupported secret format');
    expect(() => box.decrypt('v2.a.b.c')).toThrow('Unsupported secret format');
  });

  it('requires a 32-byte base64 MASTER_KEY', () => {
    expect(() => parseMasterKey(undefined)).toThrow('MASTER_KEY');
    expect(() => parseMasterKey(Buffer.alloc(16).toString('base64'))).toThrow('MASTER_KEY');
    expect(parseMasterKey(makeKey())).toHaveLength(32);
  });
});
