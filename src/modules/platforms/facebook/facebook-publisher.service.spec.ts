import type { PublishContext } from '../platform-publisher.js';
import { FacebookPublisherService, GRAPH_VIDEO_BASE } from './facebook-publisher.service.js';

const TOKEN = 'EAAB-page-secret';
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });

function makeContext(overrides: Partial<PublishContext> = {}): PublishContext & { remembered: string[] } {
  const remembered: string[] = [];
  return {
    credentials: JSON.stringify({ accessToken: TOKEN }),
    accountExternalId: 'page-1',
    videoUrl: 'https://signed.example.test/v.mp4?sig=1',
    caption: 'hello',
    fileName: 'v.mp4',
    containerId: undefined,
    retryCount: 0,
    previousError: undefined,
    rememberContainer: async (id) => void remembered.push(id),
    renewLock: async () => undefined,
    ...overrides,
    remembered,
  };
}

function mockMeta(handler: (url: string, init?: RequestInit) => Response): { url: string; init?: RequestInit }[] {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), ...(init ? { init } : {}) });
    return handler(String(url), init);
  });
  return calls;
}

const publisher = (): FacebookPublisherService => {
  const instance = new FacebookPublisherService();
  instance.pollIntervalMs = 0;
  return instance;
};

afterEach(() => vi.unstubAllGlobals());

describe('FacebookPublisherService', () => {
  it('asks Facebook to download the video from the URL, remembers its id, waits until ready', async () => {
    const calls = mockMeta((url) => {
      if (url === `${GRAPH_VIDEO_BASE}/page-1/videos`) return json({ id: 'vid-1' });
      if (url.includes('/vid-1?')) return json({ status: { video_status: 'ready' } });
      return json({ error: { message: 'unexpected' } }, 500);
    });
    const context = makeContext();

    await expect(publisher().publish(context)).resolves.toEqual({ externalId: 'vid-1' });

    expect(context.remembered).toEqual(['vid-1']);
    const upload = calls.find((call) => call.url.endsWith('/page-1/videos'));
    expect(JSON.parse(String(upload?.init?.body))).toMatchObject({ file_url: 'https://signed.example.test/v.mp4?sig=1', description: 'hello', published: true });
  });

  it('keeps polling while Facebook is still processing', async () => {
    let checks = 0;
    mockMeta((url) => {
      if (url.endsWith('/videos')) return json({ id: 'vid-1' });
      checks += 1;
      return json({ status: { video_status: checks < 3 ? 'processing' : 'ready' } });
    });

    await expect(publisher().publish(makeContext())).resolves.toEqual({ externalId: 'vid-1' });
    expect(checks).toBe(3);
  });

  it('does not upload again when the earlier attempt already went live', async () => {
    const calls = mockMeta(() => json({ status: { video_status: 'ready' } }));

    await expect(publisher().publish(makeContext({ containerId: 'old' }))).resolves.toEqual({ externalId: 'old' });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toContain('/old?');
  });

  it('uploads a fresh copy when the earlier video errored', async () => {
    mockMeta((url) => {
      if (url.includes('/old?')) return json({ status: { video_status: 'error' } });
      if (url.endsWith('/videos')) return json({ id: 'fresh' });
      return json({ status: { video_status: 'ready' } });
    });
    const context = makeContext({ containerId: 'old' });

    await publisher().publish(context);

    expect(context.remembered).toEqual(['fresh']);
  });

  it('fails when Facebook reports an error while processing', async () => {
    mockMeta((url) => (url.endsWith('/videos') ? json({ id: 'v' }) : json({ status: { video_status: 'error' } })));
    await expect(publisher().publish(makeContext())).rejects.toThrow('error');
  });

  it('never leaks the token in an error message', async () => {
    mockMeta(() => json({ error: { message: `bad token ${TOKEN}`, code: 190 } }, 400));

    const error = await publisher()
      .publish(makeContext())
      .catch((caught: Error) => caught);

    expect((error as Error).message).toContain('[token]');
    expect((error as Error).message).not.toContain(TOKEN);
  });

  it('recover reports the post only when Facebook says it is ready', async () => {
    mockMeta(() => json({ status: { video_status: 'ready' } }));
    await expect(publisher().recover(makeContext({ containerId: 'c' }))).resolves.toEqual({ externalId: 'c' });
    mockMeta(() => json({ status: { video_status: 'processing' } }));
    await expect(publisher().recover(makeContext({ containerId: 'c' }))).resolves.toBeNull();
    await expect(publisher().recover(makeContext())).resolves.toBeNull();
  });
});
