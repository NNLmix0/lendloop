// Dates are plain "YYYY-MM-DD" strings (inclusive ranges). They compare
// correctly as strings, need no timezone maths in queries, and are exactly
// what <input type="date"> produces. "Today" is evaluated in UTC on the server.

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const DAY_MS = 24 * 60 * 60 * 1000;

export function isIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function todayUtc(now: number = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

/**
 * "Today" for read-only queries. Clients pass their UTC date so a reactive
 * query re-runs when the day changes (Convex caches query results per argument
 * and won't re-run just because time passed). Only a value within a day of the
 * server's clock is accepted; anything else falls back to the server's date.
 * Mutations never use this: they always validate against todayUtc().
 */
export function viewDate(clientToday: string | undefined, now: number = Date.now()): string {
  const serverToday = todayUtc(now);
  if (!clientToday || !isIsoDate(clientToday)) return serverToday;
  return Math.abs(daysBetween(serverToday, clientToday)) <= 1 ? clientToday : serverToday;
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (to - from). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/** Inclusive ranges overlap when each one starts before the other ends. */
export function rangesOverlap(
  a: { startDate: string; endDate: string },
  b: { startDate: string; endDate: string },
): boolean {
  return a.startDate <= b.endDate && b.startDate <= a.endDate;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "9 Dec", or "9 Jan 2027" when the date is not in the current (UTC) year. */
export function formatDay(date: string, now: number = Date.now()): string {
  const [year, month, day] = date.split("-");
  const short = `${Number(day)} ${MONTHS[Number(month) - 1]}`;
  return year === todayUtc(now).slice(0, 4) ? short : `${short} ${year}`;
}

/** "9 Dec – 11 Dec", or a single day when start and end are the same. */
export function formatRange(start: string, end: string, now: number = Date.now()): string {
  return start === end ? formatDay(start, now) : `${formatDay(start, now)} – ${formatDay(end, now)}`;
}
