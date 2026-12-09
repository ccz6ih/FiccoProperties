/**
 * Build a Demand for Compliance (pay-or-quit) from a unit's live balances.
 *
 * This lives here rather than beside the delinquency actions because two
 * different documents now need the same numbers: the companion letter the app
 * prints, and the Colorado JDF 99 A form that is the operative notice. Computed
 * separately they could disagree on an amount or a date, and a demand that
 * contradicts itself is one the tenant gets dismissed — their answer form has a
 * pre-printed box for a wrong cure period.
 *
 * So: one function, returning the notice row AND the structured facts the court
 * form needs, from a single read of the account.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildNotice } from "@/lib/notice-template";
import { getLateHistory } from "@/lib/late-history";
import { formatDate } from "@/lib/format";
import { todayDenver, addDaysIso } from "@/lib/dates";

/**
 * Days to cure a regular residential pay-or-quit. C.R.S. 13-40-104(1)(d) and
 * the figure JDF 99 A's own table gives for a residential agreement.
 */
export const PAY_OR_QUIT_CURE_DAYS = 10;

/** Shared by the other notice builders (lease violation, no-fault, …). */
export type UnitInfo = {
  label: string;
  properties: {
    name: string | null;
    address_line1: string | null;
    city: string | null;
    postal_code: string | null;
  } | null;
};

export type OccInfo = {
  tenant_name: string | null;
  occupant_profile_id: string | null;
  rent_cents: number | null;
  profiles: { full_name: string | null } | null;
};

/** Everything the JDF 99 A form needs, from the same read as the letter. */
export type DemandFacts = {
  tenantName: string;
  homeLabel: string;
  /** Street line for the form's "address of the property" box. */
  streetAddress: string;
  city: string;
  county: string;
  monthlyRentCents: number;
  pastDueCents: number;
  lateFeeCents: number;
  /** "Nov 1, 2026, Dec 1, 2026" — the months not paid. */
  missedDates: string;
  cureIso: string;
  demandDateIso: string;
  servedDemandCount: number;
};

export type DemandDraft = {
  row: {
    resident_id: string | null;
    unit_id: string;
    type: "pay_or_quit";
    title: string;
    body: string;
    amount_cents: number;
    cure_by: string;
    cure_days: number;
    status: "draft";
    created_by: string;
  };
  facts: DemandFacts;
};

/**
 * Assemble a demand for one unit's overdue rent, or null when nothing is past
 * due. `now` dates the document and `cureDays` sets the period — both are
 * passed in so the same builder can re-date a draft at print time instead of
 * leaving it stamped with the day it was first created.
 */
export async function buildDemandForUnit(
  db: SupabaseClient,
  unitId: string,
  createdBy: string,
  now: Date,
  cureDays: number = PAY_OR_QUIT_CURE_DAYS
): Promise<DemandDraft | null> {
  const todayIso = todayDenver(now);

  const [{ data: unit }, { data: occ }, { data: charges }, { data: demands }, lateHistory] =
    await Promise.all([
      db
        .from("units")
        .select("label, properties(name, address_line1, city, postal_code)")
        .eq("id", unitId)
        .maybeSingle<UnitInfo>(),
      db
        .from("unit_occupancy")
        .select("tenant_name, occupant_profile_id, rent_cents, profiles:occupant_profile_id(full_name)")
        .eq("unit_id", unitId)
        .maybeSingle<OccInfo>(),
      db
        .from("charges")
        .select("amount_cents, due_date, status, description")
        .eq("unit_id", unitId)
        .in("status", ["open", "past_due"])
        .returns<{ amount_cents: number; due_date: string | null; status: string; description: string | null }[]>(),
      // Demands already served here. A repeat offender should be reading their
      // own record on the notice, not hearing "you've done this before" as an
      // assertion they can shrug off.
      db
        .from("notices")
        .select("served_at")
        .eq("unit_id", unitId)
        .eq("type", "pay_or_quit")
        .not("served_at", "is", null)
        .order("served_at", { ascending: true })
        .returns<{ served_at: string | null }[]>(),
      getLateHistory(db, unitId),
    ]);

  const servedDemands = (demands ?? []).filter((d) => d.served_at);
  const demandDates = servedDemands
    .map((d) => (d.served_at ? formatDate(d.served_at) : null))
    .filter(Boolean)
    .join("; ");

  // RENT ONLY. Colorado (C.R.S. 38-12-105) bars eviction over late fees, so a
  // pay-or-quit must be curable by paying the rent alone — fees stay on the
  // account but never in the demand.
  const overdue = (charges ?? []).filter(
    (c) =>
      c.due_date &&
      c.due_date < todayIso &&
      !(c.description ?? "").toLowerCase().includes("late fee")
  );
  if (overdue.length === 0) return null;

  // Late fees still outstanding — shown on the notice as information so the
  // tenant can see their whole balance, never added to what's demanded.
  const lateFeeCents = (charges ?? [])
    .filter((c) => (c.description ?? "").toLowerCase().includes("late fee"))
    .reduce((s, c) => s + c.amount_cents, 0);

  const pastDueCents = overdue.reduce((s, c) => s + c.amount_cents, 0);
  const missedDates = overdue
    .map((c) => (c.due_date ? formatDate(c.due_date) : null))
    .filter(Boolean)
    .join(", ");

  const p = unit?.properties ?? null;
  const homeLabel = [p?.name, unit?.label].filter(Boolean).join(" — ");
  const fullAddress = [p?.address_line1, unit?.label].filter(Boolean).join(", ") || homeLabel;

  const cureIso = addDaysIso(todayIso, cureDays);
  const tenantName = occ?.tenant_name ?? occ?.profiles?.full_name ?? "Resident";

  const { title, body } = buildNotice("pay_or_quit", {
    tenantName,
    homeLabel,
    fullAddress,
    city: p?.city,
    county: "Jefferson",
    amount: pastDueCents / 100,
    lateFees: lateFeeCents / 100,
    monthlyRent: (occ?.rent_cents ?? 0) / 100,
    missedDates,
    lateHistory,
    demandCount: servedDemands.length,
    demandDates,
    cureBy: formatDate(cureIso),
    today: formatDate(todayIso),
  });

  return {
    row: {
      resident_id: occ?.occupant_profile_id ?? null,
      unit_id: unitId,
      type: "pay_or_quit",
      title,
      body,
      amount_cents: pastDueCents,
      cure_by: cureIso,
      cure_days: cureDays,
      status: "draft",
      created_by: createdBy,
    },
    facts: {
      tenantName,
      homeLabel,
      streetAddress: fullAddress,
      city: p?.city ?? "Wheat Ridge",
      county: "Jefferson",
      monthlyRentCents: occ?.rent_cents ?? 0,
      pastDueCents,
      lateFeeCents,
      missedDates,
      cureIso,
      demandDateIso: todayIso,
      servedDemandCount: servedDemands.length,
    },
  };
}

/**
 * Units that already have an open (draft or served) pay-or-quit, so nothing
 * creates a second demand for the same delinquency cycle. Two demands for one
 * home with different cure dates is a gift to the other side.
 */
export async function unitsWithActiveDemand(db: SupabaseClient): Promise<Set<string>> {
  const { data } = await db
    .from("notices")
    .select("unit_id")
    .eq("type", "pay_or_quit")
    .in("status", ["draft", "served"])
    .returns<{ unit_id: string | null }[]>();
  return new Set((data ?? []).map((n) => n.unit_id).filter(Boolean) as string[]);
}
