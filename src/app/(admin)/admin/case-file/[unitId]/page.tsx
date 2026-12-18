import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Container } from "@/components/ui";
import { PrintButton } from "@/components/print-button";
import { formatCents, formatDate } from "@/lib/format";
import { getLateHistory } from "@/lib/late-history";
import { requireProfile, isStaff } from "@/lib/auth";
import { NOTICE_LABELS, type NoticeType } from "@/lib/notice-template";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const metadata: Metadata = { title: "Tenant case file" };
export const dynamic = "force-dynamic";

type UnitRow = {
  id: string;
  label: string;
  status: string;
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
  tenant_email: string | null;
  occupant_profile_id: string | null;
  rent_cents: number | null;
  move_in_date: string | null;
  assistance_programs: string[] | null;
  assistance_disclosed_at: string | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
};

const PROGRAM_LABEL: Record<string, string> = {
  ssi: "SSI",
  ssdi: "SSDI",
  colorado_works: "Colorado Works",
};
type LeaseRow = {
  rent_cents: number | null;
  deposit_cents: number | null;
  start_date: string | null;
  end_date: string | null;
  status: string;
  signed_at: string | null;
};
type ChargeRow = {
  id: string;
  amount_cents: number;
  description: string | null;
  due_date: string | null;
  status: string;
  period: string | null;
};
type PaymentRow = {
  charge_id: string | null;
  amount_cents: number;
  created_at: string;
  status: string;
  provider_ref: string | null;
};
type NoticeRow = {
  type: string;
  title: string;
  status: string;
  served_at: string | null;
  served_method: string | null;
  cure_by: string | null;
  created_at: string;
};

function daysBetween(a: string, b: string): number {
  return Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86_400_000);
}
function methodLabel(m: string | null): string {
  const map: Record<string, string> = {
    posted: "Posted", mailed: "Mailed", hand: "Hand-delivered", email: "Email", portal: "Portal",
  };
  return m ? map[m] ?? m : "—";
}

