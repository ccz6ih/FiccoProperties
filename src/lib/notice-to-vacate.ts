/**
 * Recording a notice to vacate — the one copy of it.
 *
 * Two places now take a notice: the office, on the home's page, and the
 * resident themselves, in the portal. They have to do exactly the same things —
 * save the same fields, leave the same line in the home's history, send the
 * owners the same email — or the record ends up depending on who happened to
 * type it. So both call this.
 *
 * Lives in lib rather than beside either action because a "use server" file may
 * only export async functions, and this module exports its types too.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { notifyOwnersOfNotice } from "@/lib/notice-email";
import { daysBetweenIso } from "@/lib/dates";
import { formatDate } from "@/lib/format";

export type NoticeInput = {
  unitId: string;
  /** The day they told us, YYYY-MM-DD. */
  givenOn: string;
  /** The day they say they will be out, YYYY-MM-DD. */
  leavingOn: string;
  /** Their reason, in their own words. Stored verbatim. */
  reason: string | null;
  /**
   * Where the deposit should be mailed. Left null when not supplied — an
   * address already on file is never cleared by a notice that omits one.
   */
  forwarding: string | null;
  /** Whose name goes on the history line. */
  actorId: string | null;
  source: "resident" | "office";
};

export type NoticeResult =
  | { ok: true; home: string; days: number; leavingOn: string }
  | { ok: false; error: string };

const ISO = /^\d{4}-\d{2}-\d{2}$/;

type OccRow = {
  occupant_profile_id: string | null;
  tenant_name: string | null;
  rent_cents: number | null;
  deposit_cents: number | null;
  move_in_date: string | null;
  forwarding_address: string | null;
};

/**
 * Save a notice, log it, and tell the owners.
 *
 * The email is best-effort and deliberately last: the notice is on the books
 * before it is attempted, so a mail outage loses the message and not the fact.
 */
export async function saveNoticeToVacate(input: NoticeInput): Promise<NoticeResult> {
  const { unitId, givenOn, leavingOn, source } = input;

  if (!unitId) return { ok: false, error: "Which home?" };
  if (!ISO.test(givenOn)) return { ok: false, error: "When was notice given?" };
  if (!ISO.test(leavingOn)) {
    return {
      ok: false,
      error:
        source === "resident"
          ? "Please tell us the date you'll be out."
          : "When are they leaving?",
    };
  }
  if (leavingOn < givenOn) {
    return {
      ok: false,
      error:
        source === "resident"
          ? "That date is in the past. Please pick the day you'll be out."
          : "They can't be leaving before they gave notice.",
    };
  }

  const reason = input.reason?.trim() || null;
  const forwarding = input.forwarding?.trim() || null;

  const db = createAdminClient() as unknown as SupabaseClient;
  const { data: occ } = await db
    .from("unit_occupancy")
    .select(
      "occupant_profile_id, tenant_name, rent_cents, deposit_cents, move_in_date, forwarding_address"
    )
    .eq("unit_id", unitId)
    .maybeSingle<OccRow>();
  if (!occ) return { ok: false, error: "No tenancy is on file for this home." };

  const { error } = await db
    .from("unit_occupancy")
    .update({
      notice_given_on: givenOn,
      notice_move_out_on: leavingOn,
      notice_reason: reason,
      // Only write an address when one was given. A notice without one must not
      // erase the address a previous notice or the portal already captured.
      ...(forwarding ? { forwarding_address: forwarding } : {}),
    })
    .eq("unit_id", unitId);
  if (error) return { ok: false, error: "Could not save that. Please try again." };

  const { data: unit } = await db
    .from("units")
    .select("label, properties(name)")
    .eq("id", unitId)
    .maybeSingle<{ label: string; properties: { name: string | null } | null }>();
  const home = unit
    ? `${unit.properties?.name ? `${unit.properties.name} · ` : ""}${unit.label}`
    : "a home";

  const days = daysBetweenIso(givenOn, leavingOn);

  // A line in the home's own history, dated the day notice was given rather
  // than the day it was typed — the two are not always the same.
  await db.from("unit_log_entries").insert({
    unit_id: unitId,
    resident_id: occ.occupant_profile_id,
    kind: "tenancy",
    body: [
      `Notice to vacate — ${occ.tenant_name ?? "the resident"} is leaving ${formatDate(
        leavingOn
      )} (${days} day${days === 1 ? "" : "s"}' notice).`,
      source === "resident" ? "Given by the resident in the portal." : null,
      reason ? `In their words: "${reason}"` : null,
      forwarding ? `Forwarding address: ${forwarding}` : null,
    ]
      .filter(Boolean)
      .join(" "),
    performed_on: givenOn,
    author_id: input.actorId,
  });

  try {
    await notifyOwnersOfNotice({
      unitId,
      home,
      tenantName: occ.tenant_name ?? "The resident",
      moveInDate: occ.move_in_date,
      givenOn,
      leavingOn,
      rentCents: occ.rent_cents,
      depositCents: occ.deposit_cents,
      reason,
      forwardingAddress: forwarding ?? occ.forwarding_address,
      source,
    });
  } catch {
    /* the notice is recorded; the email is best-effort */
  }

  return { ok: true, home, days, leavingOn };
}
