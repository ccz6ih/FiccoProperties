import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Button } from "@/components/ui";
import { PrintButton } from "@/components/print-button";
import { AgreementEmailForm, AgreementLandlordSign, AgreementPaperSign, AgreementSignaturePad } from "@/components/agreement-sign";
import { AgreementPaper, when, type PaperSignature } from "@/components/agreement-paper";
import { requireProfile, isStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { todayDenver, daysBetweenIso } from "@/lib/dates";
import {
  GIVEN_METHOD_LABEL,
  STAGE_TONE,
  VEHICLE_LINES,
  agreementStage,
  longDate,
  outcomeLabel,
  outcomeOptions,
  signUrl,
  stageLabel,
  wordingLocked,
  type AgreementKind,
  type Outcome,
  type VehicleDetails,
} from "@/lib/agreements";
import {
  clearAgreementGiven,
  clearAgreementOutcome,
  recordAgreementGiven,
  recordAgreementOutcome,
  removePaperSignature,
  setAgreementCancelled,
  updateAgreementVehicle,
  updateAgreementWording,
  withdrawLandlordSignature,
} from "@/app/(admin)/admin/agreements/actions";

export const metadata: Metadata = { title: "Written agreement" };
export const dynamic = "force-dynamic";

type Row = {
  id: string;
  unit_id: string;
  kind: AgreementKind;
  title: string;
  intro: string | null;
  terms: string[];
  deadline: string | null;
  prepared_on: string;
  vehicle: VehicleDetails;
  task_id: string | null;
  landlord_signed_name: string | null;
  landlord_signed_at: string | null;
  given_on: string | null;
  given_method: string | null;
  given_note: string | null;
  signed_doc_id: string | null;
  outcome: Outcome | null;
  outcome_on: string | null;
  outcome_note: string | null;
  cancelled_at: string | null;
  sign_token: string | null;
  emailed_to: string | null;
  emailed_at: string | null;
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
type Sig = PaperSignature & { ip: string | null };

const field =
  "w-full rounded-lg border border-clay-deep bg-white px-3 py-2 text-base text-ink focus:border-pine focus:outline-none focus:ring-2 focus:ring-pine/30";

export default async function AgreementDetail({ params }: { params: Promise<{ id: string }> }) {
  const { profile } = await requireProfile("/admin/agreements");
  if (!isStaff(profile)) redirect("/portal");

  const { id } = await params;
  const supabase = await createClient();
  const db = supabase as unknown as SupabaseClient;

  const [{ data: a }, { data: sigRows }] = await Promise.all([
    db
      .from("agreements")
      .select(
        "id, unit_id, kind, title, intro, terms, deadline, prepared_on, vehicle, task_id, landlord_signed_name, landlord_signed_at, given_on, given_method, given_note, signed_doc_id, outcome, outcome_on, outcome_note, cancelled_at, sign_token, emailed_to, emailed_at, units:unit_id(label, properties(name, address_line1, city, state, postal_code))"
      )
      .eq("id", id)
      .maybeSingle<Row>(),
    db
      .from("agreement_signatures")
      .select("id, role, signed_name, method, signed_on, signed_at, signature_png, ip")
      .eq("agreement_id", id)
      .order("created_at", { ascending: true })
      .returns<Sig[]>(),
  ]);
  if (!a) redirect("/admin/agreements");

  const sigs = sigRows ?? [];

  // Where the email form starts: the address it last went to, else the one on file.
  const { data: occ } = await db
    .from("unit_occupancy")
    .select("tenant_email")
    .eq("unit_id", a.unit_id)
    .maybeSingle<{ tenant_email: string | null }>();
  const defaultEmail = a.emailed_to ?? occ?.tenant_email ?? "";

  let signedDocUrl: string | null = null;
  if (a.signed_doc_id) {
    const { data: doc } = await db
      .from("lease_documents")
      .select("path")
      .eq("id", a.signed_doc_id)
      .maybeSingle<{ path: string }>();
    if (doc?.path) {
      const { data: signed } = await createAdminClient().storage.from("lease-docs").createSignedUrl(doc.path, 3600);
      signedDocUrl = signed?.signedUrl ?? null;
    }
  }

  const today = todayDenver();
  const stage = agreementStage({ ...a, signatureCount: sigs.length });
  const locked = wordingLocked({
    landlord_signed_at: a.landlord_signed_at,
    signatureCount: sigs.length,
    emailed_at: a.emailed_at,
  });
  const closed = !!a.cancelled_at || !!a.outcome;
  const p = a.units?.properties;
  const home = `${p?.name ?? ""} ${a.units?.label ?? ""}`.trim();
  const address = [p?.address_line1, p?.city, [p?.state, p?.postal_code].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");
  const daysLeft = a.deadline ? daysBetweenIso(today, a.deadline) : null;
  const isPlates = a.kind === "vehicle_plates";

  return (
    <div
      className="mx-auto max-w-3xl print:max-w-none"
      style={{ WebkitPrintColorAdjust: "exact", printColorAdjust: "exact" } as React.CSSProperties}
    >
      <style>{`@page { size: letter; margin: 0.55in 0.6in; }`}</style>

      {/* ── Controls (never printed) ───────────────────────────────────── */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex items-center gap-4 text-sm font-medium">
          <Link href="/admin/agreements" className="text-pine hover:text-pine-dark">← All agreements</Link>
          <Link href={`/admin/units/${a.unit_id}`} className="text-ink-soft hover:text-pine">{home} →</Link>
        </div>
        <PrintButton label="Print" />
      </div>

      <section className="mb-6 rounded-2xl border border-clay bg-white p-6 print:hidden">
        <div className="flex flex-wrap items-center gap-3">
          <span className={`rounded-full px-3 py-1 text-sm font-semibold ${STAGE_TONE[stage]}`}>
            {stageLabel(stage, a.kind)}
          </span>
          {a.deadline && !closed && (
            <span className="text-base text-ink">
              Deadline <strong>{longDate(a.deadline, true)}</strong>
              {daysLeft !== null && (
                <span className={daysLeft < 0 ? "text-terracotta-dark" : "text-ink-soft"}>
                  {" "}
                  · {daysLeft > 1 ? `${daysLeft} days away` : daysLeft === 1 ? "tomorrow" : daysLeft === 0 ? "today" : `${-daysLeft} days ago`}
                </span>
              )}
            </span>
          )}
        </div>

        {a.cancelled_at ? (
          <p className="mt-4 text-base text-ink-soft">This agreement was cancelled on {when(a.cancelled_at)}.</p>
        ) : (
          <ol className="mt-5 space-y-5">
            {/* 1. Details */}
            {!locked && (
              <Step n={1} title="Check the paper" done={false}>
                {isPlates && (
                  <details className="group" open>
                    <summary className="cursor-pointer text-sm font-medium text-pine">
                      Vehicle details (optional — anything left blank prints as a line they fill in)
                    </summary>
                    <VehicleForm id={a.id} vehicle={a.vehicle} />
                  </details>
                )}
                <details className="mt-3">
                  <summary className="cursor-pointer text-sm font-medium text-pine">Change the wording</summary>
                  <form action={updateAgreementWording} className="mt-3 space-y-3">
                    <input type="hidden" name="id" value={a.id} />
                    <label className="block space-y-1">
                      <span className="text-sm font-medium text-ink">Title</span>
                      <input name="title" defaultValue={a.title} className={field} required />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-sm font-medium text-ink">Deadline</span>
                      <input name="deadline" type="date" defaultValue={a.deadline ?? ""} className={field} />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-sm font-medium text-ink">Opening paragraph</span>
                      <textarea name="intro" defaultValue={a.intro ?? ""} rows={5} className={field} />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-sm font-medium text-ink">Terms — one per line</span>
                      <textarea name="terms" defaultValue={a.terms.join("\n")} rows={10} className={field} required />
                    </label>
                    <Button type="submit" variant="outline">Save wording</Button>
                  </form>
                </details>
              </Step>
            )}

            {/* 2. We sign */}
            <Step n={locked ? 1 : 2} title="Sign it for 38th Ave Properties" done={!!a.landlord_signed_at}>
              {a.landlord_signed_at ? (
                <div className="flex flex-wrap items-center gap-3 text-base text-ink">
                  <span>
                    Signed by <strong>{a.landlord_signed_name}</strong> on {when(a.landlord_signed_at)}.
                  </span>
                  {!a.given_on && sigs.length === 0 && (
                    <form action={withdrawLandlordSignature}>
                      <input type="hidden" name="id" value={a.id} />
                      <button className="text-sm font-medium text-ink-faint underline hover:text-ink">
                        Take back to change the wording
                      </button>
                    </form>
                  )}
                </div>
              ) : (
                <AgreementLandlordSign id={a.id} defaultName={profile?.full_name ?? ""} />
              )}
            </Step>

            {/* 3. Their copy */}
            <Step n={locked ? 2 : 3} title="Give them their copy" done={!!a.given_on}>
              {a.given_on ? (
                <div className="flex flex-wrap items-center gap-3 text-base text-ink">
                  <span>
                    Given {longDate(a.given_on)}, {GIVEN_METHOD_LABEL[a.given_method ?? "other"]}
                    {a.given_note ? ` (${a.given_note})` : ""}.
                  </span>
                  {!a.outcome && (
                    <form action={clearAgreementGiven}>
                      <input type="hidden" name="id" value={a.id} />
                      <button className="text-sm font-medium text-ink-faint underline hover:text-ink">Undo</button>
                    </form>
                  )}
                </div>
              ) : (
                <>
                  <p className="text-sm text-ink-soft">
                    Print two copies: one for them, one for the office. Then record when it reached them.
                  </p>
                  <div className="mt-2"><PrintButton label="Print two copies" /></div>
                  <form action={recordAgreementGiven} className="mt-4 grid gap-3 sm:grid-cols-3">
                    <input type="hidden" name="id" value={a.id} />
                    <label className="block space-y-1">
                      <span className="text-sm font-medium text-ink">Date</span>
                      <input name="given_on" type="date" defaultValue={today} className={field} required />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-sm font-medium text-ink">How</span>
                      <select name="given_method" defaultValue="hand" className={field}>
                        <option value="hand">Handed to them</option>
                        <option value="door">Taped to the door</option>
                        <option value="mail">Mailed</option>
                        <option value="other">Other</option>
                      </select>
                    </label>
                    <label className="block space-y-1">
                      <span className="text-sm font-medium text-ink">Note (optional)</span>
                      <input name="given_note" placeholder="e.g. left with an adult at the door" className={field} />
                    </label>
                    <div className="sm:col-span-3">
                      <Button type="submit" variant="outline">Record it</Button>
                    </div>
                  </form>
                </>
              )}
            </Step>

            {/* 4. They sign */}
            <Step n={locked ? 3 : 4} title="They sign" done={sigs.length > 0}>
              {sigs.length > 0 && (
                <ul className="mb-3 space-y-1.5 text-base text-ink">
                  {sigs.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center gap-2">
                      <span>
                        <strong>{s.signed_name}</strong>
                        {s.role === "owner" ? " (vehicle owner)" : ""} —{" "}
                        {s.method === "device" && s.signed_at
                          ? `signed in person on a device ${when(s.signed_at)}`
                          : s.method === "link" && s.signed_at
                            ? `signed online from the emailed link ${when(s.signed_at)}`
                            : `signed the paper ${longDate(s.signed_on)}`}
                      </span>
                      {s.method === "paper" && !a.outcome && (
                        <form action={removePaperSignature}>
                          <input type="hidden" name="id" value={a.id} />
                          <input type="hidden" name="signature_id" value={s.id} />
                          <button className="text-xs font-medium text-ink-faint underline hover:text-ink">Remove</button>
                        </form>
                      )}
                    </li>
                  ))}
                  {signedDocUrl && (
                    <li>
                      <a href={signedDocUrl} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-pine hover:underline">
                        View the signed paper →
                      </a>
                    </li>
                  )}
                </ul>
              )}
              {!a.outcome && (
                <div className="space-y-3">
                  {a.emailed_at && (
                    <p className="text-base text-ink">
                      Emailed to <strong>{a.emailed_to}</strong> on {when(a.emailed_at)}
                      {sigs.length === 0 ? " — waiting for them to sign." : "."}
                    </p>
                  )}
                  <details className="rounded-xl border border-clay p-4" open={!a.emailed_at && sigs.length === 0}>
                    <summary className="cursor-pointer text-base font-medium text-ink">
                      {a.emailed_at ? "Email it again" : "Email them a link to sign"}{" "}
                      <span className="font-normal text-ink-faint">— they sign on their own phone</span>
                    </summary>
                    <div className="mt-4">
                      <AgreementEmailForm id={a.id} defaultEmail={defaultEmail} />
                      {a.sign_token && (
                        <p className="mt-3 text-xs text-ink-faint">
                          Their private signing link (you can also text it to them):{" "}
                          <a href={signUrl(a.sign_token)} target="_blank" rel="noopener noreferrer" className="break-all text-pine underline">
                            {signUrl(a.sign_token)}
                          </a>
                        </p>
                      )}
                    </div>
                  </details>
                  <details className="rounded-xl border border-clay p-4">
                    <summary className="cursor-pointer text-base font-medium text-ink">
                      Sign now on this phone <span className="font-normal text-ink-faint">— hand it to them</span>
                    </summary>
                    <div className="mt-4">
                      <p className="mb-3 text-sm text-ink-soft">
                        Let them read the agreement below first (scroll down), then sign here. Each person signs separately.
                      </p>
                      <AgreementSignaturePad id={a.id} />
                    </div>
                  </details>
                  <details className="rounded-xl border border-clay p-4">
                    <summary className="cursor-pointer text-base font-medium text-ink">
                      They signed the paper <span className="font-normal text-ink-faint">— record it and add a photo</span>
                    </summary>
                    <div className="mt-4">
                      <AgreementPaperSign id={a.id} today={today} />
                    </div>
                  </details>
                </div>
              )}
            </Step>

            {/* 5. The day */}
            <Step
              n={locked ? 4 : 5}
              title={a.deadline ? `On ${longDate(a.deadline, true)}: check` : "Check it was done"}
              done={!!a.outcome}
            >
              {a.outcome ? (
                <div className="flex flex-wrap items-center gap-3 text-base text-ink">
                  <span>
                    <strong>{outcomeLabel(a.kind, a.outcome)}</strong>
                    {a.outcome_on ? ` — ${longDate(a.outcome_on)}` : ""}
                    {a.outcome_note ? `. ${a.outcome_note}` : ""}
                  </span>
                  <form action={clearAgreementOutcome}>
                    <input type="hidden" name="id" value={a.id} />
                    <button className="text-sm font-medium text-ink-faint underline hover:text-ink">Undo</button>
                  </form>
                </div>
              ) : (
                <form action={recordAgreementOutcome} className="space-y-3">
                  <input type="hidden" name="id" value={a.id} />
                  <fieldset className="flex flex-wrap gap-2">
                    <legend className="mb-1.5 text-sm font-medium text-ink">What did you find?</legend>
                    {outcomeOptions(a.kind).map((o) => (
                      <label key={o.value} className="flex cursor-pointer items-center gap-2 rounded-full border border-clay-deep px-4 py-2 text-base text-ink has-[:checked]:border-pine has-[:checked]:bg-pine/10">
                        <input type="radio" name="outcome" value={o.value} required className="accent-pine" />
                        {o.label}
                      </label>
                    ))}
                  </fieldset>
                  {isPlates && (
                    <div className="grid gap-3 sm:grid-cols-3">
                      <label className="block space-y-1">
                        <span className="text-sm font-medium text-ink">Plate number (if on)</span>
                        <input name="plate" className={`${field} uppercase`} autoComplete="off" />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-sm font-medium text-ink">State</span>
                        <input name="plate_state" defaultValue="CO" maxLength={2} className={`${field} uppercase`} />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-sm font-medium text-ink">Expires</span>
                        <input name="plate_expires" type="month" className={field} />
                      </label>
                    </div>
                  )}
                  <div className="grid gap-3 sm:grid-cols-3">
                    <label className="block space-y-1">
                      <span className="text-sm font-medium text-ink">Date you checked</span>
                      <input name="outcome_on" type="date" defaultValue={today} className={field} required />
                    </label>
                    <label className="block space-y-1 sm:col-span-2">
                      <span className="text-sm font-medium text-ink">Note (if not done: what happens next)</span>
                      <input name="outcome_note" className={field} />
                    </label>
                  </div>
                  <p className="text-xs text-ink-faint">
                    Saving closes the task on the board and adds a line to this home&apos;s history.
                    {isPlates ? " A plate you enter goes onto the home's vehicle record." : ""}
                  </p>
                  <Button type="submit">Record what happened</Button>
                </form>
              )}
            </Step>
          </ol>
        )}

        <form action={setAgreementCancelled} className="mt-6 border-t border-clay pt-4">
          <input type="hidden" name="id" value={a.id} />
          <input type="hidden" name="cancel" value={a.cancelled_at ? "0" : "1"} />
          <button className="text-sm font-medium text-ink-faint underline hover:text-ink">
            {a.cancelled_at ? "Reopen this agreement" : "Cancel this agreement"}
          </button>
        </form>
      </section>

      {/* ── The paper ──────────────────────────────────────────────────── */}
      <AgreementPaper
        a={a}
        sigs={sigs}
        home={home}
        unitLabel={a.units?.label ?? ""}
        letterhead={`${p?.name ? `${p.name} · ` : ""}${address}`}
      />
    </div>
  );
}

function Step({ n, title, done, children }: { n: number; title: string; done: boolean; children: React.ReactNode }) {
  return (
    <li className="flex gap-4">
      <span
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${
          done ? "bg-pine text-cream" : "border-2 border-pine text-pine"
        }`}
      >
        {done ? "✓" : n}
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="mb-2 font-display text-lg font-semibold text-ink">{title}</h3>
        {children}
      </div>
    </li>
  );
}

function VehicleForm({ id, vehicle }: { id: string; vehicle: VehicleDetails }) {
  return (
    <form action={updateAgreementVehicle} className="mt-3 grid gap-3 sm:grid-cols-2">
      <input type="hidden" name="id" value={id} />
      {VEHICLE_LINES.map((l) => (
        <label key={l.key} className="block space-y-1">
          <span className="text-sm font-medium text-ink">
            {l.label}
            {l.hint ? <span className="font-normal text-ink-faint"> ({l.hint})</span> : null}
          </span>
          <input name={`v_${l.key}`} defaultValue={vehicle?.[l.key] ?? ""} className={field} autoComplete="off" />
        </label>
      ))}
      <div className="sm:col-span-2">
        <Button type="submit" variant="outline">Save vehicle details</Button>
      </div>
    </form>
  );
}
