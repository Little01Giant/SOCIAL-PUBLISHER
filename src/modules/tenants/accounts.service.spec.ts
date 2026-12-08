import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { Types } from 'mongoose';
import { SecretBoxService } from '../../common/crypto/secret-box.service.js';
import { AccountsService } from './accounts.service.js';
import { Platform } from './schemas/account.schema.js';

/** Stand-in for the Mongoose model: remembers what would have been saved. */
function fakeModel() {
  const saved: Record<string, unknown>[] = [];
  return {
    saved,
    create: async (doc: Record<string, unknown>) => {
      saved.push(doc);
      return { ...doc, set: () => undefined };
    },
    findById: () => ({
      select: () => ({ lean: async () => saved[0] }),
    }),
  };
}

describe('AccountsService', () => {
  const secrets = new SecretBoxService(new ConfigService({ MASTER_KEY: randomBytes(32).toString('base64') }));

  it('stores credentials encrypted and decrypts them on demand', async () => {
    const model = fakeModel();
    const service = new AccountsService(model as never, secrets);
    await service.create({
      tenantId: new Types.ObjectId(),
      platform: Platform.INSTAGRAM,
      externalId: '1789',
      displayName: 'GoAylal',
      credentials: 'EAAB-secret-token',
    });

    const stored = model.saved[0]!;
    expect(JSON.stringify(stored)).not.toContain('EAAB-secret-token');
    expect(stored.credentials).toBeUndefined();
    expect(String(stored.encryptedCredentials).startsWith('v1.')).toBe(true);
    await expect(service.getCredentials(new Types.ObjectId())).resolves.toBe('EAAB-secret-token');
  });
});
