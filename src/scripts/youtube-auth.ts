/**
 * One-off helper: signs in to the channel in a browser and prints the JSON to use as ACCOUNT_TOKEN.
 *
 *   npm run youtube:auth -- <client_secret.json> [--tenant=goaylal]
 *
 * With --demo it only shows the consent flow and the channel name (nothing is printed or stored), for screen recordings.
 * With --tenant the channel is added to the tenant straight away (credentials stored encrypted, nothing printed).
 *
 * The client file is the "Desktop app" OAuth client downloaded from Google Cloud. Nothing is stored;
 * the printed JSON goes into `ACCOUNT_TOKEN` for `npm run account:add -- --platform=youtube ...`.
 */
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { SecretBoxService } from '../common/crypto/secret-box.service.js';
import { AccountsService } from '../modules/tenants/accounts.service.js';
import { Platform } from '../modules/tenants/schemas/account.schema.js';
import { config, connect, parseArgs, run } from './common.js';

const SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'];

interface ClientFile {
  readonly installed?: { client_id: string; client_secret: string };
}

const { flags, positional } = parseArgs(process.argv.slice(2));
const file = positional[0];
if (!file) {
  console.error('Usage: npm run youtube:auth -- <client_secret.json>');
  process.exit(1);
}
const client = (JSON.parse(await readFile(file, 'utf8')) as ClientFile).installed;
if (!client) {
  throw new Error('Expected a "Desktop app" OAuth client file (with an "installed" section)');
}

const state = randomBytes(16).toString('hex');
const code = await new Promise<{ code: string; redirect: string }>((resolve, reject) => {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.searchParams.get('state') !== state || !url.searchParams.get('code')) {
      response.writeHead(400).end('Unexpected request');
      return;
    }
    response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Done. You can close this tab and go back to the terminal.');
    const { port } = server.address() as { port: number };
    server.close();
    resolve({ code: url.searchParams.get('code') ?? '', redirect: `http://127.0.0.1:${port}` });
  });
  server.on('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address() as { port: number };
    const link = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    link.search = new URLSearchParams({
      client_id: client.client_id,
      redirect_uri: `http://127.0.0.1:${port}`,
      response_type: 'code',
      scope: SCOPES.join(' '),
      access_type: 'offline',
      prompt: 'consent',
      state,
    }).toString();
    console.log('\nOpen this link, sign in with the Google account that owns the YouTube channel and allow access:\n');
    console.log(link.toString());
    console.log('\nWaiting...');
  });
});

const response = await fetch('https://oauth2.googleapis.com/token', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({
    code: code.code,
    client_id: client.client_id,
    client_secret: client.client_secret,
    redirect_uri: code.redirect,
    grant_type: 'authorization_code',
  }),
});
const body = (await response.json()) as { refresh_token?: string; access_token?: string; error?: string; error_description?: string };
if (!response.ok || !body.refresh_token) {
  throw new Error(`Google did not return a refresh token: ${body.error ?? response.status} ${body.error_description ?? ''}`);
}

const channels = await fetch('https://www.googleapis.com/youtube/v3/channels?part=id,snippet&mine=true', { headers: { Authorization: `Bearer ${body.access_token}` } });
const channel = ((await channels.json().catch(() => ({}))) as { items?: { id: string; snippet?: { title?: string } }[] }).items?.[0];
console.log(`\nChannel: ${channel ? `${channel.snippet?.title ?? '?'} (id ${channel.id})` : 'not readable (check that the YouTube Data API is enabled)'}`);
const credentials = JSON.stringify({ clientId: client.client_id, clientSecret: client.client_secret, refreshToken: body.refresh_token });
const tenantSlug = flags.get('tenant');
if (flags.get('demo') === true) {
  console.log('\nAuthorization succeeded. A refresh token was received (not shown, not stored) in demo mode.');
} else if (typeof tenantSlug === 'string') {
  if (!channel) {
    throw new Error('No channel was returned, so nothing was added. Enable the YouTube Data API and try again.');
  }
  await run(async () => {
    const { tenants, accounts } = await connect();
    const tenant = await tenants.findOne({ slug: tenantSlug });
    if (!tenant) {
      throw new Error(`Tenant "${tenantSlug}" not found`);
    }
    const service = new AccountsService(accounts, new SecretBoxService(config()));
    const existing = await accounts.findOne({ tenantId: tenant._id, platform: Platform.YOUTUBE, externalId: channel.id });
    if (existing) {
      await service.updateCredentials(existing._id, credentials);
      console.log(`\
Updated the credentials of the existing YouTube account ${String(existing._id)} (stored encrypted).`);
      return;
    }
    const account = await service.create({
      tenantId: tenant._id,
      platform: Platform.YOUTUBE,
      externalId: channel.id,
      displayName: channel.snippet?.title ?? 'YouTube',
      credentials,
    });
    console.log(`\nAdded YouTube account ${String(account._id)} to ${tenantSlug} (credentials stored encrypted).`);
  });
} else {
  console.log('\nACCOUNT_TOKEN JSON:\n');
  console.log(credentials);
}
