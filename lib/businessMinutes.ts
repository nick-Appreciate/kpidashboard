/**
 * Business-minute math for call response times.
 *
 * Only minutes inside the Central-time workday count: Monday–Friday,
 * 9:15 AM – 5:00 PM America/Chicago (DST-aware), excluding company holidays.
 * A call missed at 8 PM starts its clock at 9:15 the next workday morning.
 */

export const WORKDAY_START_MIN = 9 * 60 + 15; // 9:15 AM
export const WORKDAY_END_MIN = 17 * 60;       // 5:00 PM
const TZ = 'America/Chicago';

/**
 * Company holidays — copied from Rippling (Time settings → Holidays →
 * "Appreciate Holidays (US)"), which has no API for them. Update yearly.
 * Christmas Eve 2025 was a half day; treated as a full holiday here.
 */
export const COMPANY_HOLIDAYS = new Set([
  // 2025
  '2025-01-01', '2025-05-26', '2025-07-04', '2025-09-01', '2025-11-27', '2025-11-28', '2025-12-24', '2025-12-25',
  // 2026
  '2026-01-01', '2026-05-25', '2026-07-03', '2026-09-07', '2026-11-11', '2026-11-26', '2026-12-24', '2026-12-25',
  // 2027 (Rippling lists Christmas Eve and Christmas Day both on Fri Dec 24)
  '2027-01-01', '2027-05-31', '2027-07-05', '2027-09-06', '2027-11-11', '2027-11-25', '2027-12-24',
]);

/** Is this Central calendar date (YYYY-MM-DD) a workday — Mon–Fri and not a company holiday? */
export function isWorkday(iso: string): boolean {
  const dow = new Date(`${iso}T12:00:00Z`).getUTCDay();
  return dow !== 0 && dow !== 6 && !COMPANY_HOLIDAYS.has(iso);
}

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
    if (isWorkday(day.toISOString().slice(0, 10))) {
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
