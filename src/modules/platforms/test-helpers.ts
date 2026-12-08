import type { PublishContext } from './platform-publisher.js';

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers });

export interface TestContext extends PublishContext {
  readonly remembered: string[];
  readonly saved: string[];
}

export function makeContext(credentials: string, overrides: Partial<PublishContext> = {}): TestContext {
  const remembered: string[] = [];
  const saved: string[] = [];
  return {
    credentials,
    accountExternalId: 'acct-1',
    videoUrl: 'https://signed.example.test/v.mp4?sig=1',
    scheduledAt: new Date(Date.now() - 1000),
    caption: 'https://www.goaylal.mn/\n\nHello world',
    fileName: 'v.mp4',
    containerId: undefined,
    retryCount: 0,
    previousError: undefined,
    rememberContainer: async (id) => void remembered.push(id),
    renewLock: async () => undefined,
    saveCredentials: async (value) => void saved.push(value),
    ...overrides,
    remembered,
    saved,
  };
}

export interface Call {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

/** Replaces fetch for one test; the handler describes the platform's answers. */
export function mockFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return handler(String(url), init);
  });
  return calls;
}
