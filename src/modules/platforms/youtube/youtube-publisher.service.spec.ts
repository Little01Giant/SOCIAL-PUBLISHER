import { json, makeContext, mockFetch } from '../test-helpers.js';
import { GOOGLE_TOKEN_URL, YOUTUBE_UPLOAD_URL, YoutubePublisherService, scheduleDaysFromEnv } from './youtube-publisher.service.js';

const CREDS = JSON.stringify({ clientId: 'cid', clientSecret: 'SECRET-xyz', refreshToken: 'REFRESH-abc' });
const SESSION = 'https://upload.example.test/session-1';
const VIDEO = new Uint8Array([1, 2, 3, 4, 5]);
const inDays = (days: number): Date => new Date(Date.now() + days * 86_400_000);

function youtube(extra: (url: string, init?: RequestInit) => Response | undefined = () => undefined) {
  return mockFetch((url, init) => {
    const custom = extra(url, init);
    if (custom) return custom;
    if (url === GOOGLE_TOKEN_URL) return json({ access_token: 'ACCESS-1' });
    if (url.startsWith('https://signed.example.test')) return new Response(VIDEO);
    if (url.startsWith(YOUTUBE_UPLOAD_URL)) return json({}, 200, { location: SESSION });
    if (url === SESSION && init?.method === 'PUT') return json({ id: 'yt-1' });
    return json({ error: { message: 'unexpected' } }, 500);
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('YoutubePublisherService', () => {
  it('uploads a post that is due now as public, with the Shorts title', async () => {
    const calls = youtube();
    const context = makeContext(CREDS);

    await expect(new YoutubePublisherService().publish(context)).resolves.toEqual({ externalId: 'yt-1' });

    expect(context.remembered).toEqual([SESSION]);
    const start = calls.find((call) => call.url.startsWith(YOUTUBE_UPLOAD_URL));
    const body = JSON.parse(String(start?.init?.body));
    expect(body.status).toEqual({ privacyStatus: 'public', selfDeclaredMadeForKids: false });
    expect(body.snippet.title.endsWith('#Shorts')).toBe(true);
    expect((start?.init?.headers as Record<string, string>)['X-Upload-Content-Length']).toBe(String(VIDEO.length));
  });

  it('lets YouTube schedule a post that is days away: private with publishAt, outcome marked scheduled', async () => {
    const calls = youtube();
    const when = inDays(10);

    await expect(new YoutubePublisherService().publish(makeContext(CREDS, { scheduledAt: when }))).resolves.toEqual({ externalId: 'yt-1', scheduled: true });

    const body = JSON.parse(String(calls.find((call) => call.url.startsWith(YOUTUBE_UPLOAD_URL))?.init?.body));
    expect(body.status).toMatchObject({ privacyStatus: 'private', publishAt: when.toISOString() });
  });

  it('asks the earlier upload session first and does not upload a second copy when it finished', async () => {
    const calls = youtube((url, init) => (url === SESSION && (init?.headers as Record<string, string>)?.['Content-Range'] === 'bytes */*' ? json({ id: 'already' }) : undefined));

    await expect(new YoutubePublisherService().publish(makeContext(CREDS, { containerId: SESSION }))).resolves.toEqual({ externalId: 'already' });

    expect(calls.some((call) => call.url.startsWith(YOUTUBE_UPLOAD_URL))).toBe(false);
  });

  it('never leaks the client secret or refresh token in an error', async () => {
    mockFetch(() => json({ error: 'invalid_grant', error_description: 'bad SECRET-xyz REFRESH-abc' }, 400));
    const error = await new YoutubePublisherService().publish(makeContext(CREDS)).catch((caught: Error) => caught);
    expect((error as Error).message).toContain('invalid_grant');
    expect((error as Error).message).not.toMatch(/SECRET-xyz|REFRESH-abc/);
  });

  it('confirmPublished is true only when the video is public', async () => {
    youtube((url) => (url.startsWith('https://www.googleapis.com/youtube/v3/videos') ? json({ items: [{ status: { privacyStatus: 'public' } }] }) : undefined));
    await expect(new YoutubePublisherService().confirmPublished(CREDS, 'yt-1')).resolves.toBe(true);
    youtube((url) => (url.startsWith('https://www.googleapis.com/youtube/v3/videos') ? json({ items: [{ status: { privacyStatus: 'private' } }] }) : undefined));
    await expect(new YoutubePublisherService().confirmPublished(CREDS, 'yt-1')).resolves.toBe(false);
  });

  it('takes the schedule horizon from the environment, with a safe default', () => {
    expect(scheduleDaysFromEnv('10')).toBe(10);
    expect([scheduleDaysFromEnv(undefined), scheduleDaysFromEnv('x'), scheduleDaysFromEnv('0')]).toEqual([25, 25, 25]);
    expect(new YoutubePublisherService().leadTimeMs).toBe(25 * 86_400_000);
  });
});
