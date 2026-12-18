import Link from "next/link";
import { notFound } from "next/navigation";
import { Card } from "@/components/ui";
import { PageHeader, StatusPill, EmptyState } from "@/components/dashboard-ui";
import { MakereadyStartForm } from "@/components/makeready-start-form";
import { LogWorkForm } from "@/components/log-work-form";
import { RentHistory } from "@/components/rent-history";
import { PastResidents, type PastTenancy } from "@/components/past-residents";
import { NoticeToVacateForm } from "@/components/notice-to-vacate-form";
import { MoveInMoneyForm } from "@/components/move-in-money-form";
import { MoveInDateForm } from "@/components/move-in-date-form";
import { prorateFirstMonth, moveInTotal } from "@/lib/prorate";
import { getRentHistory } from "@/lib/rent-history";
import { UnitPhotosManager } from "@/components/unit-photos-manager";
import { UnitLogForm } from "@/components/unit-log-form";
import {
  UnitEditForm,
  type OccupancyValues,
  type ResidentOption,
} from "@/components/unit-edit-form";
import { LeaseDocuments, type LeaseDoc } from "@/components/lease-documents";
import { UnitCostForm } from "@/components/unit-cost-form";
import { UnitCostEdit } from "@/components/unit-cost-edit";
import {
  deleteLogEntry,
  deleteUnitCost,
  linkResidentAccount,
  unlinkResidentAccount,
  sendPortalLogin,
  sendWelcomeOnboarding,
  announceNewTenant,
  clearNoticeToVacate,
  useResidentNames,
} from "@/app/(admin)/admin/units/actions";

const LEASE_BUCKET = "lease-docs";
import { formatCents, formatDate, humanize } from "@/lib/format";
import { todayDenver } from "@/lib/dates";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { CONDITION_BUCKET, listingPublicUrl } from "@/lib/unit-photos";
import type { SupabaseClient } from "@supabase/supabase-js";

type UnitRow = {
  id: string;
  label: string;
  status: string;
  bedrooms: number | null;
  bathrooms: number | null;
  sqft: number | null;
  rent_cents: number | null;
  notes: string | null;
  properties: { name: string | null; slug: string } | null;
};

type RequestRow = {
  id: string;
  title: string;
  category: string;
  status: string;
  priority: string;
  created_at: string;
  completed_at: string | null;
};

type TurnRow = {
  id: string;
  status: string;
  created_at: string;
  completed_at: string | null;
  makeready_templates: { name: string | null } | null;
};

type TemplateRow = { id: string; name: string };

type PhotoRow = {
  id: string;
  kind: string;
  path: string;
  caption: string | null;
};

type LogRow = {
  id: string;
  kind: string;
  body: string;
  performed_on: string | null;
  cost_cents: number | null;
  created_at: string;
  author: { full_name: string | null } | null;
};

type CostRow = {
  id: string;
  vendor: string | null;
  trade: string | null;
  description: string | null;
  amount_cents: number;
  hours: number | string | null;
  rate_cents: number | null;
  incurred_on: string;
  doc_path: string | null;
};

type PettyForUnitRow = {
  id: string;
  store: string | null;
  category: string | null;
  description: string | null;
  amount_cents: number;
  occurred_on: string;
};

