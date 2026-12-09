/**
 * Calendar dates in the timezone the properties are actually in.
 *
 * The app runs on servers set to UTC, so `new Date().toISOString()` rolls over
 * to tomorrow at 5pm Mountain. On a dashboard that's a curiosity; on a notice
 * it's a defect — a demand dated tomorrow, or a cure period counted from the
 * wrong day, is the kind of thing that gets a case dismissed. Anything that
 * ends up on paper should take its dates from here.
 */

const ZONE = "America/Denver";

/** Today's calendar date in Mountain Time as YYYY-MM-DD. */
export function todayDenver(now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD, which is the shape Postgres `date` wants.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/**
 * Add whole days to a YYYY-MM-DD date, staying on the calendar.
 *
 * Done through UTC noon rather than a local Date so a daylight-saving boundary
 * can't shift the result by a day — "ten days from the 1st of November" has to
 * be the 11th whatever the clocks did in between.
 */
export function addDaysIso(iso: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) throw new Error(`addDaysIso: expected YYYY-MM-DD, got "${iso}"`);
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (both YYYY-MM-DD). Negative = `to` is past. */
export function daysBetweenIso(from: string, to: string): number {
  const parse = (iso: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    if (!m) throw new Error(`daysBetweenIso: expected YYYY-MM-DD, got "${iso}"`);
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
  };
  return Math.round((parse(to) - parse(from)) / 86_400_000);
}
