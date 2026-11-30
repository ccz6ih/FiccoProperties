"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { getResidentUnitId } from "@/lib/occupancy";

export type ParkingState = { ok: boolean; error?: string; notice?: string };

/** Parse a form value to an integer, or null if blank/invalid. */
function year(value: FormDataEntryValue | null): number | null {
  const s = (value as string)?.trim();
  if (!s) return null;
  const n = Number.parseInt(s, 10);
  // A plausible model year — anything else is a typo, and a bad year on a
  // parking record is worse than no year.
  if (!Number.isFinite(n) || n < 1900 || n > new Date().getFullYear() + 2) return null;
  return n;
}

const str = (form: FormData, key: string) => (form.get(key) as string)?.trim() || null;

/** A date input gives YYYY-MM-DD; anything else is not a date we can act on. */
function isoDate(value: FormDataEntryValue | null): string | null {
  const s = (value as string)?.trim();
  return s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

/**
 * A resident registers a vehicle against their own home.
 *
 * The unit comes from their occupancy, never the form — otherwise a registered
 * car could be parked, literally, on someone else's record.
 */
export async function registerVehicle(
  _prev: ParkingState,
  form: FormData
): Promise<ParkingState> {
  const { user } = await requireProfile("/portal/parking");

  const make = str(form, "make");
  const model = str(form, "model");
  const plate = str(form, "plate");
  if (!make && !model) return { ok: false, error: "Add at least the make or the model." };
  if (!plate) {
    return {
      ok: false,
      error: "The plate is the part we need — it's how we tell your car from a stranger's.",
    };
  }

  const unitId = await getResidentUnitId(user.id);
  if (!unitId) {
    return { ok: false, error: "We don't have a home on file for you. Please call the office." };
  }

  const supabase = await createClient();
  const db = supabase as unknown as SupabaseClient;
  const { error } = await db.from("vehicles").insert({
    profile_id: user.id,
    unit_id: unitId,
    added_by: user.id,
    make,
    model,
    color: str(form, "color"),
    year: year(form.get("year")),
    plate,
    state: str(form, "state") ?? "CO",
    plate_expires: isoDate(form.get("plate_expires")),
    notes: str(form, "notes"),
  });
  if (error) return { ok: false, error: "Could not save that vehicle. Please try again." };

  revalidatePath("/portal/parking");
  revalidatePath("/account");
  return { ok: true, notice: "Registered. Thank you." };
}

/** Take a vehicle off the home's record — sold, traded, or entered twice. */
export async function removeVehicle(form: FormData): Promise<void> {
  await requireProfile("/portal/parking");
  const id = (form.get("id") as string)?.trim();
  if (!id) return;

  const supabase = await createClient();
  const db = supabase as unknown as SupabaseClient;
  // RLS limits this to the household's own home.
  await db.from("vehicles").delete().eq("id", id);

  revalidatePath("/portal/parking");
  revalidatePath("/account");
}
