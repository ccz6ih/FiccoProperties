/**
 * Parking — the shared rules and shapes behind the resident page, the office
 * roll-up and the printed notice, so all three say the same thing.
 */

/**
 * Vehicles a single home may keep on the property.
 *
 * Note this is a house rule, not a lease term. The lease requires every
 * vehicle to carry current plates and be operable, and gives townhome
 * residents one space in front with the rest in the rear lot — but it sets no
 * number. So a home over this count is over the posted parking standard, which
 * is enforced by notice going forward; it is not in breach of the lease by the
 * count alone. Plates and operability are the lease terms, and those are
 * enforceable today.
 */
export const VEHICLES_PER_HOME = 2;

export type Vehicle = {
  id: string;
  make: string | null;
  model: string | null;
  color: string | null;
  year: number | null;
  plate: string | null;
  state: string | null;
  /** When the plate or temporary tag runs out. Null means we were never told. */
  plateExpires: string | null;
  notes: string | null;
};

/** A tag this close to running out is worth a phone call, not a notice. */
export const PLATE_WARN_DAYS = 30;

export type PlateStatus = "none" | "unknown" | "expired" | "soon" | "ok";

/**
 * How a vehicle's plate stands as of `todayIso` (YYYY-MM-DD).
 *
 * The hard cases here are not the car with no plate at all — those are
 * obvious. They are the expired tag, and the temporary tag that is perfectly
 * lawful on the day you look at it and worthless a fortnight later. Both are
 * only catchable with a date on file, which is why "unknown" is its own
 * answer rather than being quietly treated as fine.
 */
export function plateStatus(v: Vehicle, todayIso: string): PlateStatus {
  if (!v.plate?.trim()) return "none";
  if (!v.plateExpires) return "unknown";
  if (v.plateExpires < todayIso) return "expired";

  const warn = new Date(`${todayIso}T00:00:00`);
  warn.setDate(warn.getDate() + PLATE_WARN_DAYS);
  return v.plateExpires <= warn.toISOString().slice(0, 10) ? "soon" : "ok";
}

export const PLATE_LABEL: Record<PlateStatus, string> = {
  none: "No plate on file",
  unknown: "Tag expiry unknown",
  expired: "TAG EXPIRED",
  soon: "Tag expires soon",
  ok: "",
};

/**
 * "2019 Honda Civic · Silver · CO ABC-123"
 *
 * The state only appears with a plate. On its own it says nothing, and worse,
 * anything printed after it gets read as the plate — a vehicle with no plate
 * came out as "Jeep Wrangler · Red · CO No plate on file", which looks like a
 * registration rather than the absence of one.
 */
export function describeVehicle(v: Vehicle): string {
  const head = [v.year, v.make, v.model].filter(Boolean).join(" ");
  const plate = v.plate?.trim() ? [v.state, v.plate].filter(Boolean).join(" ") : null;
  return [head, v.color, plate].filter(Boolean).join(" · ") || "Vehicle";
}

/**
 * Split a home's vehicles into the ones we can identify and the ones we can't.
 *
 * A row with no plate is not a vehicle we have confirmed; it is a vehicle
 * somebody wrote down. The office enters those at the door during a census,
 * and alongside a written plates agreement, and they sit on the home's record
 * until the plate turns up. When it does, the resident registers the car
 * properly from the portal — and nothing joins the two rows, so for a while
 * the same vehicle is on the home twice.
 *
 * Counting both against the limit is what turns a household that has just done
 * exactly what was asked of it into an over-limit alert. So the limit counts
 * the vehicles we can identify, and the rest are reported alongside for a
 * person to settle, because only a person can say whether the plateless
 * "Volkswagen truck" and the plated Volkswagen pickup are one truck.
 */
export function splitByPlate(vehicles: Vehicle[]): {
  identified: Vehicle[];
  unidentified: Vehicle[];
} {
  const identified: Vehicle[] = [];
  const unidentified: Vehicle[] = [];
  for (const v of vehicles) (v.plate?.trim() ? identified : unidentified).push(v);
  return { identified, unidentified };
}

/** Over the posted standard, counting only vehicles we can identify. */
export function isOverLimit(vehicles: Vehicle[]): boolean {
  return splitByPlate(vehicles).identified.length > VEHICLES_PER_HOME;
}

/** The columns every vehicle read needs, so the four callers can't drift. */
export const VEHICLE_FIELDS =
  "id, make, model, color, year, plate, state, plate_expires, notes";

/** Database row → the shape the UI and the helpers above work with. */
export function toVehicle(r: {
  id: string;
  make: string | null;
  model: string | null;
  color: string | null;
  year: number | null;
  plate: string | null;
  state: string | null;
  plate_expires: string | null;
  notes: string | null;
}): Vehicle {
  return { ...r, plateExpires: r.plate_expires };
}

/** The plate alone, normalised for comparing against what's parked outside. */
export function plateKey(v: Vehicle): string | null {
  return v.plate?.replace(/[^A-Za-z0-9]/g, "").toUpperCase() || null;
}
