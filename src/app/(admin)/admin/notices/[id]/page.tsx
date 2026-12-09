import Link from "next/link";
import { notFound } from "next/navigation";
import { Container, Card } from "@/components/ui";
import { StatusPill } from "@/components/dashboard-ui";
import { PrintButton } from "@/components/print-button";
import { NoticeStatusControl } from "@/components/notice-status-control";
import { NoticeEmailButton } from "@/components/notice-email-button";
import { NoticeServeForm } from "@/components/notice-serve-form";
import { rebuildDemandDraft, deleteNoticeDraft } from "@/app/(admin)/admin/delinquency/actions";
import type { SupabaseClient } from "@supabase/supabase-js";
import { NOTICE_LABELS, type NoticeType } from "@/lib/notice-template";
import { formatCents, formatDate, humanize } from "@/lib/format";
import { cureDaysFor, isStatutoryService } from "@/lib/notice-rules";
import { todayDenver, daysBetweenIso } from "@/lib/dates";
import { createClient } from "@/lib/supabase/server";

type NoticeRow = {
  id: string;
  type: string;
  title: string;
  body: string;
  unit_id: string | null;
  amount_cents: number | null;
  cure_by: string | null;
  served_at: string | null;
  served_method: string | null;
  served_email: string | null;
  printed_at: string | null;
  cure_days: number | null;
  copy_emailed_at: string | null;
  copy_emailed_to: string | null;
  status: string;
  created_at: string;
  rebuilt_at: string | null;
  profiles: { full_name: string | null; email: string | null } | null;
  units: {
    label: string;
    properties: {
      name: string | null;
      address_line1: string | null;
      city: string | null;
      state: string | null;
      postal_code: string | null;
    } | null;
  } | null;
};

