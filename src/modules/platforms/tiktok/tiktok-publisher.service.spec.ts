import { json, makeContext, mockFetch } from '../test-helpers.js';
import { TIKTOK_API, TiktokPublisherService } from './tiktok-publisher.service.js';

const CREDS = JSON.stringify({ clientKey: 'ck', clientSecret: 'SECRET-xyz', refreshToken: 'REFRESH-abc' });
const UPLOAD = 'https://upload.tiktok.example/u/1';
const VIDEO = new Uint8Array([1, 2, 3, 4]);
const publisher = (): TiktokPublisherService => Object.assign(new TiktokPublisherService(), { pollIntervalMs: 0 });

function tiktok(status: () => Response, extra: (url: string, init?: RequestInit) => Response | undefined = () => undefined) {
  return mockFetch((url, init) => {
    const custom = extra(url, init);
    if (custom) return custom;
    if (url === `${TIKTOK_API}/oauth/token/`) return json({ access_token: 'ACCESS-1', refresh_token: 'REFRESH-abc' });
    if (url.startsWith('https://signed.example.test')) return new Response(VIDEO);
    if (url === `${TIKTOK_API}/post/publish/video/init/`) return json({ data: { publish_id: 'pub-1', upload_url: UPLOAD }, error: { code: 'ok' } });
    if (url === UPLOAD) return new Response(null, { status: 201 });
    if (url === `${TIKTOK_API}/post/publish/status/fetch/`) return status();
    return json({ error: { message: 'unexpected' } }, 500);
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('TiktokPublisherService', () => {
  it('uploads the file in one chunk, defaults to private, and waits for PUBLISH_COMPLETE', async () => {
    const calls = tiktok(() => json({ data: { status: 'PUBLISH_COMPLETE', publicaly_available_post_id: ['7000'] }, error: { code: 'ok' } }));
    const context = makeContext(CREDS);

    await expect(publisher().publish(context)).resolves.toEqual({ externalId: '7000' });

    expect(context.remembered).toEqual(['pub-1']);
    const init = JSON.parse(String(calls.find((call) => call.url.endsWith('video/init/'))?.init?.body));
    expect(init.post_info.privacy_level).toBe('SELF_ONLY');
    expect(init.source_info).toEqual({ source: 'FILE_UPLOAD', video_size: 4, chunk_size: 4, total_chunk_count: 1 });
    const put = calls.find((call) => call.url === UPLOAD);
    expect((put?.init?.headers as Record<string, string>)['Content-Range']).toBe('bytes 0-3/4');
    expect(init.post_info.title).not.toContain('goaylal.mn');
  });

  it('uses the privacy level it was configured with once the app is audited', async () => {
    const calls = tiktok(() => json({ data: { status: 'PUBLISH_COMPLETE' }, error: { code: 'ok' } }));
    const instance = publisher();
    instance.privacyLevel = 'PUBLIC_TO_EVERYONE';
    await instance.publish(makeContext(CREDS));
    expect(JSON.parse(String(calls.find((call) => call.url.endsWith('video/init/'))?.init?.body)).post_info.privacy_level).toBe('PUBLIC_TO_EVERYONE');
  });

  it('saves a new refresh token when TikTok rotates it', async () => {
    tiktok(() => json({ data: { status: 'PUBLISH_COMPLETE' }, error: { code: 'ok' } }), (url) =>
      url === `${TIKTOK_API}/oauth/token/` ? json({ access_token: 'A2', refresh_token: 'ROTATED' }) : undefined,
    );
    const context = makeContext(CREDS);
    await publisher().publish(context);
    expect(JSON.parse(context.saved[0] ?? '{}')).toMatchObject({ refreshToken: 'ROTATED', clientKey: 'ck' });
  });

  it('does not start a second post when the earlier one already completed', async () => {
    const calls = tiktok(() => json({ data: { status: 'PUBLISH_COMPLETE', publicaly_available_post_id: ['7'] }, error: { code: 'ok' } }));
    await expect(publisher().publish(makeContext(CREDS, { containerId: 'old' }))).resolves.toEqual({ externalId: '7' });
    expect(calls.some((call) => call.url.endsWith('video/init/'))).toBe(false);
  });

  it('fails with TikTok\'s reason when the post fails', async () => {
    tiktok(() => json({ data: { status: 'FAILED', fail_reason: 'file_format_check_failed' }, error: { code: 'ok' } }));
    await expect(publisher().publish(makeContext(CREDS))).rejects.toThrow('file_format_check_failed');
  });

  it('surfaces the audit error and never leaks secrets', async () => {
    tiktok(() => json({}), (url) =>
      url.endsWith('video/init/') ? json({ error: { code: 'unaudited_client_can_only_post_to_private_accounts', message: 'blocked SECRET-xyz' } }, 403) : undefined,
    );
    const error = await publisher().publish(makeContext(CREDS)).catch((caught: Error) => caught);
    expect((error as Error).message).toContain('unaudited_client');
    expect((error as Error).message).not.toContain('SECRET-xyz');
  });
});
