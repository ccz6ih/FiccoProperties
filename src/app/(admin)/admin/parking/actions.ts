"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireProfile, isStaff } from "@/lib/auth";
import { sendNotification } from "@/lib/email";
import { getUnitRecipients } from "@/lib/unit-recipients";
import { PARKING_DEADLINE, PARKING_EFFECTIVE } from "@/lib/parking-announcement";
import { VEHICLES_PER_HOME } from "@/lib/parking";
import { removeVehicleAndLog } from "@/lib/vehicle-removal";
import { formatDate } from "@/lib/format";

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
  const { user, profile } = await requireProfile("/admin/parking");
  if (!isStaff(profile)) return;
  const id = (form.get("id") as string)?.trim();
  if (!id) return;

  const supabase = await createClient();
  const db = supabase as unknown as SupabaseClient;
  await removeVehicleAndLog(db, id, {
    id: user.id,
    name: profile?.full_name ?? null,
    office: true,
  });

  revalidatePath("/admin/parking");
  revalidatePath("/portal/parking");
}

export type RemindState = { ok: boolean; error?: string; notice?: string };

/**
 * Chase only the homes that still have no vehicle on file.
 *
 * The announcement went to everybody at the end of November. What was missing
 * was the follow-up: no way to write to just the homes that hadn't answered,
 * so the choice was emailing all of them again — which annoys the people who
 * did as they were asked and teaches them these messages don't mean much — or
 * emailing nobody. This sends to the ones who haven't, and says so plainly.
 *
 * Homes with no address aren't reachable this way at all; they get counted in
 * the result so the door-notice round is sized honestly rather than forgotten.
 */
export async function remindUnregisteredParking(
  _prev: RemindState,
  form: FormData
): Promise<RemindState> {
  const { profile } = await requireProfile("/admin/parking");
  if (!isStaff(profile)) return { ok: false, error: "Staff only." };

  const propertyId = (form.get("property_id") as string)?.trim();
  if (!propertyId) return { ok: false, error: "Which community?" };

  const db = createAdminClient() as unknown as SupabaseClient;

  const [{ data: units }, { data: occ }, { data: vehicles }] = await Promise.all([
    db
      .from("units")
      .select("id, label, status, properties(name)")
      .eq("property_id", propertyId)
      .returns<{ id: string; label: string; status: string; properties: { name: string | null } | null }[]>(),
    db
      .from("unit_occupancy")
      .select("unit_id, tenant_name, tenant_email, occupant_profile_id, lease_start_date")
      .returns<{
        unit_id: string;
        tenant_name: string | null;
        tenant_email: string | null;
        occupant_profile_id: string | null;
        lease_start_date: string | null;
      }[]>(),
    db.from("vehicles").select("unit_id").returns<{ unit_id: string | null }[]>(),
  ]);

  const hasVehicle = new Set((vehicles ?? []).map((v) => v.unit_id).filter(Boolean) as string[]);
  const occByUnit = new Map((occ ?? []).map((o) => [o.unit_id, o]));
  const today = new Date().toISOString().slice(0, 10);

  let sent = 0;
  const noAddress: string[] = [];
  const failed: string[] = [];

  for (const u of units ?? []) {
    if (u.status !== "occupied") continue;
    const o = occByUnit.get(u.id);
    if (!o || !(o.tenant_name || o.occupant_profile_id)) continue;
    if (hasVehicle.has(u.id)) continue;
    // Somebody who hasn't moved in yet can't tell us what they park here.
    if (o.lease_start_date && o.lease_start_date > today) continue;

    const recips = await getUnitRecipients(u.id);
    if (!recips.to) {
      noAddress.push(u.label);
      continue;
    }

    const home = `${u.properties?.name ?? ""} ${u.label}`.trim();
    const { sent: ok } = await sendNotification({
      to: recips.to,
      subject: `Still need your vehicles — ${u.label}`,
      meta: { kind: "parking_reminder", refType: "unit", refId: u.id },
      html: `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:600px;color:#2c2622;font-size:15px;line-height:1.7">
<div style="font-family:Georgia,serif;font-size:21px;font-weight:600;color:#2f5d50;margin-bottom:10px">We still don't have your vehicles</div>
<p>We wrote at the end of November asking everyone at ${u.properties?.name ?? "the community"} to add their vehicles. We have nothing on file yet for <strong>${home}</strong>, so this is a reminder rather than a telling-off — plenty of people have had a busy fortnight.</p>
<p style="margin:16px 0"><a href="https://www.38thaveproperties.com/portal/parking" style="display:inline-block;background:#2f5d50;color:#faf7f1;text-decoration:none;font-weight:600;padding:11px 20px;border-radius:999px">Add my vehicles</a></p>
<p>It takes about a minute per car. We need the <strong>plate</strong>, the <strong>state</strong>, and <strong>when the tag expires</strong>, plus year, make, model and colour. Please include every vehicle you park here — a second car, a work van, a motorcycle.</p>
<p><strong>Why it matters:</strong> from the 14th, a vehicle we have no record of isn't authorised to park here. We only ever act on cars we have heard nothing at all about, so the quickest way to make sure nobody touches yours is to tell us about it. Up to ${VEHICLES_PER_HOME} vehicles per home.</p>
<p>If something about this doesn't fit your situation — an expired tag, waiting on the DMV, three drivers in the house, needing to park close for health reasons — ring us on <strong>(720) 527-2596</strong> and we will sort it out and put it in writing. A phone call is always better than a notice.</p>
<p style="color:#6f655a;font-size:14px;margin-top:18px">The deadline was ${formatDate(PARKING_DEADLINE)} and the policy starts ${formatDate(PARKING_EFFECTIVE)}. Thank you.</p>
<p style="color:#9b9286;font-size:13px">— 38th Ave Properties</p></div>`,
    });
    if (ok) sent += 1;
    else failed.push(u.label);
  }

  revalidatePath("/admin/parking");

  if (sent === 0 && noAddress.length === 0 && failed.length === 0) {
    return { ok: true, notice: "Every occupied home here has a vehicle on file. Nothing to send." };
  }

  const parts = [`Emailed ${sent} ${sent === 1 ? "home" : "homes"}.`];
  if (noAddress.length > 0) {
    parts.push(
      `${noAddress.length} ${noAddress.length === 1 ? "home has" : "homes have"} no address (${noAddress.join(", ")}) — those need the printed door notice.`
    );
  }
  if (failed.length > 0) parts.push(`Could not send to ${failed.join(", ")}.`);
  return { ok: true, notice: parts.join(" ") };
}
