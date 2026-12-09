/**
 * The 8th-of-the-month demand run.
 *
 * Rent is due on the 1st and the lease allows seven days' grace, so the 8th is
 * the first morning a pay-or-quit is honestly available — which is also the day
 * it was being done by hand, when it got done at all.
 *
 * It builds the drafts and then tells a person to go and print them. It
 * deliberately does NOT send anything to a tenant: in Colorado a demand is
 * served by handing it over or posting it on the door (C.R.S. 13-40-108), and
 * an email landing before the paper does is just a warning shot that starts no
 * clock. The deadline is counted from the day the form is printed, so these
 * drafts carry no date a tenant could rely on until that happens.
 */
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendNotification, notificationHtml } from "@/lib/email";
import { buildDemandForUnit, unitsWithActiveDemand } from "@/lib/demand";
import { todayDenver } from "@/lib/dates";
import { formatCents } from "@/lib/format";

export const dynamic = "force-dynamic";

const APP = "https://38thaveproperties.com";

/** The day of the month the run is meant to happen — rent day + 7 days' grace. */
const DEMAND_DAY = 8;

type ChargeRow = { unit_id: string | null; due_date: string | null; status: string };

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const url = new URL(req.url);
  const key = url.searchParams.get("key");
  const authed =
    !secret ||
    req.headers.get("authorization") === `Bearer ${secret}` ||
    key === secret;
  if (!authed) return new NextResponse("Unauthorized", { status: 401 });

  const force = url.searchParams.get("force") === "1";
  const dry = url.searchParams.get("dry") === "1";

  const today = todayDenver();
  const dayOfMonth = Number(today.slice(8, 10));
  if (!force && dayOfMonth !== DEMAND_DAY) {
    return NextResponse.json({ ok: true, skipped: `not the ${DEMAND_DAY}th`, today });
  }

  const db = createAdminClient() as unknown as SupabaseClient;

  // Units carrying a past-due charge. Late fees are excluded inside the
  // builder — a demand has to be curable by paying the rent alone.
  const { data: charges } = await db
    .from("charges")
    .select("unit_id, due_date, status")
    .in("status", ["open", "past_due"])
    .returns<ChargeRow[]>();

  const overdueUnits = [
    ...new Set(
      (charges ?? [])
        .filter((c) => c.unit_id && c.due_date && c.due_date < today)
        .map((c) => c.unit_id as string)
    ),
  ];

  const alreadyDemanded = await unitsWithActiveDemand(db);
  const targets = overdueUnits.filter((u) => !alreadyDemanded.has(u));

  // The run's author is the owner account, since nobody clicked anything.
  const { data: owner } = await db
    .from("profiles")
    .select("id")
    .eq("role", "owner")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle<{ id: string }>();

  const built = await Promise.all(
    targets.map((u) => buildDemandForUnit(db, u, owner?.id ?? "", new Date()))
  );
  const drafts = built.filter((d) => d !== null);

  if (!dry && drafts.length > 0) {
    await db
      .from("notices")
      .insert(drafts.map((d) => ({ ...d.row, auto_created: true })));
  }

  // Everything still waiting on a person — this run's drafts plus anything
  // from before that never went out. The nag is the point.
  const { data: waiting } = await db
    .from("notices")
    .select("id, cure_by, created_at, printed_at, amount_cents, units:unit_id(label, properties(name))")
    .eq("type", "pay_or_quit")
    .eq("status", "draft")
    .is("served_at", null)
    .returns<
      {
        id: string;
        cure_by: string | null;
        created_at: string;
        printed_at: string | null;
        amount_cents: number | null;
        units: { label: string; properties: { name: string | null } | null } | null;
      }[]
    >();

  const home = (u: { label: string; properties: { name: string | null } | null } | null) =>
    u ? [u.properties?.name, u.label].filter(Boolean).join(" · ") : "—";

  const rows: [string, string][] = (waiting ?? []).map((n) => [
    home(n.units),
    `${formatCents(n.amount_cents)} — ${
      n.printed_at ? "printed, not yet served" : "not printed yet"
    }`,
  ]);

  if (!dry && (waiting ?? []).length > 0) {
    await sendNotification({
      subject: `${(waiting ?? []).length} demand${
        (waiting ?? []).length === 1 ? "" : "s"
      } to print and serve`,
      html: notificationHtml(
        drafts.length > 0
          ? `${drafts.length} new demand${drafts.length === 1 ? "" : "s"} ready`
          : "Demands still waiting to go out",
        [
          ...rows,
          [
            "What to do",
            "Open each one and press “Print the official form”. That re-dates it from today and gives the full 10 days. Sign it, post it on the door or hand it over, then record service — the clock only starts then.",
          ],
          ["Open them", `${APP}/admin/notices`],
        ]
      ),
    });
  }

  return NextResponse.json({
    ok: true,
    today,
    dry,
    overdueUnits: overdueUnits.length,
    skippedAlreadyDemanded: overdueUnits.length - targets.length,
    created: dry ? 0 : drafts.length,
    waitingToServe: (waiting ?? []).length,
  });
}
