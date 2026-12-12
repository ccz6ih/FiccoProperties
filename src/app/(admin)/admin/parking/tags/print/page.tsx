import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Button } from "@/components/ui";
import { PrintButton } from "@/components/print-button";
import { requireProfile, isStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { denverDateTimeInput, denverInputToDate } from "@/lib/dates";
import { TAG_REASONS } from "@/lib/vehicle-tags";

export const metadata: Metadata = { title: "24-hour tow tags" };
export const dynamic = "force-dynamic";

type PropertyRow = { id: string; name: string; slug: string };

const OFFICE_PHONE = "(720) 527-2596";

/** "Sat 12 Dec 2026 at 9:14 AM" — spelled out, because people misread 12/12. */
function spellOut(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Denver",
    weekday: "short",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  })
    .format(new Date(iso))
    .replace(",", "")
    .replace(/(\d{4})/, "$1 at");
}

/**
 * 24-hour tow tags for the windscreen.
 *
 * Different animal from the census slips. A slip asks a question; this one
 * starts a clock, so everything disputable afterwards has to be on its face:
 * the reason, the exact deadline with a time of day, who placed it and when,
 * and a way to argue before rather than after. The stub at the bottom is torn
 * off and kept — the tag on the glass walks away with the car, and a record
 * that leaves with the evidence is no record.
 */