export default async function CaseFile({
  params,
}: {
  params: Promise<{ unitId: string }>;
}) {
  const { profile } = await requireProfile("/admin/payments");
  if (!isStaff(profile)) redirect("/portal");

  const { unitId } = await params;
  const supabase = await createClient();
  const db = supabase as unknown as SupabaseClient;
  const today = new Date();
  const todayIso = today.toISOString().slice(0, 10);

  const [
    { data: unit },
    { data: occ },
    { data: lease },
    { data: charges },
    { data: notices },
    { data: docRows },
    lateHistory,
  ] = await Promise.all([
      db.from("units").select("id, label, status, properties(name, address_line1, city, state, postal_code)").eq("id", unitId).maybeSingle<UnitRow>(),
      db.from("unit_occupancy").select("tenant_name, tenant_email, occupant_profile_id, rent_cents, move_in_date, assistance_programs, assistance_disclosed_at, emergency_contact_name, emergency_contact_phone").eq("unit_id", unitId).maybeSingle<OccRow>(),
      db.from("leases").select("rent_cents, deposit_cents, start_date, end_date, status, signed_at").eq("unit_id", unitId).eq("status", "active").maybeSingle<LeaseRow>(),
      db.from("charges").select("id, amount_cents, description, due_date, status, period").eq("unit_id", unitId).neq("status", "void").order("due_date", { ascending: true }).returns<ChargeRow[]>(),
      db.from("notices").select("type, title, status, served_at, served_method, cure_by, created_at").eq("unit_id", unitId).order("created_at", { ascending: true }).returns<NoticeRow[]>(),
      db
        .from("lease_documents")
        .select("id, label, path, category, created_at")
        .eq("unit_id", unitId)
        .order("created_at", { ascending: true })
        .returns<{ id: string; label: string | null; path: string; category: string; created_at: string }[]>(),
      getLateHistory(db, unitId),
    ]);
  // Only scanned leases count as "signed lease" — insurance, ESA letters and
  // texts used to be counted here too.
  const leaseDocCount = (docRows ?? []).filter((d) => d.category === "lease").length;

  // Texts and messages with the household, printed in full: a court wants to
  // see the conversation, not hear that one happened.
  const commDocs = (docRows ?? []).filter((d) => d.category === "communication");
  const commUrls = new Map<string, string>();
  if (commDocs.length > 0) {
    const admin = createAdminClient();
    const signed = await Promise.all(
      commDocs.map((d) => admin.storage.from("lease-docs").createSignedUrl(d.path, 3600))
    );
    commDocs.forEach((d, i) => {
      const url = signed[i].data?.signedUrl;
      if (url) commUrls.set(d.id, url);
    });
  }

  if (!unit) redirect("/admin/delinquency");

  const allCharges = charges ?? [];
  const chargeIds = allCharges.map((c) => c.id);
  const paidByCharge = new Map<string, number>();
  const lastPay = new Map<string, PaymentRow>();
  if (chargeIds.length > 0) {
    const { data: pays } = await db
      .from("payments")
      .select("charge_id, amount_cents, created_at, status, provider_ref")
      .in("charge_id", chargeIds)
      .eq("status", "succeeded")
      .returns<PaymentRow[]>();
    for (const p of pays ?? []) {
      if (!p.charge_id) continue;
      paidByCharge.set(p.charge_id, (paidByCharge.get(p.charge_id) ?? 0) + p.amount_cents);
      const cur = lastPay.get(p.charge_id);
      if (!cur || p.created_at > cur.created_at) lastPay.set(p.charge_id, p);
    }
  }

  const isLateFee = (c: ChargeRow) => (c.description ?? "").toLowerCase().includes("late fee");
  const rows = allCharges.map((c) => {
    const paid = paidByCharge.get(c.id) ?? 0;
    const remaining = Math.max(0, c.amount_cents - paid);
    const pay = lastPay.get(c.id) ?? null;
    const paidLateDays = pay && c.due_date ? Math.max(0, daysBetween(c.due_date, pay.created_at.slice(0, 10))) : 0;
    const stateLabel =
      remaining <= 0 ? "Paid" : paid > 0 ? "Partial" : c.due_date && c.due_date < todayIso ? "Late" : "Open";
    return { c, paid, remaining, pay, paidLateDays, stateLabel };
  });

  const pastDueRentCents = rows.filter((r) => !isLateFee(r.c)).reduce((s, r) => s + r.remaining, 0);
  const lateFeesCents = rows.filter((r) => isLateFee(r.c)).reduce((s, r) => s + r.remaining, 0);
  const totalOwed = pastDueRentCents + lateFeesCents;
  const missedRentDates = rows
    .filter((r) => !isLateFee(r.c) && r.remaining > 0 && r.c.due_date)
    .map((r) => formatDate(r.c.due_date))
    .join(", ");
  const paidLateCount = rows.filter((r) => r.stateLabel === "Paid" && r.paidLateDays > 10).length;
  const monthlyRentCents = lease?.rent_cents || occ?.rent_cents || 0;
  const dailyAccrualCents = monthlyRentCents ? Math.round(monthlyRentCents / 30) : 0;

  const servedNotices = (notices ?? []).filter((n) => n.served_at);

  // What happened AFTER each notice was served. A demand only means something
  // if you can show the deadline it set and whether they met it — "served the
  // 8th, had until the 18th, paid the 23rd, five days over" is the sentence a
  // court wants, and it is the sentence this table now writes.
  const allPayDates = rows
    .map((r) => r.pay?.created_at?.slice(0, 10) ?? null)
    .filter((d): d is string => !!d)
    .sort();

    // The statutory minimum each notice has to give, counted from SERVICE — the
  // cure date is fixed when the draft is written, so serving it days later
  // silently shortens it. A demand that gave 9 days instead of 10 is defective
  // and gets the case thrown out, so the case file has to show it.
  const MIN_DAYS: Record<string, number> = {
    pay_or_quit: 10,
    lease_violation: 10,
    terminate_substantial: 3,
    terminate_repeat: 10,
    terminate_nonrenewal: 21,
    no_fault_late: 90,
  };

  const servedByType = new Map<string, number>();
  const noticeHistory = servedNotices
    .slice()
    .sort((a, b) => (a.served_at ?? "").localeCompare(b.served_at ?? ""))
    .map((n) => {
      const seq = (servedByType.get(n.type) ?? 0) + 1;
      servedByType.set(n.type, seq);

      const served = n.served_at ?? null;
      const deadline = n.cure_by ?? null;
      // First money in after service — what would have cured it.
      const paidAfter = served ? allPayDates.find((d) => d >= served) ?? null : null;

      let outcome: string;
      let tone: "ok" | "late" | "open";
      if (!deadline) {
        outcome = paidAfter ? `Paid ${formatDate(paidAfter)}` : "No deadline recorded";
        tone = "open";
      } else if (paidAfter && paidAfter <= deadline) {
        outcome = `Cured ${formatDate(paidAfter)} — ${daysBetween(paidAfter, deadline)} day(s) to spare`;
        tone = "ok";
      } else if (paidAfter) {
        outcome = `Paid ${formatDate(paidAfter)} — ${daysBetween(deadline, paidAfter)} day(s) past the deadline`;
        tone = "late";
      } else if (deadline < todayIso) {
        outcome = `Not cured — ${daysBetween(deadline, todayIso)} day(s) past the deadline`;
        tone = "late";
      } else {
        outcome = `${daysBetween(todayIso, deadline)} day(s) left to comply`;
        tone = "open";
      }

      const daysAllowed = served && deadline ? daysBetween(served, deadline) : null;
      const minDays = MIN_DAYS[n.type] ?? null;

      return {
        seq,
        label: NOTICE_LABELS[n.type as NoticeType] ?? n.type,
        served,
        method: methodLabel(n.served_method),
        deadline,
        daysAllowed,
        minDays,
        short: daysAllowed != null && minDays != null && daysAllowed < minDays,
        outcome,
        tone,
      };
    })
    .reverse(); // newest first

  const servedDemands = servedNotices.filter((n) => n.type === "pay_or_quit");
  const lastServed = servedNotices[servedNotices.length - 1] ?? null;

  const p = unit.properties;
  const fullAddress = [p?.address_line1, unit.label].filter(Boolean).join(", ");
  const cityLine = [p?.city, p?.state, p?.postal_code].filter(Boolean).join(", ");
  const tenant = occ?.tenant_name ?? "—";
  const reportDate = today.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });

  return (
    <main
      className="min-h-dvh bg-cream py-10 print:bg-white print:py-0"
      style={{ WebkitPrintColorAdjust: "exact", printColorAdjust: "exact" } as React.CSSProperties}
    >
      <Container className="max-w-4xl">
        <div className="mb-5 flex items-center justify-between gap-3 print:hidden">
          <Link href="/admin/delinquency" className="text-sm font-medium text-pine hover:text-pine-dark">
            ← Back to delinquency
          </Link>
          <div className="flex items-center gap-3">
            <Link
              href={`/admin/move-out/${unitId}`}
              className="rounded-lg border border-clay-deep px-3 py-2 text-sm font-medium text-ink-soft hover:bg-sand"
            >
              Move-out &amp; deposit →
            </Link>
            <PrintButton label="Print / Save as PDF" />
          </div>
        </div>

        <div className="rounded-2xl border border-clay bg-white p-8 print:rounded-none print:border-0 print:p-0">
          {/* Letterhead */}
          <div className="mb-6 flex items-start justify-between border-b border-clay pb-5">
            <div>
              <div className="font-display text-2xl font-semibold text-pine">38th Ave Properties</div>
              <div className="text-sm text-ink-soft">W 38th Ave, Wheat Ridge, CO 80033</div>
            </div>
            <div className="text-right text-sm text-ink-soft">
              <div className="font-display text-lg font-semibold text-ink">Tenant case file</div>
              <div className="text-xs text-ink-faint">Prepared {reportDate}</div>
            </div>
          </div>

          {/* Tenant & premises */}
          <div className="mb-6 grid gap-px overflow-hidden rounded-xl border border-clay bg-clay sm:grid-cols-2">
            <Field label="Tenant" value={tenant} />
            <Field label="Home" value={`${p?.name ?? ""} · ${unit.label}`} />
            <Field label="Premises" value={[fullAddress, cityLine].filter(Boolean).join(" · ")} />
            <Field label="County" value="Jefferson" />
            <Field label="Move-in" value={occ?.move_in_date ? formatDate(occ.move_in_date) : "—"} />
            <Field
              label="Tenancy"
              value={lease ? "Written lease (active)" : occ?.tenant_name ? "Record-only / month-to-month" : "—"}
            />
          </div>

          {/* Mediation eligibility + contact */}
          {(() => {
            const programs = (occ?.assistance_programs ?? []).filter((x) => x);
            const contact = [occ?.emergency_contact_name, occ?.emergency_contact_phone].filter(Boolean).join(" · ");
            if (programs.length === 0 && !contact) return null;
            return (
              <div className="mb-6 break-inside-avoid rounded-xl border border-clay bg-sand/40 px-5 py-4">
                <h3 className="mb-2 font-display text-sm font-semibold text-ink">Mediation &amp; contact</h3>
                {programs.length > 0 ? (
                  <p className="mb-1 text-sm">
                    <span className="font-semibold text-terracotta-dark">⚠ Mandatory mediation likely required before filing</span>{" "}
                    <span className="text-ink-soft">
                      — tenant discloses {programs.map((p) => PROGRAM_LABEL[p] ?? p).join(", ")}
                      {occ?.assistance_disclosed_at ? ` (disclosed ${formatDate(occ.assistance_disclosed_at)})` : ""}. Schedule at www.ColoradoODR.org before filing (C.R.S. § 13-40-106(2)).
                    </span>
                  </p>
                ) : (
                  <p className="mb-1 text-sm text-ink-soft">No assistance program disclosed.</p>
                )}
                {contact && (
                  <p className="text-sm text-ink-soft">
                    <span className="font-medium text-ink">Best / emergency contact:</span> {contact}
                  </p>
                )}
              </div>
            );
          })()}

          {/* Amounts — maps to JDF 101 Complaint fields */}
          <h2 className="mb-2 font-display text-base font-semibold text-ink">Amounts owed (as of {reportDate})</h2>
          <div className="mb-6 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-clay bg-clay sm:grid-cols-4">
            <Stat label="Past-due rent" value={formatCents(pastDueRentCents)} tone="terracotta" />
            <Stat label="Late fees" value={formatCents(lateFeesCents)} />
            <Stat label="Total owed" value={formatCents(totalOwed)} tone="terracotta" />
            <Stat label="Daily accrual" value={`${formatCents(dailyAccrualCents)}/day`} />
          </div>
          {missedRentDates && (
            <p className="mb-6 text-sm text-ink-soft">
              <span className="font-medium text-ink">Missed rent due dates:</span> {missedRentDates}
            </p>
          )}

          {/* Notices served */}
          <h2 className="mb-2 font-display text-base font-semibold text-ink">Notices served</h2>
          {noticeHistory.length > 0 ? (
            <table className="mb-6 w-full text-sm">
              <thead>
                <tr className="border-b border-clay text-left text-[11px] uppercase tracking-wide text-ink-faint">
                  <th className="py-1.5 pr-3 font-medium">#</th>
                  <th className="py-1.5 pr-3 font-medium">Notice</th>
                  <th className="py-1.5 pr-3 font-medium">Served</th>
                  <th className="py-1.5 pr-3 font-medium">How</th>
                  <th className="py-1.5 pr-3 font-medium">Had until</th>
                  <th className="py-1.5 font-medium">What happened</th>
                </tr>
              </thead>
              <tbody>
                {noticeHistory.map((n, i) => (
                  <tr key={i} className="border-b border-clay/60 align-top break-inside-avoid">
                    <td className="whitespace-nowrap py-2 pr-3 font-medium text-ink-faint">#{n.seq}</td>
                    <td className="py-2 pr-3 text-ink">{n.label}</td>
                    <td className="whitespace-nowrap py-2 pr-3 text-ink-soft">
                      {n.served ? formatDate(n.served) : "—"}
                    </td>
                    <td className="py-2 pr-3 text-ink-soft">{n.method}</td>
                    <td className="whitespace-nowrap py-2 pr-3 text-ink-soft">
                      {n.deadline ? formatDate(n.deadline) : "—"}
                      {n.daysAllowed != null && (
                        <span
                          className={`block text-[11px] ${
                            n.short ? "font-semibold text-terracotta-dark" : "text-ink-faint"
                          }`}
                        >
                          {n.daysAllowed} days given
                          {n.short ? ` ⚠ needs ${n.minDays}` : ""}
                        </span>
                      )}
                    </td>
                    <td
                      className={`py-2 ${
                        n.tone === "late"
                          ? "font-medium text-terracotta-dark"
                          : n.tone === "ok"
                            ? "text-pine"
                            : "text-ink-soft"
                      }`}
                    >
                      {n.outcome}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="mb-6 text-sm text-ink-faint">No notices served yet.</p>
          )}

          {/* Record of late payments — the exhibit behind a repeated-late-payment
              ground (C.R.S. 38-12-1303(3)(f)). The ledger below shows every
              movement; this shows only the months that ran past the grace. */}
          <h2 className="mb-2 font-display text-base font-semibold text-ink">
            Record of late rent payments
          </h2>
          {lateHistory.length > 0 ? (
            <>
              <table className="mb-2 w-full text-sm">
                <thead>
                  <tr className="border-b border-clay text-left text-[11px] uppercase tracking-wide text-ink-faint">
                    <th className="py-1.5 pr-3 font-medium">Month</th>
                    <th className="py-1.5 pr-3 font-medium">Rent due</th>
                    <th className="py-1.5 pr-3 font-medium">Paid</th>
                    <th className="py-1.5 pr-3 font-medium">Days late</th>
                    <th className="py-1.5 text-right font-medium">Late fee</th>
                  </tr>
                </thead>
                <tbody>
                  {lateHistory.map((r) => (
                    <tr key={r.period} className="border-b border-clay/60 break-inside-avoid">
                      <td className="py-1.5 pr-3 font-medium text-ink">
                        {new Date(`${r.dueDate}T00:00:00`).toLocaleDateString("en-US", {
                          month: "long",
                          year: "numeric",
                        })}
                      </td>
                      <td className="py-1.5 pr-3 text-ink-soft">{formatDate(r.dueDate)}</td>
                      <td className="py-1.5 pr-3 text-ink-soft">
                        {r.paidDate ? (
                          formatDate(r.paidDate)
                        ) : (
                          <span className="font-medium text-terracotta-dark">Still unpaid</span>
                        )}
                      </td>
                      <td className="py-1.5 pr-3 font-medium text-terracotta-dark">
                        {r.daysLate} days
                      </td>
                      <td className="py-1.5 text-right text-ink-soft">
                        {r.feeCents > 0 ? formatCents(r.feeCents) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mb-6 text-xs text-ink-faint">
                {lateHistory.length} month{lateHistory.length === 1 ? "" : "s"} paid more than the
                7-day grace past the due date
                {lateHistory.length > 2
                  ? " — more than two, the threshold for a repeated-late-payment ground under C.R.S. § 38-12-1303(3)(f). That ground also requires a served Demand for Compliance for each one; check the notices above."
                  : ". A repeated-late-payment ground under C.R.S. § 38-12-1303(3)(f) needs more than two."}
              </p>
            </>
          ) : (
            <p className="mb-6 text-sm text-ink-faint">
              No rent paid more than 7 days past due on record.
            </p>
          )}

          {/* Ledger */}
          <h2 className="mb-2 font-display text-base font-semibold text-ink">Rent ledger — charges &amp; payments</h2>
          {rows.length > 0 ? (
            <table className="mb-6 w-full text-sm">
              <thead>
                <tr className="border-b border-clay text-left text-[11px] uppercase tracking-wide text-ink-faint">
                  <th className="py-1.5 pr-3 font-medium">Due</th>
                  <th className="py-1.5 pr-3 font-medium">Charge</th>
                  <th className="py-1.5 pr-3 text-right font-medium">Amount</th>
                  <th className="py-1.5 pr-3 text-right font-medium">Paid</th>
                  <th className="py-1.5 pr-3 font-medium">Paid on / ref</th>
                  <th className="py-1.5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className="border-b border-clay/60 break-inside-avoid">
                    <td className="py-1.5 pr-3 text-ink-soft">{formatDate(r.c.due_date)}</td>
                    <td className="py-1.5 pr-3 text-ink">
                      {r.c.description ?? "Rent"}
                      {r.c.period ? <span className="text-ink-faint"> · {r.c.period}</span> : null}
                    </td>
                    <td className="py-1.5 pr-3 text-right text-ink">{formatCents(r.c.amount_cents)}</td>
                    <td className="py-1.5 pr-3 text-right text-pine">{r.paid > 0 ? formatCents(r.paid) : "—"}</td>
                    <td className="py-1.5 pr-3 text-ink-soft">
                      {r.pay ? (
                        <>
                          {formatDate(r.pay.created_at)}
                          {r.pay.provider_ref && r.pay.provider_ref !== "offline" ? (
                            <span className="text-ink-faint"> · {r.pay.provider_ref}</span>
                          ) : null}
                          {r.paidLateDays > 0 ? (
                            <span className="text-terracotta-dark"> · {r.paidLateDays}d late</span>
                          ) : null}
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="py-1.5">
                      {r.stateLabel === "Paid" ? (
                        <span className="font-medium text-pine">Paid</span>
                      ) : r.stateLabel === "Partial" ? (
                        <span className="font-semibold text-gold">Partial</span>
                      ) : r.stateLabel === "Late" ? (
                        <span className="font-semibold text-terracotta-dark">Late</span>
                      ) : (
                        <span className="text-ink-soft">Open</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="mb-6 text-sm text-ink-faint">No charges on record.</p>
          )}

          {commDocs.length > 0 && (
            <section className="mb-6 print:break-before-page">
              <h2 className="mb-1 font-display text-base font-semibold text-ink">Texts &amp; messages with the household</h2>
              <p className="mb-3 text-xs text-ink-faint">Screenshots kept on file, oldest first.</p>
              <div className="space-y-4">
                {commDocs.map((d) => {
                  const url = commUrls.get(d.id);
                  const isImage = /\.(png|jpe?g|webp|gif)$/i.test(d.path);
                  return (
                    <figure key={d.id} className="break-inside-avoid rounded-xl border border-clay p-3">
                      <figcaption className="mb-2 text-sm">
                        <span className="font-medium text-ink">{d.label || "Messages"}</span>
                        <span className="text-ink-faint"> · added {formatDate(d.created_at)}</span>
                      </figcaption>
                      {url && isImage ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={url} alt={d.label || "Text messages"} className="max-h-[7in] w-auto max-w-full rounded-lg border border-clay" />
                      ) : url ? (
                        <a href={url} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-pine underline">
                          Open the file
                        </a>
                      ) : (
                        <span className="text-sm text-ink-faint">File unavailable</span>
                      )}
                    </figure>
                  );
                })}
              </div>
            </section>
          )}

          {/* Documents on hand */}
          <div className="mb-6 break-inside-avoid rounded-xl border border-clay bg-sand/40 px-5 py-4">
            <h3 className="mb-2 font-display text-sm font-semibold text-ink">
              For a court filing / document request (JDF 108)
            </h3>
            <ul className="space-y-1 text-sm text-ink-soft">
              <li>• Rent ledger &amp; payment history — <span className="font-medium text-ink">included above</span></li>
              <li>• Signed lease — <span className="font-medium text-ink">{leaseDocCount > 0 ? `${leaseDocCount} scanned on file` : lease ? "e-lease on file" : "not on file"}</span></li>
              <li>• Notices served — <span className="font-medium text-ink">{servedNotices.length} on record</span></li>
              <li>• Texts &amp; messages with the household — <span className="font-medium text-ink">{commDocs.length > 0 ? `${commDocs.length} included above` : "none on file"}</span></li>
              <li>• Demands for Compliance served (JDF 99A) — <span className="font-medium text-ink">{servedDemands.length}</span>{paidLateCount > 0 ? `, ${paidLateCount} payment(s) paid 10+ days late` : ""}</li>
              {lastServed && (
                <li>• Most recent notice served — <span className="font-medium text-ink">{NOTICE_LABELS[lastServed.type as NoticeType] ?? lastServed.type} on {formatDate(lastServed.served_at)} ({methodLabel(lastServed.served_method)})</span></li>
              )}
            </ul>
          </div>

          <p className="text-xs text-ink-faint">
            This case file summarizes the records on file for the tenancy above and is a workflow aid, not
            legal advice. For an eviction, use Colorado&apos;s official JDF forms (Complaint JDF 101, Summons
            JDF 102, Affidavit of Service JDF 98) and consult your attorney. Mandatory mediation may apply if
            the tenant receives SSI, SSDI, or Colorado Works.
          </p>
        </div>
      </Container>
    </main>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-white px-4 py-3">
      <div className="text-xs uppercase tracking-wide text-ink-faint">{label}</div>
      <div className="mt-0.5 font-medium text-ink">{value}</div>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "terracotta" }) {
  const color = tone === "terracotta" ? "text-terracotta-dark" : "text-ink";
  return (
    <div className="bg-white p-4 text-center">
      <div className="text-xs text-ink-faint">{label}</div>
      <div className={`mt-0.5 font-display text-lg font-semibold ${color}`}>{value}</div>
    </div>
  );
}
