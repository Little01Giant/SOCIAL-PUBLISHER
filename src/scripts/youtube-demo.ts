/**
 * Demo for the Google verification video: uploads one PRIVATE video to the connected channel and reads its status back.
 * Prints no secrets. Delete the uploaded video in YouTube Studio afterwards.
 *
 *   npm run youtube:demo -- <video.mp4> [--tenant=goaylal]
 */
import { readFile } from 'node:fs/promises';
import { SecretBoxService } from '../common/crypto/secret-box.service.js';
import { AccountsService } from '../modules/tenants/accounts.service.js';
import { Platform } from '../modules/tenants/schemas/account.schema.js';
import { config, connect, log, parseArgs, run } from './common.js';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

await run(async () => {
  const { flags, positional } = parseArgs(process.argv.slice(2));
  const file = positional[0];
  if (!file) {
    throw new Error('Usage: npm run youtube:demo -- <video.mp4> [--tenant=goaylal]');
  }
  const slug = typeof flags.get('tenant') === 'string' ? String(flags.get('tenant')) : 'goaylal';
  const { tenants, accounts } = await connect();
  const tenant = await tenants.findOne({ slug });
  const account = tenant ? await accounts.findOne({ tenantId: tenant._id, platform: Platform.YOUTUBE }).lean() : null;
  if (!account) {
    throw new Error(`No YouTube account for tenant "${slug}"`);
  }
  const credentials = JSON.parse(await new AccountsService(accounts, new SecretBoxService(config())).getCredentials(account._id)) as {
    clientId: string;
    clientSecret: string;
    refreshToken: string;
  };

  log(`Channel: ${account.displayName} (${account.externalId})`);
  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: credentials.clientId, client_secret: credentials.clientSecret, refresh_token: credentials.refreshToken, grant_type: 'refresh_token' }),
  });
  const token = ((await tokenResponse.json()) as { access_token?: string }).access_token;
  if (!token) {
    throw new Error('Could not get an access token');
  }
  log('Authorized with the stored OAuth token.');

  const video = new Uint8Array(await readFile(file));
  const init = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Length': String(video.length),
      'X-Upload-Content-Type': 'video/mp4',
    },
    body: JSON.stringify({
      snippet: { title: 'GoAylal Publisher demo (private)', description: 'Verification demo upload. Private.', categoryId: '19' },
      status: { privacyStatus: 'private', selfDeclaredMadeForKids: false },
    }),
  });
  const session = init.headers.get('location');
  if (!session) {
    throw new Error(`Upload could not start (${init.status})`);
  }
  log(`Uploading ${(video.length / 1e6).toFixed(1)} MB (videos.insert)...`);
  const upload = await fetch(session, { method: 'PUT', headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(video.length) }, body: video });
  const uploaded = (await upload.json()) as { id?: string };
  if (!uploaded.id) {
    throw new Error(`Upload failed (${upload.status})`);
  }
  log(`Uploaded. Video id: ${uploaded.id}`);
  log(`Studio: https://studio.youtube.com/video/${uploaded.id}/edit`);

  await sleep(2000);
  const status = (await (await fetch(`https://www.googleapis.com/youtube/v3/videos?part=status&id=${uploaded.id}`, { headers: { Authorization: `Bearer ${token}` } })).json()) as {
    items?: { status?: { privacyStatus?: string; uploadStatus?: string } }[];
  };
  const current = status.items?.[0]?.status;
  log(`Status read back (videos.list): privacy=${current?.privacyStatus}, upload=${current?.uploadStatus}`);
});
