import { json, makeContext, mockFetch } from '../test-helpers.js';
import { THREADS_API_BASE, ThreadsPublisherService, parseThreadsCredentials } from './threads-publisher.service.js';

const TOKEN = 'THREADS-secret-token';
const creds = (extra: Record<string, unknown> = {}): string => JSON.stringify({ accessToken: TOKEN, ...extra });
const publisher = (): ThreadsPublisherService => Object.assign(new ThreadsPublisherService(), { pollIntervalMs: 0 });

afterEach(() => vi.unstubAllGlobals());

describe('ThreadsPublisherService', () => {
  it('creates a video container with the URL and a shortened text, waits, then publishes', async () => {
    const calls = mockFetch((url) => {
      if (url === `${THREADS_API_BASE}/acct-1/threads`) return json({ id: 'c-1' });
      if (url.includes('/c-1?')) return json({ status: 'FINISHED' });
      if (url === `${THREADS_API_BASE}/acct-1/threads_publish`) return json({ id: 'post-9' });
      return json({ error: { message: 'unexpected' } }, 500);
    });
    const context = makeContext(creds());

    await expect(publisher().publish(context)).resolves.toEqual({ externalId: 'post-9' });

    expect(context.remembered).toEqual(['c-1']);
    const body = JSON.parse(String(calls.find((call) => call.url.endsWith('/acct-1/threads'))?.init?.body));
    expect(body).toMatchObject({ media_type: 'VIDEO', video_url: 'https://signed.example.test/v.mp4?sig=1' });
    expect([...body.text].length).toBeLessThanOrEqual(500);
  });

  it('does not create a second container when the earlier one is already PUBLISHED', async () => {
    const calls = mockFetch(() => json({ status: 'PUBLISHED' }));
    await expect(publisher().publish(makeContext(creds(), { containerId: 'old' }))).resolves.toEqual({});
    expect(calls).toHaveLength(1);
  });

  it('fails on ERROR and never leaks the token', async () => {
    mockFetch(() => json({ error: { message: `bad ${TOKEN}`, code: 190 } }, 400));
    const error = await publisher().publish(makeContext(creds())).catch((caught: Error) => caught);
    expect((error as Error).message).toContain('[redacted]');
    expect((error as Error).message).not.toContain(TOKEN);
  });

  it('renews a token older than 30 days and saves the new one', async () => {
    const old = new Date(Date.now() - 40 * 86_400_000).toISOString();
    mockFetch((url) => {
      if (url.includes('refresh_access_token')) return json({ access_token: 'NEW-TOKEN' });
      if (url.endsWith('/threads')) return json({ id: 'c-1' });
      if (url.includes('/c-1?')) return json({ status: 'FINISHED' });
      return json({ id: 'post-1' });
    });
    const context = makeContext(creds({ refreshedAt: old }));

    await publisher().publish(context);

    expect(JSON.parse(context.saved[0] ?? '{}')).toMatchObject({ accessToken: 'NEW-TOKEN' });
  });

  it('keeps a fresh token and a hand-pasted token as they are', async () => {
    const calls = mockFetch((url) => (url.endsWith('/threads') ? json({ id: 'c' }) : url.includes('/c?') ? json({ status: 'FINISHED' }) : json({ id: 'p' })));
    const context = makeContext(creds({ refreshedAt: new Date().toISOString() }));
    await publisher().publish(context);
    expect(calls.some((call) => call.url.includes('refresh_access_token'))).toBe(false);
    expect(context.saved).toEqual([]);
    expect(parseThreadsCredentials('plain-token')).toEqual({ accessToken: 'plain-token' });
  });

  it('recover reports PUBLISHED only when Threads confirms it', async () => {
    mockFetch(() => json({ status: 'PUBLISHED' }));
    await expect(publisher().recover(makeContext(creds(), { containerId: 'c' }))).resolves.toEqual({});
    mockFetch(() => json({ status: 'IN_PROGRESS' }));
    await expect(publisher().recover(makeContext(creds(), { containerId: 'c' }))).resolves.toBeNull();
  });
});
