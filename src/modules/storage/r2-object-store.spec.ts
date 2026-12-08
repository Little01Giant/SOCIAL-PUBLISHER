import { R2ObjectStore } from './r2-object-store.js';

const settings = { accountId: 'acc', accessKeyId: 'id', secretAccessKey: 'secret', bucket: 'bkt' };

/** Stand-in for the S3 client: records commands and answers from a queue. */
function fakeClient(answers: unknown[]) {
  const sent: { name: string; input: Record<string, unknown> }[] = [];
  return {
    sent,
    client: {
      send: async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
        sent.push({ name: command.constructor.name, input: command.input });
        const answer = answers.shift();
        if (answer instanceof Error) throw answer;
        return answer ?? {};
      },
    },
  };
}

describe('R2ObjectStore', () => {
  it('puts with the bucket, content type and a long cache lifetime', async () => {
    const { client, sent } = fakeClient([{}]);
    await new R2ObjectStore(settings, client as never).put('goaylal/2027-01/a.mp4', Buffer.from('x'), 'video/mp4');
    expect(sent[0]).toMatchObject({ name: 'PutObjectCommand', input: { Bucket: 'bkt', Key: 'goaylal/2027-01/a.mp4', ContentType: 'video/mp4' } });
    expect(String(sent[0]?.input.CacheControl)).toContain('immutable');
  });

  it('head returns the size, and null for a missing object but rethrows other errors', async () => {
    const missing = Object.assign(new Error('nf'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } });
    const denied = Object.assign(new Error('denied'), { name: 'Forbidden', $metadata: { httpStatusCode: 403 } });
    const { client } = fakeClient([{ ContentLength: 42 }, missing, denied]);
    const store = new R2ObjectStore(settings, client as never);
    await expect(store.head('k')).resolves.toEqual({ size: 42 });
    await expect(store.head('k')).resolves.toBeNull();
    await expect(store.head('k')).rejects.toThrow('denied');
  });

  it('deletes in batches of 1000 and fails loudly if R2 reports an error', async () => {
    const keys = Array.from({ length: 2500 }, (_, i) => `goaylal/2026-11/f${i}.mp4`);
    const ok = fakeClient([{}, {}, {}]);
    await new R2ObjectStore(settings, ok.client as never).delete(keys);
    expect(ok.sent.map((call) => (call.input.Delete as { Objects: unknown[] }).Objects.length)).toEqual([1000, 1000, 500]);

    const bad = fakeClient([{ Errors: [{ Key: 'goaylal/2026-11/f0.mp4' }] }]);
    await expect(new R2ObjectStore(settings, bad.client as never).delete(keys)).rejects.toThrow('failed to delete 1 object');
  });

  it('lists every page under a prefix', async () => {
    const { client, sent } = fakeClient([
      { Contents: [{ Key: 'a/1' }, { Key: 'a/2' }], IsTruncated: true, NextContinuationToken: 'tok' },
      { Contents: [{ Key: 'a/3' }], IsTruncated: false },
    ]);
    await expect(new R2ObjectStore(settings, client as never).list('a/')).resolves.toEqual(['a/1', 'a/2', 'a/3']);
    expect(sent[1]?.input.ContinuationToken).toBe('tok');
  });
});