export default async function TowTagPrint({
  searchParams,
}: {
  searchParams: Promise<{ place?: string; at?: string; by?: string; n?: string }>;
}) {
  const { profile } = await requireProfile("/admin/parking/tags/print");
  if (!isStaff(profile)) redirect("/portal");

  const sp = await searchParams;
  const supabase = await createClient();
  const db = supabase as unknown as SupabaseClient;

  const { data: properties } = await db
    .from("properties")
    .select("id, name, slug")
    .order("name")
    .returns<PropertyRow[]>();
  const places = properties ?? [];
  const active =
    places.find((p) => p.slug === sp.place) ??
    places.find((p) => p.slug === "villa-victoria") ??
    places[0];
  if (!active) redirect("/admin/parking");

  const now = new Date();
  const placedInput = sp.at ?? denverDateTimeInput(now);
  const placed = denverInputToDate(placedInput) ?? now;
  const deadlineInput =
    sp.by ?? denverDateTimeInput(new Date(placed.getTime() + 24 * 3_600_000));
  const deadline = denverInputToDate(deadlineInput) ?? new Date(placed.getTime() + 86_400_000);

  const hours = Math.round((deadline.getTime() - placed.getTime()) / 3_600_000);
  const short = hours < 24;

  const count = Math.min(Math.max(Number.parseInt(sp.n ?? "6", 10) || 6, 1), 40);
  const tags = Array.from({ length: count });

  return (
    <main className="min-h-dvh bg-cream py-8 print:bg-white print:py-0">
      <div className="mx-auto max-w-3xl px-4 print:max-w-none print:px-0">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 print:hidden">
          <div>
            <Link href="/admin/parking/tags" className="text-sm font-medium text-pine">
              ← Back to tow tags
            </Link>
            <h1 className="mt-1 font-display text-2xl font-semibold text-ink">
              {active.name} — 24-hour tow tags
            </h1>
            <p className="text-sm text-ink-soft">
              {count} tags · deadline {spellOut(deadline.toISOString())}
            </p>
          </div>
          <PrintButton label="Print the tags" />
        </div>

        <form
          method="get"
          className="mb-6 flex flex-wrap items-end gap-3 rounded-xl border border-clay bg-white p-4 print:hidden"
        >
          <input type="hidden" name="place" value={active.slug} />
          <label className="block">
            <span className="mb-1 block text-xs font-medium uppercase tracking-wide text-ink-faint">
              Going on at
            </span>
            <input
              type="datetime-local"
              name="at"
              defaultValue={placedInput}
              className="rounded-lg border border-clay-deep bg-white px-3 py-2 text-sm text-ink"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium uppercase tracking-wide text-ink-faint">
              Deadline on the tag
            </span>
            <input
              type="datetime-local"
              name="by"
              defaultValue={deadlineInput}
              className="rounded-lg border border-clay-deep bg-white px-3 py-2 text-sm text-ink"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium uppercase tracking-wide text-ink-faint">
              How many
            </span>
            <input
              type="number"
              name="n"
              min={1}
              max={40}
              defaultValue={count}
              className="w-24 rounded-lg border border-clay-deep bg-white px-3 py-2 text-sm text-ink"
            />
          </label>
          <Button type="submit" variant="outline" className="h-10">
            Update
          </Button>
          <p className="flex-1 text-xs text-ink-soft">
            Tick the reason and write the plate on the tag, then write the same plate on the stub
            and tear it off. The stub is your proof — the tag drives away with the car.
          </p>
        </form>

        {short && (
          <p className="mb-6 rounded-xl border border-terracotta/40 bg-terracotta-soft px-4 py-3 text-sm text-terracotta-dark print:hidden">
            ⚠ That deadline is only <strong>{hours} hours</strong> after the tag goes on. A tow
            notice has to give at least 24. Push the deadline back before you print.
          </p>
        )}

        <div className="space-y-0 print:space-y-0">
          {tags.map((_, i) => (
            <section
              key={i}
              className="break-inside-avoid border-2 border-ink p-5 print:mb-4"
              style={{ pageBreakInside: "avoid" }}
            >
              <p className="text-center font-display text-xl font-bold uppercase tracking-tight text-ink">
                24-hour notice — this vehicle may be towed
              </p>
              <p className="mt-1 text-center text-[13px] text-ink">
                Parked on private residential property at <strong>{active.name}</strong> in
                violation of the parking rules.
              </p>

              <div className="my-3 grid grid-cols-2 gap-x-6 gap-y-3 border-y-2 border-ink py-3">
                <div>
                  <div className="h-7 border-b border-ink" />
                  <p className="mt-0.5 text-[10px] uppercase tracking-wide text-ink-soft">
                    Licence plate &amp; state
                  </p>
                </div>
                <div>
                  <div className="h-7 border-b border-ink" />
                  <p className="mt-0.5 text-[10px] uppercase tracking-wide text-ink-soft">
                    Vehicle (make, model, colour)
                  </p>
                </div>
              </div>

              <p className="text-[12px] font-semibold uppercase tracking-wide text-ink">
                Reason
              </p>
              <ul className="mt-1 grid grid-cols-2 gap-x-4 gap-y-0.5">
                {TAG_REASONS.map((r) => (
                  <li key={r.key} className="text-[12px] leading-snug text-ink">
                    <span className="mr-1.5 inline-block h-3 w-3 border border-ink align-middle" />
                    {r.label}
                  </li>
                ))}
              </ul>

              <div className="mt-3 border-2 border-ink bg-ink/5 px-3 py-2 text-center">
                <p className="text-[11px] uppercase tracking-wide text-ink-soft">
                  Correct this or remove the vehicle by
                </p>
                <p className="font-display text-lg font-bold text-ink">
                  {spellOut(deadline.toISOString())}
                </p>
                <p className="text-[11px] text-ink-soft">
                  After that it may be towed and stored at the vehicle owner&apos;s expense.
                </p>
              </div>

              <p className="mt-2.5 text-[12px] leading-snug text-ink">
                <strong>If this is a mistake, call us before the deadline.</strong> If the vehicle
                is registered to a home here, if the plates are current, or if it is being repaired
                and you tell us when it will be done, we would far rather sort it out than tow it.
                Call or text <strong>{OFFICE_PHONE}</strong>.
              </p>

              <div className="mt-3 flex items-end justify-between gap-4 border-t border-ink/40 pt-2">
                <p className="text-[11px] leading-snug text-ink-soft">
                  Placed {spellOut(placed.toISOString())}
                  <br />
                  38th Ave Properties, agent for the owner
                </p>
                <div className="w-40">
                  <div className="h-6 border-b border-ink" />
                  <p className="mt-0.5 text-[10px] uppercase tracking-wide text-ink-soft">
                    Placed by
                  </p>
                </div>
              </div>

              <div className="mt-3 border-t-2 border-dashed border-ink pt-2">
                <p className="text-[10px] font-bold uppercase tracking-wide text-ink">
                  Office stub — tear off and keep
                </p>
                <div className="mt-1.5 grid grid-cols-3 gap-3">
                  <div>
                    <div className="h-6 border-b border-ink" />
                    <p className="mt-0.5 text-[9px] uppercase tracking-wide text-ink-soft">
                      Plate
                    </p>
                  </div>
                  <div>
                    <div className="h-6 border-b border-ink" />
                    <p className="mt-0.5 text-[9px] uppercase tracking-wide text-ink-soft">
                      Vehicle
                    </p>
                  </div>
                  <div>
                    <div className="h-6 border-b border-ink" />
                    <p className="mt-0.5 text-[9px] uppercase tracking-wide text-ink-soft">
                      Reason / home
                    </p>
                  </div>
                </div>
                <p className="mt-1 text-[9px] text-ink-soft">
                  Placed {spellOut(placed.toISOString())} · deadline{" "}
                  {spellOut(deadline.toISOString())} · photograph the vehicle and the tag in place,
                  then enter it at Parking → Tow tags.
                </p>
              </div>
            </section>
          ))}
        </div>
      </div>
    </main>
  );
}
