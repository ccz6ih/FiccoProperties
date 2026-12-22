/**
 * Issues the resident's own proof-of-residency letter as a PDF.
 *
 * The home is resolved from the signed-in account, never from the request, so
 * there is no parameter to tamper with: you can only ever produce a letter for
 * the home you live in.
 *
 * Every issue is logged to the unit. That matters more than it looks — if a
 * letter with our letterhead ever turns up somewhere it shouldn't, the log is
 * the only way to tell whether it came from us, and the reference on the paper
 * is what ties it back to this row.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireProfile } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { getResidentUnitId } from "@/lib/occupancy";
import { todayDenver, addDaysIso } from "@/lib/dates";
import { formatDate } from "@/lib/format";
import {
  buildResidencyLetter,
  makeResidencyReference,
  RESIDENCY_LETTER_DAYS,
} from "@/lib/residency-letter";

export const dynamic = "force-dynamic";

type UnitRow = {
  label: string;
  properties: {
    name: string | null;
    address_line1: string | null;
    city: string | null;
    state: string | null;
    postal_code: string | null;
  } | null;
};

type OccRow = {
  tenant_name: string | null;
  move_in_date: string | null;
  move_out_date: string | null;
  rent_cents: number | null;
  occupant_profile_id: string | null;
};

function slug(s: string): string {
  return s.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export async function GET(req: Request) {
  const { user } = await requireProfile("/portal/residency");

  const unitId = await getResidentUnitId(user.id);
  if (!unitId) {
    return new Response(
      "We don't have a current home on file for your account, so we can't issue this letter. Please call the office on (720) 527-2596.",
      { status: 403 }
    );
  }

  const admin = createAdminClient() as unknown as SupabaseClient;

  const [{ data: unit }, { data: occ }, { data: profile }] = await Promise.all([
    admin
      .from("units")
      .select("label, properties(name, address_line1, city, state, postal_code)")
      .eq("id", unitId)
      .maybeSingle<UnitRow>(),
    admin
      .from("unit_occupancy")
      .select(
        "tenant_name, move_in_date, move_out_date, rent_cents, occupant_profile_id"
      )
      .eq("unit_id", unitId)
      .maybeSingle<OccRow>(),
    admin
      .from("profiles")
      .select("full_name")
      .eq("id", user.id)
      .maybeSingle<{ full_name: string | null }>(),
  ]);

  if (!unit) {
    return new Response("We couldn't find your home on file.", { status: 404 });
  }

  const today = todayDenver();

  // A letter saying "current resident" must not be issuable by someone who has
  // already gone. Someone who has given notice but not yet left is still here,
  // so only a move-out date in the past closes this off.
  if (occ?.move_out_date && occ.move_out_date < today) {
    return new Response(
      "Our records show this tenancy has ended, so we can't issue a current-residency letter. For a letter confirming when you lived here, call the office on (720) 527-2596.",
      { status: 403 }
    );
  }

  // The tenancy name is the household as the lease records it; an individual
  // account's own name is the better answer when it is on file, because the
  // agency is checking that person.
  const residentName =
    profile?.full_name?.trim() || occ?.tenant_name?.trim() || "Resident";

  const p = unit.properties;
  const streetAddress =
    [p?.address_line1, unit.label].filter(Boolean).join(", ") || unit.label;
  const cityStateZip =
    [p?.city, [p?.state, p?.postal_code].filter(Boolean).join(" ")]
      .filter(Boolean)
      .join(", ") || "Wheat Ridge, CO 80033";

  const includeRent = new URL(req.url).searchParams.get("rent") === "1";
  const reference = makeResidencyReference(today);

  const pdf = await buildResidencyLetter({
    residentName,
    streetAddress,
    cityStateZip,
    since: occ?.move_in_date ?? null,
    rentCents: includeRent ? occ?.rent_cents ?? null : null,
    reference,
    issuedIso: today,
  });

  // Logged so a reference read down the phone can be matched to a real issue.
  await admin.from("unit_log_entries").insert({
    unit_id: unitId,
    resident_id: user.id,
    kind: "tenancy",
    performed_on: today,
    author_id: user.id,
    body:
      `Proof-of-residency letter issued from the resident portal.\n` +
      `Reference: ${reference}\n` +
      `Named: ${residentName}\n` +
      `Monthly rent shown on the letter: ${includeRent ? "yes" : "no"}\n` +
      `Valid through ${formatDate(addDaysIso(today, RESIDENCY_LETTER_DAYS))}.\n` +
      `Issued by the resident, not by the office. If someone calls to verify ` +
      `this reference, confirm only that it was issued by us — do not add ` +
      `anything that is not already printed on the letter.`,
  });

  const home = slug([p?.name, unit.label].filter(Boolean).join("-") || "home");
  const filename = `Proof-of-Residency-${home}-${today}.pdf`;

  return new Response(Buffer.from(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
