import { notFound } from "next/navigation";
import type { Metadata } from "next";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Container } from "@/components/ui";
import { PrintButton } from "@/components/print-button";
import { AgreementPaper, when, type PaperAgreement, type PaperSignature } from "@/components/agreement-paper";
import { AgreementLinkPad } from "@/components/agreement-sign";
import { createAdminClient } from "@/lib/supabase/admin";
import { SIGN_TOKEN_RE } from "@/lib/agreements";
import { RENT_DROPBOX } from "@/lib/rent-dropbox";

// The link is the key: keep it out of search engines and other sites' logs.
export const metadata: Metadata = {
  title: "Please read and sign",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export const dynamic = "force-dynamic";

type Row = PaperAgreement & {
  id: string;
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

/**
 * The page a household opens from their email: the agreement, exactly as it
 * prints, and a pad to sign it with a finger. No login — the private link is
 * the key — and nothing here reads anything but this one agreement.
 */
export default async function SignAgreement({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!SIGN_TOKEN_RE.test(token)) notFound();

  const db = createAdminClient() as unknown as SupabaseClient;
  const { data: a } = await db
    .from("agreements")
    .select(
      "id, kind, title, intro, terms, prepared_on, vehicle, landlord_signed_name, landlord_signed_at, given_on, given_method, outcome, outcome_on, outcome_note, cancelled_at, units:unit_id(label, properties(name, address_line1, city, state, postal_code))"
    )
    .eq("sign_token", token)
    .maybeSingle<Row>();
  if (!a) notFound();

  const { data: sigRows } = await db
    .from("agreement_signatures")
    .select("id, role, signed_name, method, signed_on, signed_at, signature_png")
    .eq("agreement_id", a.id)
    .order("created_at", { ascending: true })
    .returns<PaperSignature[]>();
  const sigs = sigRows ?? [];

  const p = a.units?.properties;
  const home = `${p?.name ?? ""} ${a.units?.label ?? ""}`.trim();
  const address = [p?.address_line1, p?.city, [p?.state, p?.postal_code].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");
  const open = !a.cancelled_at && !a.outcome;

  return (
    <main
      className="min-h-dvh bg-cream py-8 print:bg-white print:py-0"
      style={{ WebkitPrintColorAdjust: "exact", printColorAdjust: "exact" } as React.CSSProperties}
    >
      <style>{`@page { size: letter; margin: 0.55in 0.6in; }`}</style>
      <Container className="max-w-3xl space-y-5">
        <section className="rounded-2xl bg-pine px-6 py-5 text-cream print:hidden">
          <div className="font-display text-xl font-semibold">38th Ave Properties</div>
          {a.cancelled_at ? (
            <p className="mt-2 text-base">This agreement was cancelled. There&apos;s nothing to sign.</p>
          ) : a.outcome ? (
            <p className="mt-2 text-base">This agreement is complete. You can read or print it below.</p>
          ) : (
            <p className="mt-2 text-base leading-relaxed">
              Please read the agreement below, then sign at the bottom. It takes about a minute.
            </p>
          )}
        </section>

        <AgreementPaper
          a={a}
          sigs={sigs}
          home={home}
          unitLabel={a.units?.label ?? ""}
          letterhead={`${p?.name ? `${p.name} · ` : ""}${address}`}
          showOffice={false}
        />

        {open && (
          <section className="rounded-2xl border border-clay bg-white p-6 print:hidden">
            <h2 className="font-display text-xl font-semibold text-ink">Sign here</h2>
            {sigs.length > 0 && (
              <ul className="mt-2 space-y-1 text-base text-ink-soft">
                {sigs.map((s) => (
                  <li key={s.id}>
                    ✓ <strong className="text-ink">{s.signed_name}</strong> signed
                    {s.signed_at ? ` ${when(s.signed_at)}` : ""}
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 mb-4 text-sm text-ink-soft">
              Each person signs separately. Signing here is the same as signing the paper copy. We keep the time
              you signed and the device you used, as a record.
            </p>
            <AgreementLinkPad token={token} />
          </section>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pb-6 text-sm text-ink-soft print:hidden">
          <span>
            Questions? Reply to the email, or call {RENT_DROPBOX.phone}.
          </span>
          <PrintButton label="Print or save a copy" />
        </div>
      </Container>
    </main>
  );
}