export default async function UnitDetail({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();
  // make-ready tables aren't in the generated types yet (added in 0004).
  const db = supabase as unknown as SupabaseClient;

  const { data: unit } = await supabase
    .from("units")
    .select("id, label, status, bedrooms, bathrooms, sqft, rent_cents, notes, properties(name, slug)")
    .eq("id", id)
    .maybeSingle()
    .returns<UnitRow>();

  if (!unit) notFound();

  const [{ data: occ }, { data: residents }] = await Promise.all([
    supabase
      .from("unit_occupancy")
      .select(
        "occupant_profile_id, tenant_name, tenant_email, tenant_phone, rent_cents, lease_start_date, lease_signed_date, lease_end_date, move_in_date, assistance_programs, assistance_disclosed_at, emergency_contact_name, emergency_contact_phone, notes"
      )
      .eq("unit_id", id)
      .maybeSingle<OccupancyValues>(),
    supabase
      .from("profiles")
      .select("id, full_name, email")
      .order("full_name")
      .returns<ResidentOption[]>(),
  ]);

  // Resident accounts linked to this unit (co-tenants who each have a login).
  const { data: occupants } = await db
    .from("unit_occupants")
    .select("id, is_primary, profile_id, profiles:profile_id(full_name, email)")
    .eq("unit_id", id)
    .order("is_primary", { ascending: false })
    .returns<{
      id: string;
      is_primary: boolean;
      profile_id: string;
      profiles: { full_name: string | null; email: string | null } | null;
    }[]>();

  // Who has actually got in. An account can exist with nobody ever having been
  // told its password, and from the office that looks identical to an account
  // in use — right up until the resident says they cannot log in.
  const neverSignedIn = new Set<string>();
  try {
    const { data: authList } = await createAdminClient().auth.admin.listUsers({
      page: 1,
      perPage: 1000,
    });
    for (const u of authList?.users ?? []) {
      if (!u.last_sign_in_at) neverSignedIn.add(u.id);
    }
  } catch {
    /* the badge is a nicety; the page must render without it */
  }

  // Lease documents (private bucket) — sign each for viewing.
  const { data: leaseDocRows } = await db
    .from("lease_documents")
    .select("id, label, path, created_at, resident_id, shared_with_resident, category")
    .eq("unit_id", id)
    .order("created_at", { ascending: false })
    .returns<
      {
        id: string;
        label: string | null;
        path: string;
        created_at: string;
        resident_id: string | null;
        shared_with_resident: boolean | null;
        category: string | null;
      }[]
    >();
  const leaseAdmin = createAdminClient();
  const leaseSigned = await Promise.all(
    (leaseDocRows ?? []).map((d) =>
      leaseAdmin.storage.from(LEASE_BUCKET).createSignedUrl(d.path, 3600)
    )
  );
  const leaseDocs: LeaseDoc[] = (leaseDocRows ?? []).map((d, i) => ({
    id: d.id,
    label: d.label,
    url: leaseSigned[i]?.data?.signedUrl ?? "",
    created: d.created_at,
    shared: !!d.shared_with_resident,
    residentLinked: !!d.resident_id,
    category: d.category ?? "lease",
  }));

  // Unit costs (contractor bills) + petty-cash expenses tagged to this unit.
  const [{ data: costRows }, { data: pettyRows }] = await Promise.all([
    db
      .from("unit_costs")
      .select("id, vendor, trade, description, amount_cents, hours, rate_cents, incurred_on, doc_path")
      .eq("unit_id", id)
      .order("incurred_on", { ascending: false })
      .returns<CostRow[]>(),
    db
      .from("petty_cash_entries")
      .select("id, store, category, description, amount_cents, occurred_on")
      .eq("unit_id", id)
      .eq("kind", "expense")
      .returns<PettyForUnitRow[]>(),
  ]);
  const rentHistory = await getRentHistory(db, id);

  // Move-in money: what's due before the keys, and what's landed. Shown only
  // while a tenancy is still being set up — once they're in, the rent history
  // below is the right place to look.
  const { data: moveInRow } = await db
    .from("unit_occupancy")
    .select(
      "move_in_date, move_in_confirmed_at, rent_cents, deposit_cents, deposit_received_cents, onboarding_completed_at"
    )
    .eq("unit_id", id)
    .maybeSingle<{
      move_in_date: string | null;
      move_in_confirmed_at: string | null;
      rent_cents: number | null;
      deposit_cents: number | null;
      deposit_received_cents: number | null;
      onboarding_completed_at: string | null;
    }>();

  const proration =
    moveInRow?.move_in_date && moveInRow.rent_cents
      ? prorateFirstMonth(moveInRow.move_in_date, moveInRow.rent_cents)
      : null;
  const moveInDue = moveInTotal(
    proration,
    moveInRow?.rent_cents ?? null,
    moveInRow?.deposit_cents ?? null
  );

  let moveInRentPaid = 0;
  if (proration) {
    const { data: c } = await db
      .from("charges")
      .select("id")
      .eq("unit_id", id)
      .eq("period", proration.period)
      .neq("status", "void")
      .limit(1)
      .maybeSingle<{ id: string }>();
    if (c) {
      const { data: paid } = await db
        .from("payments")
        .select("amount_cents")
        .eq("charge_id", c.id)
        .eq("status", "succeeded")
        .returns<{ amount_cents: number }[]>();
      moveInRentPaid = (paid ?? []).reduce((s, p) => s + p.amount_cents, 0);
    }
  }
  const depositIn = moveInRow?.deposit_received_cents ?? 0;
  const moveInSettled =
    moveInDue.totalCents > 0 && moveInRentPaid + depositIn >= moveInDue.totalCents;
  // What has already been emailed for this tenancy. Answers the question that
  // follows every send — "did that go?" — without a trip to the email log.
  type SentMail = { created_at: string; status: string };
  let inviteSent: SentMail | null = null;
  let ownersTold: SentMail | null = null;
  try {
    const { data: mails } = await db
      .from("email_log")
      .select("subject, kind, status, created_at")
      .in("kind", ["onboarding_invite", "new_tenant"])
      .order("created_at", { ascending: false })
      .limit(60)
      .returns<{ subject: string; kind: string; status: string; created_at: string }[]>();
    const label = `${unit.properties?.name ? `${unit.properties.name} · ` : ""}${unit.label}`;
    for (const m of mails ?? []) {
      if (!m.subject?.includes(label)) continue;
      if (m.kind === "onboarding_invite" && !inviteSent) {
        inviteSent = { created_at: m.created_at, status: m.status };
      }
      if (m.kind === "new_tenant" && !ownersTold) {
        ownersTold = { created_at: m.created_at, status: m.status };
      }
    }
  } catch {
    /* the indicator is a nicety; never let it cost the page */
  }

  // A tenancy still being set up: the date and the money both belong here.
  const settlingIn =
    moveInRow?.onboarding_completed_at == null && Boolean(occ?.tenant_name);
  const showMoveInMoney =
    Boolean(moveInRow?.move_in_confirmed_at) &&
    moveInDue.totalCents > 0 &&
    (!moveInSettled || moveInRow?.onboarding_completed_at == null);
  const showSettlingIn = settlingIn || showMoveInMoney;

  // Any notice to vacate standing on this home. Its own query so the page
  // survives the column not being there yet.
  const { data: noticeRow } = await db
    .from("unit_occupancy")
    .select("notice_given_on, notice_move_out_on, notice_reason, forwarding_address")
    .eq("unit_id", id)
    .maybeSingle<{
      notice_given_on: string | null;
      notice_move_out_on: string | null;
      notice_reason: string | null;
      forwarding_address: string | null;
    }>();

  // Past tenancies on this home. Fetched on its own rather than joined so an
  // archive problem can never take the home's page down with it.
  const { data: pastRows } = await db
    .from("tenancy_history")
    .select(
      "id, tenant_name, tenant_email, tenant_phone, move_in_date, move_out_date, rent_cents, deposit_cents, forwarding_address, move_out_reason, notes"
    )
    .eq("unit_id", id)
    .order("move_out_date", { ascending: false })
    .returns<
      {
        id: string;
        tenant_name: string | null;
        tenant_email: string | null;
        tenant_phone: string | null;
        move_in_date: string | null;
        move_out_date: string | null;
        rent_cents: number | null;
        deposit_cents: number | null;
        forwarding_address: string | null;
        move_out_reason: string | null;
        notes: string | null;
      }[]
    >();

  const pastResidents: PastTenancy[] = (pastRows ?? []).map((r) => ({
    id: r.id,
    tenantName: r.tenant_name,
    tenantEmail: r.tenant_email,
    tenantPhone: r.tenant_phone,
    moveInDate: r.move_in_date,
    moveOutDate: r.move_out_date,
    rentCents: r.rent_cents,
    depositCents: r.deposit_cents,
    forwardingAddress: r.forwarding_address,
    moveOutReason: r.move_out_reason,
    notes: r.notes,
  }));

  const costs = costRows ?? [];
  const pettyForUnit = pettyRows ?? [];
  const costById = new Map(costs.map((c) => [c.id, c]));

  // Open tasks tagged to this unit.
  const { data: unitTaskRows } = await db
    .from("tasks")
    .select("id, title, status, priority, category, due_date, assignee:assignee_id(full_name)")
    .eq("unit_id", id)
    .neq("status", "done")
    .neq("status", "cancelled")
    .order("due_date", { ascending: true, nullsFirst: false })
    .returns<
      {
        id: string;
        title: string;
        status: string;
        priority: string;
        category: string;
        due_date: string | null;
        assignee: { full_name: string | null } | null;
      }[]
    >();
  const unitTasks = unitTaskRows ?? [];
  const todayIso2 = new Date().toISOString().slice(0, 10);

  // Completed tasks tied to this unit — folded into the maintenance history so
  // the unit keeps one timeline of everything that was done.
  const { data: doneTaskRows } = await db
    .from("tasks")
    .select("id, title, category, completed_at, created_at, assignee:assignee_id(full_name)")
    .eq("unit_id", id)
    .eq("status", "done")
    .order("completed_at", { ascending: false, nullsFirst: false })
    .limit(30)
    .returns<
      {
        id: string;
        title: string;
        category: string;
        completed_at: string | null;
        created_at: string;
        assignee: { full_name: string | null } | null;
      }[]
    >();
  const doneTasks = doneTaskRows ?? [];

  const costSigned = await Promise.all(
    costs.filter((c) => c.doc_path).map((c) =>
      leaseAdmin.storage.from("unit-cost-docs").createSignedUrl(c.doc_path!, 3600)
    )
  );
  const costDocUrl = new Map<string, string>();
  costs.filter((c) => c.doc_path).forEach((c, i) => {
    const url = costSigned[i]?.data?.signedUrl;
    if (url) costDocUrl.set(c.id, url);
  });

  const costTotal = costs.reduce((s, c) => s + c.amount_cents, 0);
  const pettyTotal = pettyForUnit.reduce((s, p) => s + p.amount_cents, 0);
  const grandTotal = costTotal + pettyTotal;
  const totalHours = costs.reduce((s, c) => s + (c.hours ? Number(c.hours) : 0), 0);

  const byTrade = new Map<string, number>();
  for (const c of costs) {
    const k = c.trade ?? "other";
    byTrade.set(k, (byTrade.get(k) ?? 0) + c.amount_cents);
  }
  for (const p of pettyForUnit) {
    const k = p.category ?? "supplies";
    byTrade.set(k, (byTrade.get(k) ?? 0) + p.amount_cents);
  }
  const tradeRows = [...byTrade.entries()].sort((a, b) => b[1] - a[1]);

  const costLines = [
    ...costs.map((c) => ({
      type: "bill" as const,
      id: c.id,
      date: c.incurred_on,
      title: c.vendor ?? (c.trade ? c.trade : "Contractor cost"),
      sub: [c.trade, c.description, c.hours ? `${Number(c.hours)} hrs` : null]
        .filter(Boolean)
        .join(" · "),
      amount: c.amount_cents,
    })),
    ...pettyForUnit.map((p) => ({
      type: "petty" as const,
      id: p.id,
      date: p.occurred_on,
      title: p.store ?? "Petty cash",
      sub: [p.category, p.description].filter(Boolean).join(" · "),
      amount: p.amount_cents,
    })),
  ].sort((a, b) => b.date.localeCompare(a.date));

  const [{ data: requests }, { data: turns }, { data: templates }] = await Promise.all([
    supabase
      .from("maintenance_requests")
      .select("id, title, category, status, priority, created_at, completed_at")
      .eq("unit_id", id)
      .order("created_at", { ascending: false })
      .returns<RequestRow[]>(),
    db
      .from("makeready_turns")
      .select("id, status, created_at, completed_at, makeready_templates(name)")
      .eq("unit_id", id)
      .order("created_at", { ascending: false })
      .returns<TurnRow[]>(),
    db
      .from("makeready_templates")
      .select("id, name")
      .order("name", { ascending: true })
      .returns<TemplateRow[]>(),
  ]);

  // Written agreements still waiting on a deadline — shown with the tenant so a
  // promise made at the door isn't only findable from the Agreements list.
  const { data: openAgreements } = await db
    .from("agreements")
    .select("id, title, deadline")
    .eq("unit_id", id)
    .is("outcome", null)
    .is("cancelled_at", null)
    .order("deadline", { ascending: true })
    .returns<{ id: string; title: string; deadline: string | null }[]>();

  const requestList = requests ?? [];
  const turnList = turns ?? [];
  const templateList = templates ?? [];
  const activeTurn = turnList.find((t) => t.status !== "complete");

  const { data: logEntries } = await db
    .from("unit_log_entries")
    .select("id, kind, body, performed_on, cost_cents, created_at, author:author_id(full_name)")
    .eq("unit_id", id)
    .order("created_at", { ascending: false })
    .returns<LogRow[]>();
  const logList = logEntries ?? [];

  // One combined maintenance timeline: resident/staff requests + completed tasks.
  const historyItems = [
    ...requestList.map((r) => ({
      key: `r-${r.id}`,
      date: r.status === "completed" && r.completed_at ? r.completed_at : r.created_at,
      title: r.title,
      sub: humanize(r.category),
      tag: "Request",
      status: r.status,
      priority: r.priority !== "normal" ? r.priority : null,
      href: `/admin/maintenance/${r.id}`,
    })),
    ...doneTasks.map((t) => ({
      key: `t-${t.id}`,
      date: t.completed_at ?? t.created_at,
      title: t.title,
      sub: [humanize(t.category), t.assignee?.full_name].filter(Boolean).join(" · "),
      tag: "Task",
      status: "done",
      priority: null as string | null,
      href: null as string | null,
    })),
  ].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));

  // Unit photos — staff client reads rows; URLs are resolved server-side
  // (public URL for listing, signed URL for the private condition bucket).
  const { data: photos } = await supabase
    .from("unit_photos")
    .select("id, kind, path, caption")
    .eq("unit_id", id)
    .order("sort", { ascending: true })
    .order("created_at", { ascending: true })
    .returns<PhotoRow[]>();

  const photoList = photos ?? [];
  const admin = createAdminClient();

  const listingPhotos = photoList
    .filter((p) => p.kind === "listing")
    .map((p) => ({ id: p.id, url: listingPublicUrl(p.path), caption: p.caption }));

  // Move-in (incl. legacy "condition") and move-out are private — sign their URLs.
  const privateRows = photoList.filter((p) => p.kind !== "listing");
  const signed = await Promise.all(
    privateRows.map((p) =>
      admin.storage.from(CONDITION_BUCKET).createSignedUrl(p.path, 3600)
    )
  );
  const signedByIndex = privateRows.map((p, i) => ({
    id: p.id,
    kind: p.kind,
    url: signed[i]?.data?.signedUrl ?? "",
    caption: p.caption,
  }));
  const moveInPhotos = signedByIndex.filter((p) => p.kind === "move_in" || p.kind === "condition");
  const moveOutPhotos = signedByIndex.filter((p) => p.kind === "move_out");

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title={`${unit.properties?.name ?? "Unit"} · ${unit.label}`}
        subtitle={[
          unit.bedrooms != null ? `${unit.bedrooms} bd` : null,
          unit.bathrooms != null ? `${unit.bathrooms} ba` : null,
          unit.rent_cents != null ? `${formatCents(unit.rent_cents)}/mo` : null,
        ]
          .filter(Boolean)
          .join(" · ")}
        action={<StatusPill value={unit.status} />}
      />

      <div className="space-y-6">
        <Card className="space-y-4 p-6">
          <div>
            <h2 className="font-display text-lg font-semibold text-ink">
              Tenant &amp; lease
            </h2>
            <p className="mt-1 text-sm text-ink-soft">
              Who lives here and their lease details. Click Edit to add or change a
              phone, email, dates, or rent.
            </p>
          </div>

          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <Field label="Tenant" value={occ?.tenant_name} />
            <Field
              label="Account"
              value={occ?.occupant_profile_id ? "Linked ✓" : "Records only"}
            />
            <Field label="Email" value={occ?.tenant_email} />
            <Field label="Phone" value={occ?.tenant_phone} />
            <Field
              label="Rent"
              value={occ?.rent_cents != null ? formatCents(occ.rent_cents) : null}
            />
            <Field label="Move-in" value={formatDate(occ?.move_in_date) || null} />
            <Field label="Lease start" value={formatDate(occ?.lease_start_date) || null} />
            <Field label="Lease end" value={formatDate(occ?.lease_end_date) || null} />
          </dl>

          {occ?.tenant_name && (
            <p className="mt-3 text-sm text-ink-faint">
              Moving out?{" "}
              <Link
                href={`/admin/move-out/${unit.id}`}
                className="font-medium text-pine hover:text-pine-dark"
              >
                Record the move-out
              </Link>{" "}
              — takes the home off the rent board and starts the deposit paperwork.
            </p>
          )}

          {/* The case file was only reachable from the late list, so it was
              invisible for any home that isn't currently behind. */}
          <p className="mt-1.5 text-sm text-ink-faint">
            <Link
              href={`/admin/case-file/${unit.id}`}
              className="font-medium text-pine hover:text-pine-dark"
            >
              Open the case file
            </Link>{" "}
            — printable history for this home: what&apos;s owed, notices served, late payments, and
            the full rent ledger.
          </p>

          <p className="mt-1.5 text-sm text-ink-faint">
            <Link
              href={`/admin/work?unit=${unit.id}&state=all`}
              className="font-medium text-pine hover:text-pine-dark"
            >
              Every repair and task here
            </Link>{" "}
            — maintenance and office work for this home in one list, searchable by date.
          </p>

          {(openAgreements ?? []).map((ag) => (
            <p key={ag.id} className="mt-1.5 rounded-lg bg-gold/10 px-3 py-2 text-sm text-ink">
              <Link
                href={`/admin/agreements/${ag.id}`}
                className="font-medium text-pine hover:text-pine-dark"
              >
                {ag.title}
              </Link>
              {ag.deadline ? ` — check on ${formatDate(ag.deadline)}` : ""}
            </p>
          ))}
          <p className="mt-1.5 text-sm text-ink-faint">
            <Link
              href={`/admin/agreements/new?unit=${unit.id}`}
              className="font-medium text-pine hover:text-pine-dark"
            >
              Put a promise in writing
            </Link>{" "}
            — e.g. plates on by a date: sign it here, print their copy, and get a task for the day.
          </p>

          <div className="mt-3">
            <LogWorkForm unitId={unit.id} />
          </div>

          <UnitEditForm
            unit={{
              id: unit.id,
              label: unit.label,
              status: unit.status,
              bedrooms: unit.bedrooms,
              bathrooms: unit.bathrooms,
              sqft: unit.sqft,
              rent_cents: unit.rent_cents,
              notes: unit.notes,
            }}
            occupancy={occ ?? null}
            residents={residents ?? []}
            propertySlug={unit.properties?.slug ?? ""}
          />

          {/* Notice to vacate — only meaningful while someone lives here. */}
          {occ?.tenant_name && (
            <div className="border-t border-clay pt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
                Notice to vacate
              </h3>
              {noticeRow?.notice_move_out_on ? (
                <div className="mt-2 rounded-xl border border-terracotta/40 bg-terracotta/5 p-3">
                  <div className="text-sm font-semibold text-terracotta-dark">
                    Leaving {formatDate(noticeRow.notice_move_out_on)}
                  </div>
                  <div className="mt-0.5 text-xs text-ink-soft">
                    Told us{" "}
                    {noticeRow.notice_given_on
                      ? formatDate(noticeRow.notice_given_on)
                      : "—"}
                  </div>
                  {noticeRow.notice_reason && (
                    <div className="mt-1.5 whitespace-pre-line border-l-2 border-terracotta/40 pl-2 text-xs italic text-ink-soft">
                      {noticeRow.notice_reason}
                    </div>
                  )}
                  <div className="mt-1.5 text-xs">
                    <span className="text-ink-faint">Deposit goes to: </span>
                    {noticeRow.forwarding_address ? (
                      <span className="whitespace-pre-line text-ink">
                        {noticeRow.forwarding_address}
                      </span>
                    ) : (
                      <span className="font-semibold text-terracotta-dark">
                        no forwarding address yet — ask before they go
                      </span>
                    )}
                  </div>
                  <form action={clearNoticeToVacate} className="mt-2">
                    <input type="hidden" name="unit_id" value={unit.id} />
                    <button className="text-xs font-medium text-ink-faint hover:text-pine">
                      They&apos;re staying — clear it
                    </button>
                  </form>
                </div>
              ) : (
                <p className="mt-1 text-[11px] text-ink-faint">
                  Record it the day they tell you, so the make-ready can be planned and the
                  listing can go up before the home is empty.
                </p>
              )}
              <div className="mt-3">
                <NoticeToVacateForm
                  unitId={unit.id}
                  givenOn={noticeRow?.notice_given_on ?? null}
                  leavingOn={noticeRow?.notice_move_out_on ?? null}
                  reason={noticeRow?.notice_reason ?? null}
                  forwarding={noticeRow?.forwarding_address ?? null}
                  today={todayDenver()}
                />
              </div>
            </div>
          )}

          {/* Resident accounts (co-tenants) */}
          <div className="border-t border-clay pt-4">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
              Resident accounts
            </h3>
            <p className="mt-1 text-[11px] text-ink-faint">
              Add a spouse or roommate so they get their own login — and so receipts,
              reminders, and notices go to both of you. If they haven&apos;t signed up yet,
              we&apos;ll create their account and email them their login.
              The account must already exist — invite them first, then link by email.
            </p>
            {occupants && occupants.length > 0 ? (
              <ul className="mt-3 divide-y divide-clay">
                {occupants.map((o) => (
                  <li key={o.id} className="flex items-center justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-ink">
                        {o.profiles?.full_name ?? o.profiles?.email ?? "—"}
                        {o.is_primary && (
                          <span className="ml-2 rounded-full bg-pine/10 px-2 py-0.5 text-[11px] font-medium text-pine">
                            Primary
                          </span>
                        )}
                      </div>
                      <div className="truncate text-xs text-ink-faint">{o.profiles?.email}</div>
                      {neverSignedIn.has(o.profile_id) && (
                        <div className="mt-0.5 text-[11px] font-medium text-terracotta-dark">
                          Has never signed in — may never have been sent a password
                        </div>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <form action={sendPortalLogin}>
                        <input type="hidden" name="unit_id" value={unit.id} />
                        <input type="hidden" name="profile_id" value={o.profile_id} />
                        <button
                          type="submit"
                          className="rounded-lg border border-clay-deep px-2.5 py-1 text-xs font-medium text-ink-soft hover:bg-sand"
                          title="Set a new temporary password and email it to them"
                        >
                          Send login
                        </button>
                      </form>
                      {!o.is_primary && (
                        <form action={unlinkResidentAccount}>
                          <input type="hidden" name="unit_id" value={unit.id} />
                          <input type="hidden" name="link_id" value={o.id} />
                          <button className="text-xs text-ink-faint hover:text-terracotta-dark" title="Unlink">
                            ✕
                          </button>
                        </form>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-ink-faint">No portal accounts linked yet.</p>
            )}
            {(occupants ?? []).length > 0 && (
              <form action={useResidentNames} className="mt-3">
                <input type="hidden" name="unit_id" value={unit.id} />
                <button
                  type="submit"
                  className="rounded-lg border border-clay-deep px-3 py-1.5 text-xs font-medium text-ink-soft hover:bg-sand"
                  title="Use these residents' names as the household name shown on the rent board, payments, and reports"
                >
                  Use residents&apos; names as the tenant name
                </button>
              </form>
            )}
            <form action={linkResidentAccount} className="mt-3 flex flex-wrap items-center gap-2">
              <input type="hidden" name="unit_id" value={unit.id} />
              <input
                name="full_name"
                placeholder="their name"
                className="min-w-0 flex-1 rounded-lg border border-clay-deep bg-white px-3 py-2 text-sm text-ink"
              />
              <input
                type="email"
                name="email"
                placeholder="their email"
                className="min-w-0 flex-1 rounded-lg border border-clay-deep bg-white px-3 py-2 text-sm text-ink"
              />
              <button
                type="submit"
                className="rounded-lg border border-clay-deep px-3 py-2 text-sm font-medium text-ink-soft hover:bg-sand"
              >
                Link account
              </button>
            </form>
          </div>

          <LeaseDocuments unitId={unit.id} docs={leaseDocs} />
        </Card>

        <div>
          <h2 className="mb-4 font-display text-lg font-semibold text-ink">Photos</h2>
          <UnitPhotosManager
            unitId={unit.id}
            listing={listingPhotos}
            moveIn={moveInPhotos}
            moveOut={moveOutPhotos}
          />
        </div>

        {/* The money that changes hands at the signing. */}
        {showSettlingIn && (
          <Card className="overflow-hidden p-0">
            <div className="border-b border-clay bg-sand/50 px-5 py-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-display text-lg font-semibold text-ink">Moving in</h2>
                {/* Only meaningful once there's a date — before that the
                    first month hasn't been prorated and any total is a guess. */}
                {showMoveInMoney && (
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                      moveInSettled
                        ? "bg-pine/10 text-pine"
                        : "bg-terracotta/15 text-terracotta-dark"
                    }`}
                  >
                    {moveInSettled
                      ? "All received ✓"
                      : `${formatCents(
                          moveInDue.totalCents - moveInRentPaid - depositIn
                        )} still due`}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-ink-soft">
                {showMoveInMoney
                  ? `${formatCents(moveInDue.rentCents)} rent${
                      proration && !proration.isWholeMonth ? ` (${proration.description})` : ""
                    } + ${formatCents(moveInDue.depositCents)} deposit · moving in ${formatDate(
                      moveInRow!.move_in_date!
                    )}`
                  : "No move-in day yet. Set it here if they tell you by phone — it works out the first month and tells them what to bring."}
              </p>
            </div>
            <div className="space-y-5 px-5 py-4">
              {/* Taken by phone as often as through the portal. */}
              <MoveInDateForm
                unitId={unit.id}
                current={moveInRow?.move_in_date ?? null}
                hasEmail={Boolean(occ?.tenant_email)}
              />
              {showMoveInMoney && (
                <div className="border-t border-clay pt-5">
                  <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-ink-faint">
                    What they&apos;ve handed over
                  </h3>
                  <MoveInMoneyForm
                    unitId={unit.id}
                    rentDueCents={moveInDue.rentCents}
                    depositDueCents={moveInDue.depositCents}
                    rentPaidCents={moveInRentPaid}
                    depositReceivedCents={depositIn}
                  />
                </div>
              )}

              {/* The two emails this tenancy needs, with what already went.
                  They used to live in the sidebar under the account list,
                  which is three sections from where you'd look for them. */}
              <div className="space-y-3 border-t border-clay pt-5">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
                  Letting people know
                </h3>

                <div className="flex flex-wrap items-center gap-3">
                  <form action={sendWelcomeOnboarding}>
                    <input type="hidden" name="unit_id" value={unit.id} />
                    <button
                      type="submit"
                      className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
                        inviteSent
                          ? "border border-clay-deep text-ink-soft hover:bg-sand"
                          : "bg-pine text-cream hover:bg-pine-dark"
                      }`}
                    >
                      {inviteSent ? "Send the welcome again" : "Send the welcome & onboarding invite"}
                    </button>
                  </form>
                  <span className="text-xs text-ink-faint">
                    {inviteSent ? (
                      <>
                        <span className="font-medium text-pine">✓ Sent</span>{" "}
                        {formatDate(inviteSent.created_at)}
                        {inviteSent.status === "delivered" ? " · delivered" : ` · ${inviteSent.status}`}
                      </>
                    ) : (
                      "Not sent yet — this is what reaches the resident."
                    )}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <form action={announceNewTenant}>
                    <input type="hidden" name="unit_id" value={unit.id} />
                    <button
                      type="submit"
                      className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
                        ownersTold
                          ? "border border-clay-deep text-ink-soft hover:bg-sand"
                          : "bg-pine text-cream hover:bg-pine-dark"
                      }`}
                    >
                      {ownersTold ? "Tell the owners again" : "Tell Lou & Tony it's rented"}
                    </button>
                  </form>
                  <span className="text-xs text-ink-faint">
                    {ownersTold ? (
                      <>
                        <span className="font-medium text-pine">✓ Sent</span>{" "}
                        {formatDate(ownersTold.created_at)}
                        {ownersTold.status === "delivered" ? " · delivered" : ` · ${ownersTold.status}`}
                      </>
                    ) : (
                      "The rent, who's moving in, and what paperwork is still open."
                    )}
                  </span>
                </div>
              </div>
            </div>
          </Card>
        )}

        {/* Who was here before — named right above the ledger that covers them. */}
        <PastResidents rows={pastResidents} />

        {/* "Have they been paying, and were they on time?" asked from the home. */}
        <RentHistory history={rentHistory} unitId={unit.id} />

        <Card className="space-y-5 p-6">
          <div>
            <h2 className="font-display text-lg font-semibold text-ink">
              Notes &amp; service log
            </h2>
            <p className="mt-1 text-sm text-ink-soft">
              A running history for this unit — tenant notes and maintenance you&apos;ve
              performed. Visible to staff only.
            </p>
          </div>

          <UnitLogForm unitId={unit.id} />

          {logList.length > 0 ? (
            <ul className="space-y-3 border-t border-clay pt-4">
              {logList.map((e) => (
                <li key={e.id} className="flex gap-3">
                  <span
                    className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                      e.kind === "maintenance" ? "bg-terracotta" : "bg-pine"
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-ink-faint">
                      <span
                        className={`rounded-full px-2 py-0.5 font-medium ${
                          e.kind === "maintenance"
                            ? "bg-terracotta-soft text-terracotta-dark"
                            : "bg-sand text-ink-soft"
                        }`}
                      >
                        {e.kind === "maintenance" ? "Maintenance" : "Note"}
                      </span>
                      <span>
                        {formatDate(e.performed_on ?? e.created_at)}
                      </span>
                      {e.author?.full_name && <span>· {e.author.full_name}</span>}
                      {e.cost_cents != null && (
                        <span>· {formatCents(e.cost_cents)}</span>
                      )}
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-ink">{e.body}</p>
                  </div>
                  <form action={deleteLogEntry}>
                    <input type="hidden" name="id" value={e.id} />
                    <input type="hidden" name="unit_id" value={unit.id} />
                    <button
                      type="submit"
                      className="text-xs text-ink-faint hover:text-terracotta-dark"
                      title="Delete entry"
                    >
                      ✕
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          ) : (
            <p className="border-t border-clay pt-4 text-sm text-ink-faint">
              No entries yet. Add the first note or maintenance record above.
            </p>
          )}
        </Card>

        <Card className="space-y-4 p-6">
          <h2 className="font-display text-lg font-semibold text-ink">Make-ready</h2>
          {activeTurn ? (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-clay bg-white/70 px-4 py-3">
              <div>
                <div className="text-sm font-medium text-ink">
                  {activeTurn.makeready_templates?.name ?? "Make-ready"} in progress
                </div>
                <div className="text-xs text-ink-faint">
                  Started {formatDate(activeTurn.created_at)}
                </div>
              </div>
              <div className="flex items-center gap-3">
                <StatusPill value={activeTurn.status} />
                <Link
                  href={`/admin/turns/${activeTurn.id}`}
                  className="text-sm font-medium text-pine hover:text-pine-dark"
                >
                  Open →
                </Link>
              </div>
            </div>
          ) : (
            <MakereadyStartForm unitId={unit.id} templates={templateList} />
          )}
        </Card>

        <Card className="space-y-5 p-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-semibold text-ink">
                Make-ready &amp; repair costs
              </h2>
              <p className="mt-1 text-sm text-ink-soft">
                Contractor bills plus petty cash tagged to this unit.{" "}
                <Link href={`/unit-cost-report?unit=${unit.id}`} className="font-medium text-pine hover:underline">
                  Print report →
                </Link>
              </p>
            </div>
            <div className="text-right">
              <div className="font-display text-3xl font-semibold text-ink">
                {formatCents(grandTotal)}
              </div>
              <div className="text-xs text-ink-faint">
                {formatCents(costTotal)} bills · {formatCents(pettyTotal)} petty cash
                {totalHours > 0 ? ` · ${totalHours} hrs` : ""}
              </div>
            </div>
          </div>

          {tradeRows.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {tradeRows.map(([t, c]) => (
                <span key={t} className="rounded-full bg-sand px-3 py-1 text-xs capitalize text-ink-soft">
                  {t} <span className="font-semibold text-ink">{formatCents(c)}</span>
                </span>
              ))}
            </div>
          )}

          {costLines.length > 0 ? (
            <ul className="divide-y divide-clay">
              {costLines.map((l) => (
                <li key={`${l.type}-${l.id}`} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-ink">
                      {l.title}
                      {l.type === "petty" && (
                        <span className="ml-2 rounded-full bg-pine/10 px-2 py-0.5 text-[10px] font-medium text-pine">
                          Petty cash
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-ink-faint">
                      {[formatDate(l.date), l.sub].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    <span className="text-sm font-medium text-ink">{formatCents(l.amount)}</span>
                    {l.type === "bill" && costDocUrl.has(l.id) && (
                      <a
                        href={costDocUrl.get(l.id)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs font-medium text-pine hover:underline"
                      >
                        Invoice
                      </a>
                    )}
                    {l.type === "bill" ? (
                      <>
                        {costById.has(l.id) && (
                          <UnitCostEdit
                            entry={{
                              id: l.id,
                              unitId: unit.id,
                              vendor: costById.get(l.id)!.vendor,
                              trade: costById.get(l.id)!.trade,
                              description: costById.get(l.id)!.description,
                              incurred_on: costById.get(l.id)!.incurred_on,
                              amountDollars: (costById.get(l.id)!.amount_cents / 100).toString(),
                              hoursValue:
                                costById.get(l.id)!.hours != null
                                  ? String(Number(costById.get(l.id)!.hours))
                                  : "",
                              rateDollars:
                                costById.get(l.id)!.rate_cents != null
                                  ? (costById.get(l.id)!.rate_cents! / 100).toString()
                                  : "",
                            }}
                          />
                        )}
                        <form action={deleteUnitCost}>
                          <input type="hidden" name="id" value={l.id} />
                          <input type="hidden" name="unit_id" value={unit.id} />
                          <button
                            type="submit"
                            className="text-xs text-ink-faint hover:text-terracotta-dark"
                            title="Delete cost"
                          >
                            ✕
                          </button>
                        </form>
                      </>
                    ) : (
                      <Link href="/admin/petty-cash" className="text-xs text-ink-faint hover:text-pine" title="Petty cash">
                        ↗
                      </Link>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-faint">No costs recorded for this unit yet.</p>
          )}

          <UnitCostForm unitId={unit.id} />
        </Card>

        <Card className="p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold text-ink">Open tasks</h2>
            <Link href="/admin/tasks" className="text-sm font-medium text-pine hover:text-pine-dark">
              All tasks
            </Link>
          </div>
          {unitTasks.length > 0 ? (
            <ul className="divide-y divide-clay">
              {unitTasks.map((t) => {
                const overdue = t.due_date != null && t.due_date < todayIso2;
                return (
                  <li key={t.id} className="flex items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-ink">{t.title}</div>
                      <div className="text-xs text-ink-faint">
                        {[humanize(t.category), t.assignee?.full_name, t.status === "in_progress" ? "in progress" : null]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    </div>
                    {t.due_date && (
                      <span className={`shrink-0 text-xs ${overdue ? "font-medium text-terracotta-dark" : "text-ink-faint"}`}>
                        {formatDate(t.due_date)}
                        {overdue ? " · overdue" : ""}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-ink-faint">
              No open tasks for this unit.{" "}
              <Link href="/admin/tasks" className="font-medium text-pine hover:underline">
                Add one →
              </Link>
            </p>
          )}
        </Card>

        <Card className="p-6">
          <h2 className="mb-4 font-display text-lg font-semibold text-ink">
            Maintenance history
          </h2>
          {historyItems.length > 0 ? (
            <ul className="divide-y divide-clay">
              {historyItems.map((h) => {
                const inner = (
                  <>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                            h.tag === "Task" ? "bg-pine/15 text-pine" : "bg-clay text-ink-soft"
                          }`}
                        >
                          {h.tag}
                        </span>
                        <span className="truncate text-sm font-medium text-ink">{h.title}</span>
                      </div>
                      <div className="mt-0.5 text-xs text-ink-faint">
                        {h.sub}
                        {h.sub ? " · " : ""}
                        {formatDate(h.date)}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {h.priority && <StatusPill value={h.priority} />}
                      <StatusPill value={h.status} />
                    </div>
                  </>
                );
                return (
                  <li key={h.key}>
                    {h.href ? (
                      <Link
                        href={h.href}
                        className="flex items-center justify-between gap-3 py-3 hover:bg-sand/30"
                      >
                        {inner}
                      </Link>
                    ) : (
                      <div className="flex items-center justify-between gap-3 py-3">{inner}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-ink-faint">No maintenance history for this unit yet.</p>
          )}
        </Card>

        <Card className="p-6">
          <h2 className="mb-4 font-display text-lg font-semibold text-ink">Turn history</h2>
          {turnList.length > 0 ? (
            <ul className="divide-y divide-clay">
              {turnList.map((t) => (
                <li key={t.id}>
                  <Link
                    href={`/admin/turns/${t.id}`}
                    className="flex items-center justify-between gap-3 py-3 hover:bg-sand/30"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-ink">
                        {t.makeready_templates?.name ?? "Make-ready"}
                      </div>
                      <div className="text-xs text-ink-faint">
                        {t.completed_at
                          ? `Completed ${formatDate(t.completed_at)}`
                          : `Started ${formatDate(t.created_at)}`}
                      </div>
                    </div>
                    <StatusPill value={t.status} />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-faint">No make-ready turns yet.</p>
          )}
        </Card>
      </div>

      {historyItems.length === 0 && turnList.length === 0 && !activeTurn && (
        <div className="mt-6">
          <EmptyState
            title="Nothing recorded yet"
            body="Maintenance requests and make-ready turns for this unit will appear here."
          />
        </div>
      )}
    </div>
  );
}

function Field({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="flex justify-between gap-3 border-b border-clay/50 py-1.5 sm:border-0 sm:py-0">
      <dt className="text-ink-faint">{label}</dt>
      <dd className="text-right font-medium text-ink">{value || "—"}</dd>
    </div>
  );
}
