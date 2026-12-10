import Link from "next/link";
import { notFound } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Card, Button } from "@/components/ui";
import { PageHeader, StatusPill } from "@/components/dashboard-ui";
import { LeaseTimeline, type LeaseEvent } from "@/components/lease-timeline";
import { LeaseTermsEditor } from "@/components/lease-terms-editor";
import { LeaseSignersCard } from "@/components/lease-signers-card";
import { ActionFeedbackButton } from "@/components/action-feedback-button";
import { formatCents, formatDate } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import {
  getLeaseSigners,
  ensurePrimarySigner,
  outstandingSigners,
  signerNames,
} from "@/lib/lease-signers";
import {
  sendForSignature,
  endLease,
  terminateLease,
  setupTenancy,
  createProratedCharge,
} from "@/app/(admin)/admin/leases/actions";

type LeaseDetail = {
  id: string;
  resident_id: string | null;
  rent_cents: number;
  deposit_cents: number;
  start_date: string;
  end_date: string | null;
  status: string;
  terms: string | null;
  signature_name: string | null;
  signature_ip: string | null;
  signed_at: string | null;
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
  profiles: { full_name: string | null; email: string | null } | null;
};

export default async function LeaseDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();

  const { data: lease } = await supabase
    .from("leases")
    .select(
      "id, resident_id, rent_cents, deposit_cents, start_date, end_date, status, terms, signature_name, signature_ip, signed_at, units(label, properties(name, address_line1, city, state, postal_code)), profiles(full_name, email)"
    )
    .eq("id", id)
    .maybeSingle<LeaseDetail>();

  if (!lease) notFound();

  // lease_events isn't in the generated types yet — use a loose handle.
  const db = supabase as unknown as SupabaseClient;

  // Everyone who has to sign. Older leases get their primary tenant added on
  // first view, so a lease made before co-signing existed still works.
  const residentId = lease.resident_id ?? null;
  if (residentId) await ensurePrimarySigner(db, id, residentId);
  const signerRows = await getLeaseSigners(db, id);

  // The Actions panel used to name only the primary tenant, so a two-name lease
  // looked like a one-name lease and you couldn't tell who the button would
  // actually write to. Name everyone it will send to, and everyone it can't.
  const waitingOn = outstandingSigners(signerRows);
  const signedAlready = signerRows.filter((s) => !!s.signed_at);
  const waitingOnNames = signerNames(waitingOn) || "the resident";
  const noEmailNames = signerNames(waitingOn.filter((s) => !s.profiles?.email?.trim()));
  const { data: events } = await db
    .from("lease_events")
    .select("id, type, note, created_at, actor_id, profiles(full_name)")
    .eq("lease_id", id)
    .order("created_at", { ascending: false })
    .returns<LeaseEvent[]>();

  // Guardrail: the linked unit's label should appear in the lease terms.
  const unitLabel = lease.units?.label ?? "";
  const termsText = lease.terms ?? "";
  const escaped = unitLabel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const labelInTerms =
    !unitLabel ||
    new RegExp(`(^|[^0-9A-Za-z])${escaped}([^0-9A-Za-z]|$)`).test(termsText);
  const unitMismatch = !!termsText.trim() && !labelInTerms;

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Lease"
        subtitle={`${signerNames(signerRows) || lease.profiles?.full_name || "Resident"} · ${lease.units?.properties?.name ?? ""} ${lease.units?.label ?? ""}`}
        action={
          <Link href="/admin/leases" className="text-sm text-pine hover:underline">
            ← Back to leases
          </Link>
        }
      />

      {unitMismatch && (
        <div className="mb-6 rounded-xl border border-terracotta/40 bg-terracotta-soft px-4 py-3 text-sm text-terracotta-dark">
          ⚠ <strong>Unit mismatch.</strong> This lease is linked to{" "}
          <strong>{lease.units?.properties?.name} · {lease.units?.label}</strong>, but that unit isn&apos;t
          named in the lease terms below. Double‑check the unit — the link and the terms should match.
          Re‑generate the terms for this unit, or re‑link the lease to the correct unit.
        </div>
      )}

      <div className="grid gap-6 md:grid-cols-3">
        <div className="space-y-6 md:col-span-2">
          <Card className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-clay bg-sand/50 px-6 py-4">
              <div className="font-display text-lg font-semibold text-ink">
                {lease.units?.properties?.name} · {lease.units?.label}
              </div>
              <StatusPill value={lease.status} />
            </div>
            <dl className="grid grid-cols-2 gap-px bg-clay">
              <Detail label="Resident" value={lease.profiles?.full_name ?? "—"} />
              <Detail label="Email" value={lease.profiles?.email ?? "—"} />
              <Detail label="Monthly rent" value={formatCents(lease.rent_cents)} />
              <Detail label="Deposit" value={formatCents(lease.deposit_cents)} />
              <Detail label="Start date" value={formatDate(lease.start_date)} />
              <Detail
                label="End date"
                value={lease.end_date ? formatDate(lease.end_date) : "—"}
              />
            </dl>
          </Card>

          <Card className="p-6">
            <h2 className="mb-3 font-display text-lg font-semibold text-ink">Terms</h2>
            {lease.status === "draft" ? (
              <LeaseTermsEditor
                leaseId={lease.id}
                initialTerms={lease.terms}
                regen={{
                  tenantName: lease.profiles?.full_name ?? null,
                  propertyName: lease.units?.properties?.name ?? null,
                  unitLabel: lease.units?.label ?? null,
                  rentDollars: String(lease.rent_cents / 100),
                  depositDollars: String(lease.deposit_cents / 100),
                  startDate: lease.start_date,
                  endDate: lease.end_date,
                  addressLine1: lease.units?.properties?.address_line1 ?? null,
                  city: lease.units?.properties?.city ?? null,
                  state: lease.units?.properties?.state ?? null,
                  postalCode: lease.units?.properties?.postal_code ?? null,
                }}
              />
            ) : (
              <div className="max-h-80 overflow-y-auto rounded-xl border border-clay bg-cream px-4 py-3 text-sm leading-relaxed text-ink-soft whitespace-pre-wrap">
                {lease.terms?.trim() || "No terms have been added to this lease."}
              </div>
            )}
          </Card>

          <Card className="p-6">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-ink">
                Signature record
              </h2>
              <a
                href={`/lease-print?id=${lease.id}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm font-medium text-pine hover:underline"
              >
                Print / Save as PDF →
              </a>
            </div>
            <LeaseSignersCard
              leaseId={lease.id}
              primaryProfileId={residentId}
              leaseSigned={!!lease.signed_at}
              signers={signerRows.map((s) => ({
                id: s.id,
                profile_id: s.profile_id,
                signed_at: s.signed_at,
                signature_name: s.signature_name,
                name: s.profiles?.full_name ?? null,
                email: s.profiles?.email ?? null,
              }))}
            />

            {lease.signed_at && (
              <dl className="mt-4 space-y-1.5 border-t border-clay pt-4 text-sm">
                <RecordRow label="Fully signed" value={formatDate(lease.signed_at)} />
                <RecordRow label="Last signature from" value={lease.signature_ip ?? "—"} />
              </dl>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="p-6">
            <h2 className="mb-4 font-display text-lg font-semibold text-ink">Actions</h2>
            <div className="space-y-3">
              {lease.status === "draft" && (
                <ActionFeedbackButton
                  action={sendForSignature}
                  hidden={<input type="hidden" name="id" value={lease.id} />}
                  label="Send for signature"
                  successLabel="Sign link sent"
                  sendingLabel="Sending…"
                  variant="primary"
                />
              )}

              {lease.status === "pending_signature" && (
                <div className="space-y-2">
                  <p className="rounded-xl border border-clay bg-cream px-4 py-2.5 text-sm text-ink-soft">
                    {waitingOn.length > 0 ? (
                      <>
                        Waiting on <strong>{waitingOnNames}</strong> to sign
                        {signedAlready.length > 0 && (
                          <>
                            {" "}
                            — {signerNames(signedAlready)}{" "}
                            {signedAlready.length === 1 ? "has" : "have"} signed
                          </>
                        )}
                        . The lease only becomes active once everyone has signed.
                      </>
                    ) : (
                      <>Everyone named on this lease has signed.</>
                    )}
                  </p>
                  {waitingOn.length > 0 && (
                    <ActionFeedbackButton
                      action={sendForSignature}
                      hidden={<input type="hidden" name="id" value={lease.id} />}
                      label={`Send sign link to ${waitingOnNames}`}
                      successLabel="Sign link sent"
                      sendingLabel="Sending…"
                      variant="outline"
                    />
                  )}
                  {noEmailNames && (
                    <p className="rounded-xl border border-terracotta/40 bg-terracotta-soft px-4 py-2.5 text-sm text-terracotta-dark">
                      No email on file for <strong>{noEmailNames}</strong> — they can
                      only sign on paper until you add one.
                    </p>
                  )}
                </div>
              )}

              {lease.status === "active" && (
                <form action={endLease}>
                  <input type="hidden" name="id" value={lease.id} />
                  <Button type="submit" variant="outline" className="w-full">
                    End lease
                  </Button>
                </form>
              )}

              {(lease.status === "active" ||
                lease.status === "draft" ||
                lease.status === "pending_signature") && (
                <form action={terminateLease} className="space-y-2">
                  <input type="hidden" name="id" value={lease.id} />
                  <input
                    name="note"
                    placeholder="Reason (optional)"
                    className="w-full rounded-xl border border-clay-deep bg-white/80 px-4 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:border-pine focus:outline-none focus:ring-2 focus:ring-pine/30"
                  />
                  <Button type="submit" variant="accent" className="w-full">
                    Terminate lease
                  </Button>
                </form>
              )}

              {(lease.status === "ended" || lease.status === "terminated") && (
                <p className="rounded-xl border border-clay bg-cream px-4 py-2.5 text-sm text-ink-soft">
                  This lease is closed.
                </p>
              )}
            </div>
          </Card>

          {lease.status === "active" && (
            <Card className="p-6">
              <h2 className="mb-3 font-display text-lg font-semibold text-ink">
                Move-in &amp; keys
              </h2>
              <form className="space-y-3">
                <input type="hidden" name="id" value={lease.id} />
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-ink-soft">Move-in date</span>
                  <input
                    type="date"
                    name="move_in_date"
                    defaultValue={lease.start_date}
                    className="w-full rounded-xl border border-clay-deep bg-white/80 px-4 py-2.5 text-sm text-ink focus:border-pine focus:outline-none focus:ring-2 focus:ring-pine/30"
                  />
                </label>
                <Button
                  type="submit"
                  formAction={setupTenancy}
                  variant="primary"
                  className="w-full"
                >
                  Save move-in &amp; set up tenancy
                </Button>
                <Button
                  type="submit"
                  formAction={createProratedCharge}
                  variant="outline"
                  className="w-full"
                >
                  Create prorated first-month charge
                </Button>
              </form>
              <p className="mt-3 text-xs text-ink-faint">
                &ldquo;Set up tenancy&rdquo; links this unit to the resident (their portal,
                statements, maintenance) and marks it occupied. Proration charges only the
                days from move-in through the end of that month.
              </p>
            </Card>
          )}

          <Card className="p-6">
            <h2 className="mb-4 font-display text-lg font-semibold text-ink">Activity</h2>
            <LeaseTimeline events={events ?? []} />
          </Card>
        </div>
      </div>
    </div>
  );
}

function Detail({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="bg-cream px-6 py-4">
      <dt className="text-xs uppercase tracking-wide text-ink-faint">{label}</dt>
      <dd className="mt-1 font-medium text-ink">{value}</dd>
    </div>
  );
}

function RecordRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-ink-faint">{label}</dt>
      <dd className="font-medium text-ink">{value}</dd>
    </div>
  );
}
