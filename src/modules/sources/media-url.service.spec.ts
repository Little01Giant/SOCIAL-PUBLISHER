import { ConfigService } from '@nestjs/config';
import { SourceType } from '../queue/schemas/post.schema.js';
import { ObjectStoreProvider } from '../storage/object-store.provider.js';
import { MediaUrlService, SIGNED_URL_TTL_SECONDS } from './media-url.service.js';

const R2 = {
  R2_ACCOUNT_ID: 'acct123',
  R2_ACCESS_KEY_ID: 'AKIAFAKEFAKEFAKE',
  R2_SECRET_ACCESS_KEY: 'fake-secret-fake-secret-fake-secret',
  R2_BUCKET: 'social-publisher-media',
};
const source = { sourceType: SourceType.R2, sourceFileId: 'f1', mediaKey: 'goaylal/2027-01/lab12.mp4' };

function service(env: Record<string, string>): MediaUrlService {
  const config = new ConfigService(env);
  return new MediaUrlService(config, new ObjectStoreProvider(config));
}

describe('MediaUrlService', () => {
  it('uses the public domain when one is configured', async () => {
    const url = await service({ ...R2, R2_PUBLIC_BASE_URL: 'https://media.example.test/' }).urlFor(source);
    expect(url).toBe('https://media.example.test/goaylal/2027-01/lab12.mp4');
  });

  it('without a public domain, signs a link that expires, and signing makes no network call', async () => {
    const url = new URL(await service(R2).urlFor(source));
    expect(url.host).toBe('social-publisher-media.acct123.r2.cloudflarestorage.com');
    expect(url.pathname).toBe('/goaylal/2027-01/lab12.mp4');
    expect(url.searchParams.get('X-Amz-Expires')).toBe(String(SIGNED_URL_TTL_SECONDS));
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(url.toString()).not.toContain(R2.R2_SECRET_ACCESS_KEY);
  });

  it('refuses a video that is not on R2 yet', async () => {
    await expect(service(R2).urlFor({ sourceType: SourceType.LOCAL, sourceFileId: 'f1' })).rejects.toThrow('not uploaded');
  });
});
