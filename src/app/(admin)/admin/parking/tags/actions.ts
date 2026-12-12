"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { denverInputToDate } from "@/lib/dates";
import { isTagReason } from "@/lib/vehicle-tags";

export type TagState = { ok: boolean; error?: string; notice?: string };

async function staffDb() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  if (!profile || !["owner", "admin"].includes(profile.role)) return null;
  return { db: supabase as unknown as SupabaseClient, userId: user.id };
}

/**
 * Record a tag that went on a windscreen.
 *
 * Both times are read as Mountain Time. A 24-hour notice whose hour is wrong is
 * worse than no record at all, because it looks authoritative while being
 * provably off by the server's timezone.
 */
export async function logVehicleTag(
  _prev: TagState,
  form: FormData
): Promise<TagState> {
  const ctx = await staffDb();
  if (!ctx) return { ok: false, error: "Staff only." };
  const { db, userId } = ctx;

  const propertyId = (form.get("property_id") as string)?.trim() || null;
  const unitId = (form.get("unit_id") as string)?.trim() || null;
  const plate = (form.get("plate") as string)?.trim().toUpperCase() || null;
  const plateState = (form.get("plate_state") as string)?.trim().toUpperCase() || null;
  const description = (form.get("description") as string)?.trim() || null;
  const notes = (form.get("notes") as string)?.trim() || null;

  const reasons = form.getAll("reasons").map(String).filter(isTagReason);
  if (reasons.length === 0) {
    return { ok: false, error: "Tick at least one reason — it has to say why on the tag." };
  }
  if (!plate && !description) {
    return {
      ok: false,
      error: "Give a plate or a description. A tag you can't tie to a car proves nothing.",
    };
  }

  const placedAt = denverInputToDate((form.get("placed_at") as string) ?? "");
  const deadlineAt = denverInputToDate((form.get("deadline_at") as string) ?? "");
  if (!placedAt || !deadlineAt) {
    return { ok: false, error: "Check the placed and deadline times." };
  }
  // The statutory floor for a private-property tow notice. Giving more is fine;
  // giving less is the defect that voids the tow.
  const hours = (deadlineAt.getTime() - placedAt.getTime()) / 3_600_000;
  if (hours < 24) {
    return {
      ok: false,
      error: `That deadline is ${Math.max(0, Math.round(hours))} hours after the tag goes on. A tow notice has to give at least 24.`,
    };
  }

  const { error } = await db.from("vehicle_tags").insert({
    property_id: propertyId,
    unit_id: unitId,
    plate,
    plate_state: plateState,
    description,
    reasons,
    placed_at: placedAt.toISOString(),
    deadline_at: deadlineAt.toISOString(),
    placed_by: userId,
    notes,
  });
  if (error) return { ok: false, error: "Could not save that tag." };

  revalidatePath("/admin/parking/tags");
  revalidatePath("/admin/parking");
  return { ok: true, notice: `Logged ${plate ?? description}.` };
}

/** Record what you found on the follow-up walk. */
export async function setTagOutcome(form: FormData): Promise<void> {
  const ctx = await staffDb();
  if (!ctx) return;
  const id = (form.get("id") as string)?.trim();
  const outcome = (form.get("outcome") as string)?.trim();
  if (!id || !outcome) return;

  await ctx.db
    .from("vehicle_tags")
    .update({ outcome, outcome_at: new Date().toISOString() })
    .eq("id", id);

  revalidatePath("/admin/parking/tags");
}
