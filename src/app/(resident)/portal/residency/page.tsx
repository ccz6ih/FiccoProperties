/**
 * "I need something that proves I live here."
 *
 * The DMV wants two proofs of address, a school wants one to enrol a child, a
 * benefits office wants one before it will open a file. Each of those was a
 * phone call and a trip to the office for a letter stating facts we already
 * hold, so the resident issues it themselves.
 *
 * Nothing here is gated on the rent account. Someone behind on rent is often
 * precisely the person who needs this for a job or a benefits claim, and
 * withholding it would be both punitive and self-defeating.
 */
import Link from "next/link";
import { Card } from "@/components/ui";
import { PageHeader } from "@/components/dashboard-ui";
import { requireProfile } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { getResidentUnitId } from "@/lib/occupancy";
import { formatDate } from "@/lib/format";
import { todayDenver } from "@/lib/dates";
import { RESIDENCY_LETTER_DAYS, OFFICE_PHONE } from "@/lib/residency-letter";
import type { SupabaseClient } from "@supabase/supabase-js";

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

export default async function ResidencyPage() {
  const { user } = await requireProfile("/portal/residency");
  const unitId = await getResidentUnitId(user.id);

  const admin = createAdminClient() as unknown as SupabaseClient;

  const [{ data: unit }, { data: occ }, { data: profile }] = await Promise.all([
    unitId
      ? admin
          .from("units")
          .select("label, properties(name, address_line1, city, state, postal_code)")
          .eq("id", unitId)
          .maybeSingle<UnitRow>()
      : Promise.resolve({ data: null }),
    unitId
      ? admin
          .from("unit_occupancy")
          .select("tenant_name, move_in_date, move_out_date")
          .eq("unit_id", unitId)
          .maybeSingle<{
            tenant_name: string | null;
            move_in_date: string | null;
            move_out_date: string | null;
          }>()
      : Promise.resolve({ data: null }),
    admin
      .from("profiles")
      .select("full_name")
      .eq("id", user.id)
      .maybeSingle<{ full_name: string | null }>(),
  ]);

  const today = todayDenver();
  const ended = !!occ?.move_out_date && occ.move_out_date < today;
  const available = !!unitId && !!unit && !ended;

  const name = profile?.full_name?.trim() || occ?.tenant_name?.trim() || "—";
  const p = unit?.properties ?? null;
  const street = unit
    ? [p?.address_line1, unit.label].filter(Boolean).join(", ")
    : "—";
  const region =
    [p?.city, [p?.state, p?.postal_code].filter(Boolean).join(" ")]
      .filter(Boolean)
      .join(", ") || "";

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <PageHeader
        title="Proof of residency"
        subtitle="A signed letter confirming you live here — issue it yourself, any time."
      />

      {!available ? (
        <Card className="mt-6 p-6">
          <div className="font-display text-lg font-semibold text-ink">
            We can&apos;t issue this one automatically
          </div>
          <p className="mt-2 text-ink-soft">
            {ended
              ? "Our records show your tenancy with us has ended. We can still write a letter confirming the dates you lived here — that one is done by hand."
              : "We don't have a current home linked to your account yet."}{" "}
            Please call the office on{" "}
            <span className="font-semibold text-ink">{OFFICE_PHONE}</span> and
            we&apos;ll sort it out.
          </p>
        </Card>
      ) : (
        <>
          <Card className="mt-6 overflow-hidden">
            <div className="border-b border-clay bg-sand/50 px-6 py-4">
              <div className="font-display text-lg font-semibold text-ink">
                What the letter will say
              </div>
              <div className="text-sm text-ink-soft">
                Only these facts, exactly as we hold them. If anything here is
                wrong, tell us before you use it.
              </div>
            </div>
            <dl className="divide-y divide-clay">
              {[
                ["Resident", name],
                ["Address", [street, region].filter(Boolean).join(" · ")],
                [
                  "Residing since",
                  occ?.move_in_date ? formatDate(occ.move_in_date) : "not on file",
                ],
                ["Status", "Current resident"],
              ].map(([label, value]) => (
                <div
                  key={label}
                  className="flex flex-wrap gap-x-4 gap-y-1 px-6 py-3"
                >
                  <dt className="w-36 shrink-0 text-sm text-ink-soft">{label}</dt>
                  <dd className="font-medium text-ink">{value}</dd>
                </div>
              ))}
            </dl>
          </Card>

          <Card className="mt-6 p-6">
            <div className="font-display text-lg font-semibold text-ink">
              Get your letter
            </div>
            <p className="mt-2 text-ink-soft">
              It opens as a PDF you can print or email straight to whoever asked
              for it. Good for {RESIDENCY_LETTER_DAYS} days from today.
            </p>

            <div className="mt-5 flex flex-col gap-3 sm:flex-row">
              <Link
                href="/portal/residency/letter"
                target="_blank"
                className="rounded-lg bg-pine px-5 py-3 text-center font-semibold text-white hover:bg-pine/90"
              >
                Open my letter
              </Link>
              <Link
                href="/portal/residency/letter?rent=1"
                target="_blank"
                className="rounded-lg border border-clay px-5 py-3 text-center font-semibold text-ink hover:bg-sand/60"
              >
                Include my monthly rent
              </Link>
            </div>

            <p className="mt-4 text-sm text-ink-soft">
              Most places only need your name and address — use the first
              button. Benefits offices and housing programmes usually want the
              rent amount too; use the second only when you&apos;ve been asked
              for it.
            </p>
          </Card>

          <Card className="mt-6 p-6">
            <div className="font-display text-base font-semibold text-ink">
              If they ask whether it&apos;s genuine
            </div>
            <p className="mt-2 text-ink-soft">
              Each letter carries a reference number. Whoever receives it can
              call us on{" "}
              <span className="font-semibold text-ink">{OFFICE_PHONE}</span> and
              we&apos;ll confirm we issued it. A few offices still insist on a
              signature in ink — if yours does, print the letter and bring it in
              and we&apos;ll sign it on the spot.
            </p>
          </Card>
        </>
      )}
    </div>
  );
}