export default async function NoticeDetail({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();

  const { data: notice } = await supabase
    .from("notices")
    .select(
      "id, type, title, body, unit_id, amount_cents, cure_by, served_at, served_method, served_email, printed_at, cure_days, copy_emailed_at, copy_emailed_to, status, created_at, rebuilt_at, profiles:resident_id(full_name, email), units(label, properties(name, address_line1, city, state, postal_code))"
    )
    .eq("id", id)
    .maybeSingle()
    .returns<NoticeRow>();

  if (!notice) notFound();

  // Recipient — the portal account first, then the tenancy for record-only
  // tenants. The NAME needed this fallback as much as the address did: most
  // long-standing residents have no account, so the header read "—" while the
  // notice body named them correctly from the same tenancy record.
  let recipientEmail = notice.profiles?.email ?? null;
  let recipientName = notice.profiles?.full_name ?? null;
  if ((!recipientEmail || !recipientName) && notice.unit_id) {
    const { data: occ } = await (supabase as unknown as SupabaseClient)
      .from("unit_occupancy")
      .select("tenant_name, tenant_email")
      .eq("unit_id", notice.unit_id)
      .maybeSingle<{ tenant_name: string | null; tenant_email: string | null }>();
    recipientEmail = recipientEmail ?? occ?.tenant_email ?? null;
    recipientName = recipientName ?? occ?.tenant_name ?? null;
  }

  // Latest delivery status for this notice's email (from the Resend webhook).
  const { data: emailStatus } = await (supabase as unknown as SupabaseClient)
    .from("email_log")
    .select("status, to_email, last_event_at, created_at")
    .eq("ref_type", "notice")
    .eq("ref_id", id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ status: string; to_email: string | null; last_event_at: string | null; created_at: string }>();

  const STATUS_UI: Record<string, { label: string; cls: string }> = {
    sent: { label: "Sent", cls: "bg-gold/15 text-gold" },
    delivery_delayed: { label: "Delayed…", cls: "bg-gold/15 text-gold" },
    delivered: { label: "Delivered ✓", cls: "bg-pine/10 text-pine" },
    opened: { label: "Opened 👁", cls: "bg-pine/10 text-pine" },
    bounced: { label: "⚠ Bounced — bad address", cls: "bg-terracotta/15 text-terracotta-dark" },
    complained: { label: "⚠ Marked as spam", cls: "bg-terracotta/15 text-terracotta-dark" },
  };
  const statusUi = emailStatus ? STATUS_UI[emailStatus.status] ?? null : null;

  const prop = notice.units?.properties;
  const homeLabel = prop?.name ? `${prop.name} · ${notice.units?.label}` : null;
  const address = [prop?.address_line1, prop?.city, prop?.state, prop?.postal_code]
    .filter(Boolean)
    .join(", ");

  const noticeDate = formatDate(notice.created_at);
  const typeLabel = NOTICE_LABELS[notice.type as NoticeType] ?? notice.type;
  // Mountain Time: on a UTC server the plain ISO date rolls over at 5pm and
  // would date a legal document tomorrow.
  const today = todayDenver();
  // "Rebuilt today" is the reassurance that the button did something, even
  // when the regenerated figures came back the same.
  const rebuiltOn = notice.rebuilt_at ? notice.rebuilt_at.slice(0, 10) : null;
  const isCurrent = rebuiltOn === today;
  const rebuiltLabel = isCurrent ? "today" : rebuiltOn ? formatDate(rebuiltOn) : "";

  // The deadline is fixed when the paper is printed. Serve it two days later
  // and the tenant gets two days fewer than the statute requires — a short
  // notice is defective, so check before it goes out. Recording service now
  // refuses outright; this is the earlier warning.
  const minDays = cureDaysFor(notice.type, notice.cure_days);
  const asOf = notice.served_at ?? today;
  const daysGiven = notice.cure_by ? daysBetweenIso(asOf, notice.cure_by) : null;
  const shortNotice = minDays != null && daysGiven != null && daysGiven < minDays;

  // What has actually happened to this piece of paper, in order.
  const isDemand = notice.type === "pay_or_quit";
  const steps: Array<{ label: string; done: boolean; detail: string }> = [
    {
      label: "Written",
      done: true,
      detail: `${formatDate(notice.created_at)}${
        notice.rebuilt_at ? ` · rebuilt ${formatDate(notice.rebuilt_at)}` : ""
      }`,
    },
    {
      label: "Official form printed",
      done: !!notice.printed_at,
      detail: notice.printed_at
        ? `${formatDate(notice.printed_at)}${
            notice.cure_by ? ` · deadline ${formatDate(notice.cure_by)}` : ""
          }`
        : "Not yet — print it below, then post it",
    },
    {
      label: "Served",
      done: !!notice.served_at,
      detail: notice.served_at
        ? `${formatDate(notice.served_at)}${
            notice.served_method ? ` · ${humanize(notice.served_method)}` : ""
          }${isStatutoryService(notice.served_method) ? "" : " — not service on its own"}`
        : "Not yet — this is the step that starts the clock",
    },
    {
      label: "Copy emailed",
      done: !!(notice.copy_emailed_at || notice.served_email),
      detail:
        notice.served_email
          ? `With service, to ${notice.served_email}`
          : notice.copy_emailed_at
            ? `${formatDate(notice.copy_emailed_at)} to ${notice.copy_emailed_to ?? "—"} (courtesy only)`
            : "Optional — a courtesy, never service",
    },
  ];

  return (
    <main className="min-h-dvh bg-cream py-10 print:bg-white print:py-0">
      <Container className="max-w-3xl">
        <div className="mb-5 flex items-center justify-between print:hidden">
          <Link
            href="/admin/notices"
            className="text-sm font-medium text-pine hover:text-pine-dark"
          >
            ← Back to notices
          </Link>
          <div className="flex items-center gap-3">
            <StatusPill value={notice.status} />
            {notice.status === "draft" && !notice.served_at && (
              <form action={deleteNoticeDraft}>
                <input type="hidden" name="notice_id" value={notice.id} />
                <button
                  type="submit"
                  className="rounded-lg border border-clay-deep px-3 py-1.5 text-sm font-medium text-ink-faint hover:border-terracotta hover:text-terracotta-dark"
                  title="Delete this draft — served notices can never be deleted"
                >
                  Delete draft
                </button>
              </form>
            )}
            <PrintButton />
          </div>
        </div>

        {/* Where this notice has got to. Printing, emailing a copy and serving
            are three different things, and until they were shown apart it was
            impossible to answer "what did I already do with this one?". */}
        <Card className="mb-5 p-6 print:hidden">
          <h2 className="font-display text-lg font-semibold text-ink">
            Where this one has got to
          </h2>
          <ol className="mt-4 space-y-3">
            {steps.map((s) => (
              <li key={s.label} className="flex items-start gap-3">
                <span
                  className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                    s.done ? "bg-pine text-cream" : "border border-clay-deep bg-white text-ink-faint"
                  }`}
                  aria-hidden
                >
                  {s.done ? "✓" : ""}
                </span>
                <div className="min-w-0">
                  <div className={`text-sm font-medium ${s.done ? "text-ink" : "text-ink-faint"}`}>
                    {s.label}
                  </div>
                  <div className="text-xs text-ink-faint">{s.detail}</div>
                </div>
              </li>
            ))}
          </ol>

          {isDemand && (
            <div className="mt-5 border-t border-clay pt-4">
              <div className="flex flex-wrap items-center gap-3">
                <a
                  href={`/admin/notices/${notice.id}/form`}
                  target="_blank"
                  rel="noopener"
                  className="inline-flex h-10 items-center rounded-full bg-pine px-5 text-sm font-medium text-cream transition-colors hover:bg-pine-dark"
                >
                  {notice.printed_at ? "Print the official form again" : "Print the official form →"}
                </a>
                <span className="text-xs text-ink-faint">
                  Colorado JDF 99A — this is the page you post on the door.
                </span>
              </div>
              {!notice.served_at && (
                <p className="mt-3 text-xs text-ink-soft">
                  Opening it re-dates the demand from today and gives them the full{" "}
                  {minDays ?? 10} days, so print it on the day you&apos;re going to serve it.
                  Sign it, post it or hand it over, then record that below — the deadline
                  only starts running once it&apos;s served.
                </p>
              )}
            </div>
          )}
        </Card>

        {/* A draft's text is frozen at creation, so it goes stale when a
            payment lands or a fee is added. Offer a rebuild before serving —
            and say plainly when it was last rebuilt, since the figures often
            come back identical and silence reads as a broken button. */}
        {notice.status === "draft" &&
          (notice.type === "pay_or_quit" || notice.type === "no_fault_late") &&
          !notice.served_at && (
          <div
            className={`mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-5 py-3 print:hidden ${
              isCurrent ? "border-pine/30 bg-pine/5" : "border-clay bg-sand/40"
            }`}
          >
            <p className="text-sm text-ink-soft">
              {isCurrent ? (
                <>
                  <span className="font-medium text-pine">✓ Up to date</span> — rebuilt{" "}
                  {rebuiltLabel}{" "}from this home&apos;s record
                  {notice.amount_cents ? (
                    <>
                      , demanding{" "}
                      <strong className="text-ink">{formatCents(notice.amount_cents)}</strong>
                    </>
                  ) : null}{" "}
                  {notice.cure_by
                    ? `· ${notice.type === "no_fault_late" ? "move out by" : "cure by"} ${formatDate(notice.cure_by)}`
                    : ""}
                  .
                </>
              ) : (
                <>
                  This draft was written {formatDate(notice.created_at)}
                  {notice.rebuilt_at ? ` and last rebuilt ${formatDate(notice.rebuilt_at)}` : ""}. If
                  a payment has come in or a late fee has changed since, rebuild it before serving.
                </>
              )}
            </p>
            <form action={rebuildDemandDraft}>
              <input type="hidden" name="notice_id" value={notice.id} />
              <button
                type="submit"
                className="whitespace-nowrap rounded-lg border border-clay-deep bg-white px-3 py-1.5 text-sm font-medium text-ink hover:bg-sand"
              >
                {isCurrent ? "Rebuild again" : "Rebuild from today's balance"}
              </button>
            </form>
          </div>
        )}

        {/* Printable letter */}
        <div className="rounded-2xl border border-clay bg-white p-8 print:rounded-none print:border-0 print:p-0">
          <div className="mb-6 flex items-start justify-between border-b border-clay pb-5">
            <div>
              <div className="font-display text-2xl font-semibold text-pine">
                38th Ave Properties
              </div>
              <div className="text-sm text-ink-soft">
                W 38th Ave, Wheat Ridge, CO 80033
              </div>
            </div>
            <div className="text-right text-sm text-ink-soft">
              <div className="font-display text-lg font-semibold text-ink">
                {typeLabel}
              </div>
              <div>{noticeDate}</div>
            </div>
          </div>

          <div className="mb-6 grid gap-4 sm:grid-cols-2">
            <div>
              <div className="text-xs uppercase tracking-wide text-ink-faint">
                Recipient
              </div>
              <div className="font-medium text-ink">{recipientName ?? "—"}</div>
              {recipientEmail && (
                <div className="text-sm text-ink-soft">{recipientEmail}</div>
              )}
            </div>
            <div>
              <div className="text-xs uppercase tracking-wide text-ink-faint">
                Home
              </div>
              <div className="font-medium text-ink">{homeLabel ?? "—"}</div>
              {address && <div className="text-sm text-ink-soft">{address}</div>}
            </div>
          </div>

          <h1 className="mb-3 font-display text-xl font-semibold text-ink">
            {notice.title}
          </h1>

          <div className="whitespace-pre-wrap text-sm leading-relaxed text-ink">
            {notice.body}
          </div>

          {/* Signature lines */}
          <div className="mt-10 grid gap-8 sm:grid-cols-2">
            <div>
              <div className="border-t border-ink-faint pt-1 text-xs text-ink-faint">
                Landlord / agent signature
              </div>
            </div>
            <div>
              <div className="border-t border-ink-faint pt-1 text-xs text-ink-faint">
                Date
              </div>
            </div>
          </div>
        </div>

        {shortNotice && (
          <div className="mb-5 rounded-2xl border-2 border-terracotta/45 bg-terracotta/5 px-5 py-4 print:hidden">
            <div className="text-sm font-semibold text-terracotta-dark">
              ⚠ This notice gives {daysGiven} day{daysGiven === 1 ? "" : "s"} — it needs {minDays}
            </div>
            <p className="mt-1 text-xs text-ink-soft">
              The deadline printed on it ({notice.cure_by ? formatDate(notice.cure_by) : "—"}) was
              worked out when the draft was written, not when it was{" "}
              {notice.served_at ? "served" : "being served"}. Counting from{" "}
              {notice.served_at ? formatDate(notice.served_at) : "today"} it falls short, and a
              notice that gives less than the statute requires can be thrown out.
              {notice.served_at
                ? " Consider re-serving a fresh one with a correct deadline."
                : " Rebuild it above before serving so the deadline is measured from today."}
            </p>
          </div>
        )}

        {/* Service + status controls (not printed) */}
        <div className="mt-6 space-y-6 print:hidden">
          <Card className="space-y-3 p-6">
            <h2 className="font-display text-lg font-semibold text-ink">
              Email to tenant
            </h2>
            <p className="text-sm text-ink-soft">
              Send a copy now (replies come to your inbox). This doesn&apos;t mark it served —
              use “Record service” below for that.
            </p>
            <NoticeEmailButton id={notice.id} email={recipientEmail} />
            {statusUi && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${statusUi.cls}`}>
                  {statusUi.label}
                </span>
                <span className="text-ink-faint">
                  {emailStatus?.to_email}
                  {emailStatus?.last_event_at ? ` · ${formatDate(emailStatus.last_event_at)}` : ""}
                </span>
              </div>
            )}
          </Card>

          <Card className="space-y-4 p-6">
            <h2 className="font-display text-lg font-semibold text-ink">
              Record service
            </h2>
            {notice.served_at ? (
              <div className="space-y-1 text-sm">
                <p className="text-ink-soft">
                  Served {formatDate(notice.served_at)}
                  {notice.served_method ? ` · ${humanize(notice.served_method)}` : ""}. You
                  can re-record below to correct it.
                </p>
                {notice.served_email && (
                  <p className="text-pine">✓ Emailed a copy to {notice.served_email}</p>
                )}
              </div>
            ) : (
              <p className="text-sm text-ink-soft">
                Record this <em>after</em> you&apos;ve posted or handed over the printed
                form. It starts the {minDays ?? 10}-day clock, sets the status to
                “served”, and emails the tenant a copy if we have an address.
              </p>
            )}
            <NoticeServeForm
              id={notice.id}
              servedAt={notice.served_at}
              servedMethod={notice.served_method}
              today={today}
            />
          </Card>

          <Card className="flex flex-wrap items-center justify-between gap-4 p-6">
            <div className="space-y-1">
              <h2 className="font-display text-lg font-semibold text-ink">
                Status
              </h2>
              {notice.amount_cents != null && (
                <p className="text-sm text-ink-soft">
                  Amount: {formatCents(notice.amount_cents)}
                  {notice.cure_by
                    ? ` · cure by ${formatDate(notice.cure_by)}`
                    : ""}
                </p>
              )}
            </div>
            <NoticeStatusControl id={notice.id} status={notice.status} />
          </Card>

          <p className="text-xs text-ink-faint">
            Not legal advice — for an eviction filing use Colorado JDF forms /
            your attorney.
          </p>
        </div>
      </Container>
    </main>
  );
}
