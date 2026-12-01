import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Button } from "@/components/ui";
import { PrintButton } from "@/components/print-button";
import { requireProfile, isStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/format";

export const metadata: Metadata = { title: "Windscreen slips" };
export const dynamic = "force-dynamic";

type PropertyRow = { id: string; name: string; slug: string };

/**
 * Windscreen slips for the parking census.
 *
 * A sheet through the door gets put on the counter. A slip under the wiper is
 * read standing next to the thing it is about, by the person who owns it — and
 * it reaches the cars rather than the households, which is the right target,
 * because an unaccounted-for car is the actual problem. It also self-selects:
 * every vehicle in the lot gets one, so no home is picked out.
 */
export default async function ParkingSlips({
  searchParams,
}: {
  searchParams: Promise<{ place?: string; by?: string; n?: string }>;
}) {
  const { profile } = await requireProfile("/admin/parking/slips");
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
  const fallback = new Date(now);
  fallback.setDate(fallback.getDate() + 12);
  const byDate = sp.by ?? fallback.toISOString().slice(0, 10);

  const count = Math.min(Math.max(Number.parseInt(sp.n ?? "24", 10) || 24, 4), 120);
  const slips = Array.from({ length: count });

  return (
    <main className="min-h-dvh bg-cream py-8 print:bg-white print:py-0">
      <div className="mx-auto max-w-4xl px-4 print:max-w-none print:px-0">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 print:hidden">
          <div>
            <Link href="/admin/parking" className="text-sm font-medium text-pine">
              ← Back to parking
            </Link>
            <h1 className="mt-1 font-display text-2xl font-semibold text-ink">
              {active.name} — windscreen slips
            </h1>
            <p className="text-sm text-ink-soft">
              One under every wiper in the lot. {count} slips · deadline {formatDate(byDate)}
            </p>
          </div>
          <PrintButton label="Print the slips" />
        </div>

        <form
          method="get"
          className="mb-6 flex flex-wrap items-end gap-3 rounded-xl border border-clay bg-white p-4 print:hidden"
        >
          <input type="hidden" name="place" value={active.slug} />
          <label className="block">
            <span className="mb-1 block text-xs font-medium uppercase tracking-wide text-ink-faint">
              Deadline on the slip
            </span>
            <input
              type="date"
              name="by"
              defaultValue={byDate}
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
              min={4}
              max={120}
              step={4}
              defaultValue={count}
              className="w-28 rounded-lg border border-clay-deep bg-white px-3 py-2 text-sm text-ink"
            />
          </label>
          <Button type="submit" variant="outline" className="h-10">
            Update
          </Button>
          <p className="flex-1 text-xs text-ink-soft">
            Four to a page. Write the plate on the slip as you go, so the one you keep is a record
            of which car you tagged and when.
          </p>
        </form>

        <div className="grid grid-cols-1 gap-0 sm:grid-cols-2">
          {slips.map((_, i) => (
            <section
              key={i}
              className="break-inside-avoid border border-dashed border-ink/40 p-5"
            >
              <p className="font-display text-lg font-semibold text-ink">Is this your car?</p>
              <p className="mt-1 text-[13px] leading-snug text-ink">
                We&apos;re making a list of every vehicle at {active.name}, so that everyone who
                lives here can find somewhere to park. Yours is not on it yet.
              </p>

              <div className="my-3 border-y border-ink/30 py-2">
                <p className="text-[11px] uppercase tracking-wide text-ink-soft">
                  Plate / office use
                </p>
                <div className="mt-3 h-5 border-b border-ink/50" />
              </div>

              <p className="text-[13px] font-semibold leading-snug text-ink">
                Tell us it&apos;s yours by {formatDate(byDate)} — any one of these:
              </p>
              <ul className="mt-1 space-y-0.5 text-[13px] leading-snug text-ink">
                <li>• Call or text <strong>(720) 527-2596</strong></li>
                <li>• Add it at <strong>38thaveproperties.com</strong> → Parking</li>
                <li>• Write your unit number and name below and drop this at the office</li>
              </ul>

              <div className="mt-2 grid grid-cols-2 gap-3 text-[10px] uppercase tracking-wide text-ink-soft">
                <div>
                  <div className="mb-0.5 h-5 border-b border-ink/50" />
                  Unit
                </div>
                <div>
                  <div className="mb-0.5 h-5 border-b border-ink/50" />
                  Name &amp; phone
                </div>
              </div>

              <p className="mt-3 text-[11px] leading-snug text-ink-soft">
                We&apos;re asking about every car here, not just this one — nobody is being singled
                out. After {formatDate(byDate)} a vehicle we have heard nothing about is not
                registered to park here. If something about your situation doesn&apos;t fit, call
                us and we&apos;ll sort it out.
              </p>
              <p className="mt-1 text-[11px] text-ink-soft">38th Ave Properties</p>
            </section>
          ))}
        </div>
      </div>
    </main>
  );
}
