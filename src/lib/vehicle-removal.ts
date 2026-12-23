/**
 * Taking a vehicle off a home's parking record, with a note of what went.
 *
 * Three places remove a vehicle — the resident's parking page, the account
 * page, and the office board — and until now none of them left any trace at
 * all. That is fine right up to the first time somebody asks why a home's
 * count changed, and then it is a dead end: the row is gone, nothing says who
 * removed it or what it was, and the only way to reconstruct the evening is to
 * read the outgoing email log and do arithmetic.
 *
 * It matters more here than for most records because the parking count is
 * enforced. A vehicle that disappears from the record before a tow, or after
 * one, is exactly the fact somebody will want shown, and "we think there were
 * three" is not a thing to say in front of a magistrate.
 *
 * The log entry is office-side only; residents read maintenance threads, not
 * the unit log.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { todayDenver } from "@/lib/dates";
import { VEHICLE_FIELDS, describeVehicle, plateStatus, toVehicle } from "@/lib/parking";

type Row = Parameters<typeof toVehicle>[0] & { unit_id: string | null; profile_id: string | null };

export type Remover = {
  id: string;
  /** Shown in the log, so a name beats a UUID. */
  name: string | null;
  /** The office removed it, rather than the household. */
  office: boolean;
};

/**
 * Delete a vehicle and write what was deleted into its home's log.
 *
 * The delete runs on the caller's own client so row-level security still
 * decides whether it is allowed — this helper must never become a way around
 * it. Nothing is logged unless a row actually came back deleted, so a refused
 * delete cannot leave a note claiming otherwise.
 */
export async function removeVehicleAndLog(
  db: SupabaseClient,
  id: string,
  actor: Remover
): Promise<void> {
  const admin = createAdminClient() as unknown as SupabaseClient;

  // Read it first: once the delete lands there is nothing left to describe.
  const { data: before } = await admin
    .from("vehicles")
    .select(`unit_id, profile_id, ${VEHICLE_FIELDS}`)
    .eq("id", id)
    .maybeSingle<Row>();

  const { data: deleted } = await db.from("vehicles").delete().eq("id", id).select("id");
  if (!deleted || deleted.length === 0) return;

  // A vehicle attached to a person but no home has no log to go in. Rare, and
  // not worth inventing a place for.
  if (!before?.unit_id) return;

  const v = toVehicle(before);
  const today = todayDenver();
  const status = plateStatus(v, today);
  const by = actor.name?.trim() || (actor.office ? "the office" : "a resident");

  const lines = [
    "Vehicle removed from the home's parking record.",
    "",
    `  ${describeVehicle(v)}`,
    `  Tag expiry: ${v.plateExpires ?? "never recorded"}${
      status === "expired" ? " (expired)" : ""
    }`,
  ];
  if (!v.plate?.trim()) {
    lines.push("  No plate was ever recorded against this row.");
  }
  if (v.notes?.trim()) lines.push(`  Note on the record: ${v.notes.trim()}`);
  lines.push(
    "",
    `Removed by ${by} — ${actor.office ? "office" : "the household, from the resident portal"}.`,
    `Originally entered by ${before.profile_id ? "the household" : "the office"}.`,
    "",
    "Recorded automatically so the home's vehicle count can be explained after " +
      "the fact. Removing a vehicle is not itself a problem — a car gets sold, or " +
      "the same car was on the record twice.",
  );

  await admin.from("unit_log_entries").insert({
    unit_id: before.unit_id,
    kind: "note",
    performed_on: today,
    author_id: actor.id,
    body: lines.join("\n"),
  });
}
