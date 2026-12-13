"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getResidentUnitId } from "@/lib/occupancy";
import { saveNoticeToVacate } from "@/lib/notice-to-vacate";
import { todayDenver } from "@/lib/dates";
import { formatDate } from "@/lib/format";

export type GiveNoticeState = { ok: boolean; error?: string; notice?: string };

/**
 * A resident gives their own notice to vacate.
 *
 * Until now there was no way for them to: the notice form was staff-only, so
 * every departure arrived as a letter, a text or a conversation that someone
 * then had to remember to key in. This is the same recording path the office
 * uses — the owners get the same email, the home gets the same history line.
 *
 * The home is resolved from the signed-in session, never taken from the form,
 * so a resident can only ever give notice on their own tenancy.
 */
export async function giveNotice(
  _prev: GiveNoticeState,
  form: FormData
): Promise<GiveNoticeState> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Your session expired. Please sign in again." };

  const unitId = await getResidentUnitId(user.id);
  if (!unitId) {
    return {
      ok: false,
      error: "No home is on file for your account yet — please call the office.",
    };
  }

  // Giving notice ends a tenancy. Worth one deliberate tick rather than a
  // mis-click on a date field.
  if (form.get("confirm") !== "on") {
    return { ok: false, error: "Please tick the box to confirm this is your notice." };
  }

  const result = await saveNoticeToVacate({
    unitId,
    // Notice is given today, on the clock at the property.
    givenOn: todayDenver(),
    leavingOn: (form.get("move_out_on") as string)?.trim(),
    reason: (form.get("reason") as string) ?? null,
    forwarding: (form.get("forwarding_address") as string) ?? null,
    actorId: user.id,
    source: "resident",
  });
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath("/portal/notice");
  revalidatePath("/portal/move-out");
  revalidatePath("/portal/tenancy");
  revalidatePath(`/admin/units/${unitId}`);
  revalidatePath("/admin");

  return {
    ok: true,
    notice: `Thank you — your notice is on file. We have you out on ${formatDate(
      result.leavingOn
    )}.`,
  };
}
