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

/**
 * Mountain Time wall-clock as a `datetime-local` input wants it.
 *
 * A tow tag is the one notice where the time of day is the whole point, so the
 * form has to open on the clock on the wall at the property, not the server's.
 */
export function denverDateTimeInput(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  // en-CA renders midnight as "24" in some runtimes; the input wants "00".
  const hour = get("hour") === "24" ? "00" : get("hour");
  return `${get("year")}-${get("month")}-${get("day")}T${hour}:${get("minute")}`;
}

/** Mountain Time's UTC offset at a given instant, e.g. "-07:00". */
export function denverOffset(at: Date = new Date()): string {
  const name = new Intl.DateTimeFormat("en-US", {
    timeZone: ZONE,
    timeZoneName: "longOffset",
  })
    .formatToParts(at)
    .find((p) => p.type === "timeZoneName")?.value;
  // "GMT-07:00" → "-07:00". "GMT" (never for Denver) → "+00:00".
  const m = /GMT([+-]\d{2}:\d{2})/.exec(name ?? "");
  return m ? m[1] : "+00:00";
}

/**
 * Read a `datetime-local` value as Mountain Time and return the real instant.
 *
 * Without this the browser's string is parsed as UTC on the server, which puts
 * a tag placed at 9am on the glass at 2am — and the deadline with it.
 */
export function denverInputToDate(local: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(local)) return null;
  // Resolve the offset using a first guess at the instant, which is only wrong
  // inside the one ambiguous hour each autumn — and then only by an hour.
  const guess = new Date(`${local}:00Z`);
  const parsed = new Date(`${local}:00${denverOffset(guess)}`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * How long someone was here, in the words you'd say out loud — "12 years",
 * "8 months". Both dates are YYYY-MM-DD; an unparseable one gives "".
 *
 * Counts whole calendar months rather than dividing elapsed days, so a tenancy
 * that ran the 4th to the 4th reads as a round number of years.
 */
export function tenureBetween(from: string, to: string): string {
  const parse = (iso: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    return m ? { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) } : null;
  };
  const a = parse(from);
  const b = parse(to);
  if (!a || !b) return "";

  let months = (b.y - a.y) * 12 + (b.m - a.m);
  if (b.d < a.d) months -= 1;
  if (months < 0) months = 0;

  const years = Math.floor(months / 12);
  if (years >= 1) return `${years} year${years === 1 ? "" : "s"}`;
  return `${months} month${months === 1 ? "" : "s"}`;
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
