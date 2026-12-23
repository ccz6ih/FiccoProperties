"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireProfile } from "@/lib/auth";
import { getResidentUnitId } from "@/lib/occupancy";
import { sendNotification, notificationHtml } from "@/lib/email";
import { VEHICLES_PER_HOME, describeVehicle, splitByPlate, toVehicle } from "@/lib/parking";
import { removeVehicleAndLog } from "@/lib/vehicle-removal";

export type ParkingState = { ok: boolean; error?: string; notice?: string };

const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || "https://38thaveproperties.com").replace(/\/$/, "");

/**
 * Tell the office a vehicle just came in.
 *
 * Every other thing a resident does in the portal emails staff. Registration
 * did not, which during a two-week parking census would have meant refreshing
 * a page and hoping — and the whole point of the census is knowing who has
 * replied before the deadline, not after it.
 *
 * Best-effort: a registration must never fail because an email did.
 */
async function tellTheOffice(unitId: string, residentName: string | null): Promise<void> {
  try {
    const admin = createAdminClient() as unknown as SupabaseClient;

    const [{ data: unit }, { data: rows }] = await Promise.all([
      admin
        .from("units")
        .select("label, properties(name)")
        .eq("id", unitId)
        .maybeSingle<{ label: string; properties: { name: string | null } | null }>(),
      admin
        .from("vehicles")
        .select("make, model, color, year, plate, state, plate_expires, notes, id")
        .eq("unit_id", unitId)
        .order("created_at", { ascending: true })
        .returns<Parameters<typeof toVehicle>[0][]>(),
    ]);

    const all = (rows ?? []).map(toVehicle);
    const latest = all[all.length - 1];
    const home = [unit?.properties?.name, unit?.label].filter(Boolean).join(" — ") || "a home";
    // Plateless rows are usually the office's own note about this very car,
    // made before it had tags. Counting them would announce a limit breach to
    // a household that has just complied. See splitByPlate.
    const { identified, unidentified } = splitByPlate(all);
    const over = identified.length > VEHICLES_PER_HOME;

    await sendNotification({
      subject: `${over ? "⚠️ " : ""}Vehicle registered — ${home}${
        over ? ` (now ${identified.length}, over the limit)` : ""
      }`,
      html: notificationHtml("A resident registered a vehicle", [
        ["Home", home],
        ["Registered by", residentName ?? "a resident"],
        ["Vehicle", latest ? describeVehicle(latest) : "—"],
        ["Tag expires", latest?.plateExpires ?? "not given"],
        ["Notes", latest?.notes ?? "—"],
        [
          "This home now has",
          `${identified.length} vehicle${identified.length === 1 ? "" : "s"} with a plate on file${
            over ? ` — over the limit of ${VEHICLES_PER_HOME}` : ""
          }`,
        ],
        ...(unidentified.length > 0
          ? ([
              [
                "Also on record, no plate",
                `${unidentified.map(describeVehicle).join("; ")} — if that is the vehicle just ` +
                  `registered, remove the plateless row on the parking board so this home is ` +
                  `not counted twice. Not counted against the limit until then.`,
              ],
            ] as [string, string][])
          : []),
        ["Parking board", `${APP_URL}/admin/parking`],
      ]),
      meta: { kind: "parking", refType: "unit", refId: unitId },
    });
  } catch {
    /* a failed heads-up must not undo a successful registration */
  }
}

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
  const { user, profile } = await requireProfile("/portal/parking");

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

  await tellTheOffice(unitId, profile?.full_name ?? null);

  revalidatePath("/portal/parking");
  revalidatePath("/admin/parking");
  revalidatePath("/account");
  return { ok: true, notice: "Registered. Thank you." };
}

/** Take a vehicle off the home's record — sold, traded, or entered twice. */
export async function removeVehicle(form: FormData): Promise<void> {
  const { user, profile } = await requireProfile("/portal/parking");
  const id = (form.get("id") as string)?.trim();
  if (!id) return;

  const supabase = await createClient();
  const db = supabase as unknown as SupabaseClient;
  // RLS limits this to the household's own home.
  await removeVehicleAndLog(db, id, {
    id: user.id,
    name: profile?.full_name ?? null,
    office: false,
  });

  revalidatePath("/portal/parking");
  revalidatePath("/account");
}
