import { parseScheduledAt } from './schedule-date.js';

describe('parseScheduledAt', () => {
  it('reads a time without an offset as Ulaanbaatar time (UTC+8)', () => {
    expect(parseScheduledAt('2026-12-06T19:00')?.toISOString()).toBe('2026-12-06T11:00:00.000Z');
  });

  it('respects an explicit offset or Z', () => {
    expect(parseScheduledAt('2026-12-06T19:00:00Z')?.toISOString()).toBe('2026-12-06T19:00:00.000Z');
    expect(parseScheduledAt('2026-12-06T19:00+0300')?.toISOString()).toBe('2026-12-06T16:00:00.000Z');
  });

  it('rejects impossible dates and times', () => {
    expect(parseScheduledAt('2026-02-30T10:00')).toBeNull();
    expect(parseScheduledAt('2026-12-06T24:00')).toBeNull();
    expect(parseScheduledAt('nonsense')).toBeNull();
  });
});
