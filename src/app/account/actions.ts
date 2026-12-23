"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getResidentUnitId } from "@/lib/occupancy";
import { removeVehicleAndLog } from "@/lib/vehicle-removal";

export type AccountState = { ok: boolean; error?: string };

export async function updateAccount(
  _prev: AccountState,
  form: FormData
): Promise<AccountState> {
  const full_name = (form.get("full_name") as string)?.trim() || null;
  const phone = (form.get("phone") as string)?.trim() || null;
  const emergency_contact_name =
    (form.get("emergency_contact_name") as string)?.trim() || null;
  const emergency_contact_phone =
    (form.get("emergency_contact_phone") as string)?.trim() || null;

  // Renters insurance fields.
  const insurance_provider =
    (form.get("insurance_provider") as string)?.trim() || null;
  const insurance_policy_number =
    (form.get("insurance_policy_number") as string)?.trim() || null;
  const insurance_expires_on =
    (form.get("insurance_expires_on") as string)?.trim() || null;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Please sign in again." };

  // Optional avatar upload — server-side via the service-role client.
  let avatar_url: string | undefined;
  const file = form.get("avatar");
  if (file instanceof File && file.size > 0 && file.type.startsWith("image/")) {
    const admin = createAdminClient();
    const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
    const path = `${user.id}/${crypto.randomUUID()}.${ext}`;
    const { error: upErr } = await admin.storage
      .from("avatars")
      .upload(path, file, { contentType: file.type, upsert: false });
    if (!upErr) {
      avatar_url = admin.storage.from("avatars").getPublicUrl(path).data.publicUrl;
    }
  }

  // Optional renters-insurance proof upload (image or PDF) to the private
  // insurance-docs bucket, server-side via the service-role client.
  let insurance_doc_path: string | undefined;
  const insuranceDoc = form.get("insurance_doc");
  if (
    insuranceDoc instanceof File &&
    insuranceDoc.size > 0 &&
    (insuranceDoc.type.startsWith("image/") ||
      insuranceDoc.type === "application/pdf")
  ) {
    const admin = createAdminClient();
    const ext = insuranceDoc.name.split(".").pop()?.toLowerCase() || "pdf";
    const path = `${user.id}/${crypto.randomUUID()}.${ext}`;
    const { error: upErr } = await admin.storage
      .from("insurance-docs")
      .upload(path, insuranceDoc, {
        contentType: insuranceDoc.type || "application/octet-stream",
        upsert: false,
      });
    if (!upErr) {
      insurance_doc_path = path;
    }
  }

  const update: {
    full_name: string | null;
    phone: string | null;
    emergency_contact_name: string | null;
    emergency_contact_phone: string | null;
    insurance_provider: string | null;
    insurance_policy_number: string | null;
    insurance_expires_on: string | null;
    avatar_url?: string;
    insurance_doc_path?: string;
  } = {
    full_name,
    phone,
    emergency_contact_name,
    emergency_contact_phone,
    insurance_provider,
    insurance_policy_number,
    insurance_expires_on,
  };
  if (avatar_url) update.avatar_url = avatar_url;
  if (insurance_doc_path) update.insurance_doc_path = insurance_doc_path;

  const { error } = await supabase.from("profiles").update(update).eq("id", user.id);
  if (error) return { ok: false, error: "Could not save your account. Please try again." };

  revalidatePath("/account");
  revalidatePath("/admin");
  revalidatePath("/portal");
  return { ok: true };
}

/** Parse a form value to an integer, or null if blank/invalid. */
function num(value: FormDataEntryValue | null): number | null {
  const s = (value as string)?.trim();
  if (!s) return null;
  const n = Number.parseInt(s, 10);
  return Number.isFinite(n) ? n : null;
}

export type VehicleState = { ok: boolean; error?: string };

export async function addVehicle(
  _prev: VehicleState,
  form: FormData
): Promise<VehicleState> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Please sign in again." };

  const make = (form.get("make") as string)?.trim() || null;
  const model = (form.get("model") as string)?.trim() || null;

  if (!make && !model) {
    return { ok: false, error: "Add at least a make or model." };
  }

  // Attach it to their home as well as to them. A vehicle with no unit can't
  // be counted against the parking limit or shown on the office roll-up, so it
  // may as well not have been registered.
  const unitId = await getResidentUnitId(user.id);

  const { error } = await supabase.from("vehicles").insert({
    profile_id: user.id,
    unit_id: unitId,
    added_by: user.id,
    make,
    model,
    color: (form.get("color") as string)?.trim() || null,
    year: num(form.get("year")),
    plate: (form.get("plate") as string)?.trim() || null,
    state: (form.get("state") as string)?.trim() || null,
    notes: (form.get("notes") as string)?.trim() || null,
  });
  if (error) return { ok: false, error: "Could not add the vehicle. Please try again." };

  revalidatePath("/account");
  revalidatePath("/portal/parking");
  return { ok: true };
}

export async function deleteVehicle(form: FormData): Promise<void> {
  const id = form.get("id") as string;
  if (!id) return;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;

  const { data: profile } = await supabase
    .from("profiles")
    .select("full_name")
    .eq("id", user.id)
    .maybeSingle<{ full_name: string | null }>();

  // RLS restricts deletes to the owner.
  await removeVehicleAndLog(supabase as unknown as SupabaseClient, id, {
    id: user.id,
    name: profile?.full_name ?? null,
    office: false,
  });

  revalidatePath("/account");
  revalidatePath("/portal/parking");
}
