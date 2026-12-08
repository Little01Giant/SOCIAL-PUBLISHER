/** Calendar months in Asia/Ulaanbaatar time (UTC+8, no daylight saving), written `YYYY-MM`. */
const MONTH = /^(\d{4})-(\d{2})$/;
const UB_OFFSET_MS = 8 * 60 * 60 * 1000;

export function isMonth(value: string): boolean {
  const match = MONTH.exec(value);
  return match !== null && Number(match[2]) >= 1 && Number(match[2]) <= 12;
}

/** The month a moment falls in, as a UB resident sees it. */
export function monthOf(date: Date): string {
  return new Date(date.getTime() + UB_OFFSET_MS).toISOString().slice(0, 7);
}

/** First instant of a month (00:00 UB time) as a UTC Date. */
export function monthStart(month: string): Date {
  if (!isMonth(month)) {
    throw new Error(`Bad month "${month}", expected YYYY-MM`);
  }
  return new Date(`${month}-01T00:00:00+08:00`);
}

export function nextMonth(month: string): string {
  const start = monthStart(month);
  // Day 15 sidesteps any boundary rounding.
  return monthOf(new Date(start.getTime() + 45 * 24 * 60 * 60 * 1000)).slice(0, 7);
}
