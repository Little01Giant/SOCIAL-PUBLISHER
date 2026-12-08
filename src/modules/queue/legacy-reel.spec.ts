import { Types } from 'mongoose';
import { mapLegacyReel, type LegacyReel } from './legacy-reel.js';

const target = { tenantId: new Types.ObjectId(), accountId: new Types.ObjectId() };
const base: LegacyReel = {
  driveFileId: 'drive-1',
  fileName: 'bali.mp4',
  caption: 'c',
  scheduledAt: new Date('2026-12-10T04:00:00Z'),
  status: 'pending',
};

describe('mapLegacyReel', () => {
  it('keeps published rows published with their media id, so they are never posted again', () => {
    const post = mapLegacyReel(
      { ...base, status: 'published', igMediaId: 'm1', igContainerId: 'c1', publishedAt: new Date('2026-12-06T11:00:00Z') },
      target,
    );
    expect(post).toMatchObject({ status: 'published', externalId: 'm1', containerId: 'c1', sourceFileId: 'drive-1', sourceType: 'drive' });
    expect(post.publishedAt).toEqual(new Date('2026-12-06T11:00:00Z'));
  });

  it('sends a mid-flight row back to pending but keeps its container for the Meta check', () => {
    expect(mapLegacyReel({ ...base, status: 'processing', igContainerId: 'c9' }, target)).toMatchObject({
      status: 'pending',
      containerId: 'c9',
    });
  });

  it('keeps failures and retry counts, omits empty optional fields', () => {
    const post = mapLegacyReel({ ...base, status: 'failed', retryCount: 3, errorMessage: 'e' }, target);
    expect(post).toMatchObject({ status: 'failed', retryCount: 3, errorMessage: 'e' });
    expect(post).not.toHaveProperty('containerId');
    expect(post).not.toHaveProperty('externalId');
  });

  it('refuses an unknown status instead of guessing', () => {
    expect(() => mapLegacyReel({ ...base, status: 'weird' }, target)).toThrow('Unknown status');
  });

  it('points every row at the chosen tenant and account', () => {
    expect(mapLegacyReel(base, target)).toMatchObject({ ...target, platform: 'instagram' });
  });
});
