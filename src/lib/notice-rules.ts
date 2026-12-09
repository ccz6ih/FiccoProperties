/**
 * How long each kind of notice must give, and what counts as service.
 *
 * One table, imported by the page that warns and the action that blocks, so a
 * notice can't be shown as fine in one place and refused in another.
 */

/** Minimum days a notice must allow, counted from the day it is SERVED. */
export const CURE_DAYS_BY_TYPE: Record<string, number> = {
  pay_or_quit: 10, // C.R.S. 13-40-104(1)(d)
  lease_violation: 10,
  terminate_substantial: 3,
  terminate_repeat: 10,
  terminate_nonrenewal: 21, // C.R.S. 13-40-107(1)(c), month-to-month
  no_fault_late: 90, // C.R.S. 38-12-1303(3)(f)
};

/**
 * Methods that complete service under C.R.S. 13-40-108 — personal delivery, or
 * posting in a conspicuous place when nobody is home.
 *
 * Email, post and the portal are NOT statutory service on their own. They're
 * worth recording and worth sending, but a demand served only by email is one
 * the tenant can say they never got.
 */
export const STATUTORY_SERVICE = new Set(["hand", "posted"]);

export function isStatutoryService(method: string | null | undefined): boolean {
  return !!method && STATUTORY_SERVICE.has(method);
}

/** Days this notice type must give, preferring what was stored on the notice. */
export function cureDaysFor(type: string, stored: number | null | undefined): number | null {
  if (stored != null) return stored;
  return CURE_DAYS_BY_TYPE[type] ?? null;
}
