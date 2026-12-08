/**
 * Business-minute math for call response times.
 *
 * Only minutes inside the Central-time workday count: Monday–Friday,
 * 9:15 AM – 5:00 PM America/Chicago (DST-aware). A call missed at 8 PM
 * starts its clock at 9:15 the next weekday morning.
 */

export const WORKDAY_START_MIN = 9 * 60 + 15; // 9:15 AM
export const WORKDAY_END_MIN = 17 * 60;       // 5:00 PM
const TZ = 'America/Chicago';

const partsFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ, hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

/** Central wall-clock parts for an instant. */
export function ctParts(d: Date) {
  const p: Record<string, string> = {};
  for (const x of partsFmt.formatToParts(d)) p[x.type] = x.value;
  const y = +p.year, m = +p.month, day = +p.day;
  return { y, m, d: day, hh: +p.hour, mm: +p.minute, ss: +p.second, dow: new Date(Date.UTC(y, m - 1, day)).getUTCDay() };
}

/** The UTC instant of a Central wall-clock time (handles DST). */
export function ctToUtc(y: number, m: number, d: number, minutesOfDay = 0): Date {
  const wall = Date.UTC(y, m - 1, d, 0, minutesOfDay);
  let guess = wall + 6 * 3600_000; // CST; corrected below for CDT
  for (let i = 0; i < 2; i++) {
    const p = ctParts(new Date(guess));
    const seen = Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm, p.ss);
    guess += wall - seen;
  }
  return new Date(guess);
}

/** Workday minutes elapsed between two instants (0 if end <= start). */
export function businessMinutesBetween(start: Date, end: Date): number {
  if (end <= start) return 0;
  let total = 0;
  const s = ctParts(start);
  let cursor = Date.UTC(s.y, s.m - 1, s.d);
  for (let guard = 0; guard < 400; guard++) {
    const day = new Date(cursor);
    const y = day.getUTCFullYear(), m = day.getUTCMonth() + 1, d = day.getUTCDate();
    const open = ctToUtc(y, m, d, WORKDAY_START_MIN);
    if (open >= end) break;
    const dow = day.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      const close = ctToUtc(y, m, d, WORKDAY_END_MIN);
      const a = Math.max(open.getTime(), start.getTime());
      const b = Math.min(close.getTime(), end.getTime());
      if (b > a) total += (b - a) / 60_000;
    }
    cursor += 86_400_000;
  }
  return total;
}

/** Monday (Central date) of the week containing `d`, as YYYY-MM-DD. */
export function ctWeekStart(d: Date): string {
  const p = ctParts(d);
  const back = (p.dow + 6) % 7; // Mon=0
  const mon = new Date(Date.UTC(p.y, p.m - 1, p.d - back));
  return mon.toISOString().slice(0, 10);
}
