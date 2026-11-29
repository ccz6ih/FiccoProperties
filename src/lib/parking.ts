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
  notes: string | null;
};

/** "2019 Honda Civic · Silver · CO ABC-123" */
export function describeVehicle(v: Vehicle): string {
  const head = [v.year, v.make, v.model].filter(Boolean).join(" ");
  const plate = [v.state, v.plate].filter(Boolean).join(" ");
  return [head, v.color, plate].filter(Boolean).join(" · ") || "Vehicle";
}

/** The plate alone, normalised for comparing against what's parked outside. */
export function plateKey(v: Vehicle): string | null {
  return v.plate?.replace(/[^A-Za-z0-9]/g, "").toUpperCase() || null;
}
