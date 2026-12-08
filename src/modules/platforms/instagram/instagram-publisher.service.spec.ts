import type { PublishContext } from '../platform-publisher.js';
import { InstagramPublisherService, parseMetaCredentials } from './instagram-publisher.service.js';

const TOKEN = 'EAAB-super-secret';
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });

function makeContext(overrides: Partial<PublishContext> = {}): PublishContext & { remembered: string[]; renewed: number } {
  const state = { remembered: [] as string[], renewed: 0 };
  return {
    credentials: JSON.stringify({ accessToken: TOKEN }),
    accountExternalId: 'ig-1',
    videoUrl: 'https://example.test/v.mp4',
    scheduledAt: new Date(),
    caption: 'hello',
    fileName: 'v.mp4',
    containerId: undefined,
    retryCount: 0,
    previousError: undefined,
    rememberContainer: async (id) => void state.remembered.push(id),
    saveCredentials: async () => undefined,
    renewLock: async () => void (state.renewed += 1),
    ...overrides,
    get remembered() {
      return state.remembered;
    },
    get renewed() {
      return state.renewed;
    },
  };
}

/** Routes fetch by URL so a test can describe Meta's answers. */
function mockMeta(handler: (url: string, init?: RequestInit) => Response): string[] {
  const urls: string[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    urls.push(String(url));
    return handler(String(url), init);
  });
  return urls;
}

const publisher = (): InstagramPublisherService => {
  const instance = new InstagramPublisherService();
  instance.pollIntervalMs = 0;
  return instance;
};

afterEach(() => vi.unstubAllGlobals());

describe('InstagramPublisherService', () => {
  it('creates a container, remembers it, waits, then publishes', async () => {
    const urls = mockMeta((url) => {
      if (url.endsWith('ig-1/media')) return json({ id: 'container-1' });
      if (url.includes('container-1?')) return json({ status_code: 'FINISHED' });
      if (url.endsWith('ig-1/media_publish')) return json({ id: 'media-9' });
      return json({ error: { message: 'unexpected' } }, 500);
    });
    const context = makeContext();

    await expect(publisher().publish(context)).resolves.toEqual({ externalId: 'media-9' });

    expect(context.remembered).toEqual(['container-1']);
    expect(context.renewed).toBe(1);
    expect(urls.filter((url) => url.endsWith('/media'))).toHaveLength(1);
  });

  it('does not create a second container when Meta says the earlier one is already PUBLISHED', async () => {
    const urls = mockMeta(() => json({ status_code: 'PUBLISHED' }));

    await expect(publisher().publish(makeContext({ containerId: 'old' }))).resolves.toEqual({});

    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('/old?');
  });

  it('builds a fresh container when the earlier one is EXPIRED', async () => {
    mockMeta((url) => {
      if (url.includes('old?')) return json({ status_code: 'EXPIRED' });
      if (url.endsWith('ig-1/media')) return json({ id: 'fresh' });
      if (url.includes('fresh?')) return json({ status_code: 'FINISHED' });
      return json({ id: 'media-2' });
    });
    const context = makeContext({ containerId: 'old' });

    await publisher().publish(context);

    expect(context.remembered).toEqual(['fresh']);
  });

  it('never leaks the token in an error message', async () => {
    mockMeta(() => json({ error: { message: `bad token ${TOKEN}`, code: 190 } }, 400));

    const error = await publisher()
      .publish(makeContext())
      .catch((caught: Error) => caught);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('[token]');
    expect((error as Error).message).not.toContain(TOKEN);
  });

  it('gives up on a job that was interrupted too many times', async () => {
    mockMeta(() => json({}));
    await expect(publisher().publish(makeContext({ retryCount: 3, previousError: 'last' }))).rejects.toThrow('last');
  });

  it('recover reports PUBLISHED only when Meta confirms it', async () => {
    mockMeta(() => json({ status_code: 'PUBLISHED' }));
    await expect(publisher().recover(makeContext({ containerId: 'c' }))).resolves.toEqual({});
    mockMeta(() => json({ status_code: 'IN_PROGRESS' }));
    await expect(publisher().recover(makeContext({ containerId: 'c' }))).resolves.toBeNull();
    await expect(publisher().recover(makeContext())).resolves.toBeNull();
  });
});

describe('parseMetaCredentials', () => {
  it('reads JSON, accepts a bare token, rejects nothing useful', () => {
    expect(parseMetaCredentials('{"accessToken":"abc"}')).toBe('abc');
    expect(parseMetaCredentials('abc')).toBe('abc');
    expect(() => parseMetaCredentials('{}')).toThrow('accessToken');
    expect(() => parseMetaCredentials('')).toThrow('accessToken');
  });
});
