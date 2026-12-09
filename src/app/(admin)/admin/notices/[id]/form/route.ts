/**
 * The operative notice, as the court's own form.
 *
 * Downloading it is the moment the paper becomes real, so this is also where
 * the dates are fixed: an unserved demand is rebuilt from today's balances and
 * re-dated before it renders, then stamped `printed_at`. That removes the trap
 * in the old flow, where a draft kept the cure date it was built with — print a
 * three-week-old draft and the tenant was told to cure by a date already gone.
 *
 * A notice that has already been served is a legal record and is reproduced
 * exactly as served, service boxes and all, never re-dated.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, isStaff } from "@/lib/auth";
import { fillJdf99a, usDate, type ServiceMethod } from "@/lib/jdf";
import { buildDemandForUnit, PAY_OR_QUIT_CURE_DAYS } from "@/lib/demand";
import { appendCompanionLetter } from "@/lib/notice-letter";
import { todayDenver } from "@/lib/dates";
import { formatDate } from "@/lib/format";

export const dynamic = "force-dynamic";

type NoticeRow = {
  id: string;
  unit_id: string | null;
  type: string;
  status: string;
  cure_by: string | null;
  cure_days: number | null;
  served_at: string | null;
  served_method: string | null;
  amount_cents: number | null;
  units: { label: string; properties: { name: string | null } | null } | null;
};

/**
 * How the notice was served, in the form's terms. Colorado completes service by
 * personal delivery or by posting (C.R.S. 13-40-108); email, post and the
 * portal are courtesy copies, so they leave the form's service box blank for
 * whoever actually serves it to complete by hand.
 */
function serviceMethodFor(method: string | null): ServiceMethod | null {
  if (method === "hand") return "personal";
  if (method === "posted") return "posting";
  return null;
}

function slug(s: string): string {
  return s.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const { profile } = await requireProfile(`/admin/notices/${id}`);
  if (!isStaff(profile)) {
    return new Response("Staff only.", { status: 403 });
  }

  const supabase = await createClient();
  const db = supabase as unknown as SupabaseClient;

  const { data: notice } = await db
    .from("notices")
    .select(
      "id, unit_id, type, status, cure_by, cure_days, served_at, served_method, amount_cents, units:unit_id(label, properties(name))"
    )
    .eq("id", id)
    .maybeSingle<NoticeRow>();

  if (!notice) return new Response("Notice not found.", { status: 404 });
  if (notice.type !== "pay_or_quit") {
    return new Response(
      "The official JDF 99A form covers pay-or-quit demands. Print this notice from its own page instead.",
      { status: 400 }
    );
  }
  if (!notice.unit_id) {
    return new Response("This notice isn't linked to a home, so the form can't be filled.", {
      status: 400,
    });
  }

  const cureDays = notice.cure_days ?? PAY_OR_QUIT_CURE_DAYS;
  const alreadyServed = !!notice.served_at;

  let cureIso: string;
  let demandDateIso: string;
  let tenantName: string;
  let streetAddress: string;
  let city: string;
  let county: string;
  let rentAmountCents: number;
  let dueAmountCents: number;
  let missedDates: string;

  // Rebuild an unserved demand from today's account so the paper is right by
  // construction: current balance, today's date, a full cure period.
  const rebuilt = alreadyServed
    ? null
    : await buildDemandForUnit(db, notice.unit_id, profile!.id, new Date(), cureDays);

  if (rebuilt) {
    ({ tenantName, streetAddress, city, county, missedDates, cureIso, demandDateIso } =
      rebuilt.facts);
    rentAmountCents = rebuilt.facts.monthlyRentCents;
    dueAmountCents = rebuilt.facts.pastDueCents;

    // Persist the dates that are now on the paper, and note it was printed.
    await db
      .from("notices")
      .update({
        title: rebuilt.row.title,
        body: rebuilt.row.body,
        amount_cents: rebuilt.row.amount_cents,
        cure_by: cureIso,
        cure_days: cureDays,
        printed_at: new Date().toISOString(),
      })
      .eq("id", id);
  } else {
    // Served, or nothing overdue any more. Reproduce what's on record rather
    // than inventing fresh figures for a document that may already be filed.
    const { data: occ } = await db
      .from("unit_occupancy")
      .select("tenant_name, rent_cents, profiles:occupant_profile_id(full_name)")
      .eq("unit_id", notice.unit_id)
      .maybeSingle<{
        tenant_name: string | null;
        rent_cents: number | null;
        profiles: { full_name: string | null } | null;
      }>();
    const { data: unit } = await db
      .from("units")
      .select("label, properties(name, address_line1, city)")
      .eq("id", notice.unit_id)
      .maybeSingle<{
        label: string;
        properties: { name: string | null; address_line1: string | null; city: string | null } | null;
      }>();

    tenantName = occ?.tenant_name ?? occ?.profiles?.full_name ?? "Resident";
    streetAddress =
      [unit?.properties?.address_line1, unit?.label].filter(Boolean).join(", ") ||
      unit?.label ||
      "";
    city = unit?.properties?.city ?? "Wheat Ridge";
    county = "Jefferson";
    rentAmountCents = occ?.rent_cents ?? 0;
    dueAmountCents = notice.amount_cents ?? 0;
    missedDates = "";
    cureIso = notice.cure_by ?? todayDenver();
    demandDateIso = notice.served_at ?? todayDenver();

    if (!alreadyServed) {
      await db.from("notices").update({ printed_at: new Date().toISOString() }).eq("id", id);
    }
  }

  const usd = (cents: number) =>
    (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

  const pdf = await fillJdf99a({
    tenantName,
    andOtherOccupants: true,
    agreementType: "residential",
    rentDue: usd(dueAmountCents),
    missedPaymentDates: missedDates || null,
    streetAddress,
    city,
    county,
    rentAmount: usd(rentAmountCents),
    rentPer: "Month",
    cureDate: usDate(cureIso),
    cureTime: "11:59",
    cureMeridiem: "PM",
    // Craig signs for Ficco Brothers, the landlord of record.
    signerRole: "agent",
    signedDate: usDate(demandDateIso),
    // Blank until it's actually served, then reproduced as recorded.
    dateServed: alreadyServed ? usDate(notice.served_at) : null,
    serviceMethod: alreadyServed ? serviceMethodFor(notice.served_method) : null,
  });

  // The companion letter travels with the form, in the same print job.
  const { data: text } = await db
    .from("notices")
    .select("title, body")
    .eq("id", id)
    .maybeSingle<{ title: string; body: string }>();

  const homeLabel =
    [notice.units?.properties?.name, notice.units?.label].filter(Boolean).join(" · ") || null;

  const withLetter = text
    ? await appendCompanionLetter(pdf, {
        title: text.title,
        body: text.body,
        homeLabel,
        recipientName: tenantName,
        dateLabel: formatDate(demandDateIso),
      })
    : pdf;

  const home = slug(
    [notice.units?.properties?.name, notice.units?.label].filter(Boolean).join("-") || "home"
  );
  const filename = `Demand-JDF99A-${home}-${demandDateIso}.pdf`;

  return new Response(Buffer.from(withLetter), {
    headers: {
      "Content-Type": "application/pdf",
      // inline so it opens in the browser's viewer, ready to hit print
      "Content-Disposition": `inline; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
