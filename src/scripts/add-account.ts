/**
 * Creates (or finds) a tenant and adds one social account to it. The token is read from the ACCOUNT_TOKEN
 * environment variable and stored encrypted; it is never taken from an argument and never printed.
 *
 *   ACCOUNT_TOKEN=... npm run account:add -- --tenant=goaylal --tenant-name=GoAylal --platform=instagram \
 *       --external-id=<IG business id> --display-name="GoAylal IG" [--drive-folder-id=<id>]
 */
import { SecretBoxService } from '../common/crypto/secret-box.service.js';
import { AccountsService } from '../modules/tenants/accounts.service.js';
import { Platform } from '../modules/tenants/schemas/account.schema.js';
import { config, connect, log, parseArgs, run } from './common.js';

function required(flags: Map<string, string | true>, name: string): string {
  const value = flags.get(name);
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`Missing --${name}=...`);
  }
  return value;
}

/** A token is wrapped as {accessToken}; a JSON object (YouTube/TikTok/Threads with extras) is stored as given. */
export function credentialsFrom(token: string): string {
  const trimmed = token.trim();
  if (trimmed.startsWith('{')) {
    JSON.parse(trimmed);
    return trimmed;
  }
  return JSON.stringify({ accessToken: trimmed });
}

await run(async () => {
  const { flags } = parseArgs(process.argv.slice(2));
  const slug = required(flags, 'tenant');
  const platform = required(flags, 'platform') as Platform;
  if (!Object.values(Platform).includes(platform)) {
    throw new Error(`Unknown platform "${platform}". Use: ${Object.values(Platform).join(', ')}`);
  }
  const token = process.env.ACCOUNT_TOKEN;
  if (!token) {
    throw new Error('Set ACCOUNT_TOKEN in the environment (not as an argument).');
  }

  const { tenants, accounts } = await connect();
  const driveFolderId = flags.get('drive-folder-id');
  const tenant = await tenants.findOneAndUpdate(
    { slug },
    {
      $setOnInsert: { slug, name: typeof flags.get('tenant-name') === 'string' ? flags.get('tenant-name') : slug },
      ...(typeof driveFolderId === 'string' ? { $set: { driveFolderId } } : {}),
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  );

  const service = new AccountsService(accounts, new SecretBoxService(config()));
  const account = await service.create({
    tenantId: tenant._id,
    platform,
    externalId: required(flags, 'external-id'),
    displayName: required(flags, 'display-name'),
    credentials: credentialsFrom(token),
  });
  log(`tenant ${tenant.slug} id=${String(tenant._id)}`);
  log(`account ${platform} id=${String(account._id)} (token stored encrypted)`);
});
