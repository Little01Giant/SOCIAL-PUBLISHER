import { isMonth, monthOf, monthStart, nextMonth } from './month.js';

describe('month helpers (Ulaanbaatar time)', () => {
  it('puts a late-evening UTC moment into the next UB day and month', () => {
    // 2026-12-31 17:00 UTC is 2027-01-01 01:00 in Ulaanbaatar.
    expect(monthOf(new Date('2026-12-31T17:00:00Z'))).toBe('2027-01');
    expect(monthOf(new Date('2026-12-31T15:59:00Z'))).toBe('2026-12');
  });

  it('starts a month at 00:00 UB time', () => {
    expect(monthStart('2026-12').toISOString()).toBe('2026-11-30T16:00:00.000Z');
  });

  it('steps to the next month across year ends and short months', () => {
    expect(nextMonth('2026-12')).toBe('2027-01');
    expect(nextMonth('2027-01')).toBe('2027-02');
    expect(nextMonth('2027-02')).toBe('2027-03');
    expect(nextMonth('2026-05')).toBe('2026-06');
  });

  it('validates the format', () => {
    expect(isMonth('2026-12')).toBe(true);
    for (const bad of ['2026-13', '2026-00', '2026-1', 'abc', '2026-12-01']) {
      expect(isMonth(bad)).toBe(false);
    }
    expect(() => monthStart('nope')).toThrow('Bad month');
  });
});
