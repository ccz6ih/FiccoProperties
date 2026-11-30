"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, isStaff } from "@/lib/auth";

export type OfficeParkingState = { ok: boolean; error?: string; notice?: string };

function year(value: FormDataEntryValue | null): number | null {
  const s = (value as string)?.trim();
  if (!s) return null;
  const n = Number.parseInt(s, 10);
  if (!Number.isFinite(n) || n < 1900 || n > new Date().getFullYear() + 2) return null;
  return n;
}

const str = (form: FormData, key: string) => (form.get(key) as string)?.trim() || null;

function isoDate(value: FormDataEntryValue | null): string | null {
  const s = (value as string)?.trim();
  return s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

/**
 * The office records a vehicle against a home.
 *
 * Most homes at the townhome properties have no portal account, so without
 * this the parking record would only ever cover the residents who happened to
 * sign in — which is the opposite of being able to say the rule was applied to
 * everybody. profile_id stays null: nobody claimed this car, the office logged
 * it after asking at the door.
 */
export async function addVehicleForUnit(
  _prev: OfficeParkingState,
  form: FormData
): Promise<OfficeParkingState> {
  const { user, profile } = await requireProfile("/admin/parking");
  if (!isStaff(profile)) return { ok: false, error: "Staff only." };

  const unitId = str(form, "unit_id");
  if (!unitId) return { ok: false, error: "Pick a home." };

  const make = str(form, "make");
  const model = str(form, "model");
  const plate = str(form, "plate");
  if (!make && !model && !plate) {
    return { ok: false, error: "Enter at least a plate, or the make and model." };
  }

  const supabase = await createClient();
  const db = supabase as unknown as SupabaseClient;
  const { error } = await db.from("vehicles").insert({
    unit_id: unitId,
    profile_id: null,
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

  revalidatePath("/admin/parking");
  revalidatePath("/portal/parking");
  return { ok: true, notice: "Added to the home's record." };
}

/** Remove a vehicle from a home's record. */
export async function removeVehicleForUnit(form: FormData): Promise<void> {
  const { profile } = await requireProfile("/admin/parking");
  if (!isStaff(profile)) return;
  const id = (form.get("id") as string)?.trim();
  if (!id) return;

  const supabase = await createClient();
  const db = supabase as unknown as SupabaseClient;
  await db.from("vehicles").delete().eq("id", id);

  revalidatePath("/admin/parking");
  revalidatePath("/portal/parking");
}
