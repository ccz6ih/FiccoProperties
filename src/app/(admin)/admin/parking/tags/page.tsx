import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Card } from "@/components/ui";
import { PageHeader, StatCard } from "@/components/dashboard-ui";
import { VehicleTagForm, type TagUnit } from "@/components/vehicle-tag-form";
import { setTagOutcome } from "@/app/(admin)/admin/parking/tags/actions";
import { requireProfile, isStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { denverDateTimeInput } from "@/lib/dates";
import {
  OUTCOMES,
  OUTCOME_LABEL,
  REASON_LABEL,
  describeTag,
  needsSignage,
} from "@/lib/vehicle-tags";

export const metadata: Metadata = { title: "Tow tags" };
export const dynamic = "force-dynamic";

type PropertyRow = { id: string; name: string; slug: string };
type UnitRow = { id: string; label: string; status: string };
type OccRow = { unit_id: string; tenant_name: string | null };
type TagRow = {
  id: string;
  unit_id: string | null;
  plate: string | null;
  plate_state: string | null;
  description: string | null;
  reasons: string[];
  placed_at: string;
  deadline_at: string;
  outcome: string | null;
  outcome_at: string | null;
  notes: string | null;
  units: { label: string } | null;
};

function unitOrder(label: string): [number, number, string] {
  const m = label.match(/(\d+)/);
  return [/^unit/i.test(label) ? 0 : 1, m ? Number.parseInt(m[1], 10) : 9999, label];
}

/** "Sat 12 Dec, 9:14am" — Mountain Time, because that's where the car is. */
function whenDenver(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Denver",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso));
}

export default async function TowTags({
  searchParams,
}: {
  searchParams: Promise<{ place?: string }>;
}) {
  const { profile } = await requireProfile("/admin/parking/tags");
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

  const [{ data: units }, { data: occ }, { data: tags }] = await Promise.all([
    db
      .from("units")
      .select("id, label, status")
      .eq("property_id", active.id)
      .returns<UnitRow[]>(),
    db.from("unit_occupancy").select("unit_id, tenant_name").returns<OccRow[]>(),
    db
      .from("vehicle_tags")
      .select(
        "id, unit_id, plate, plate_state, description, reasons, placed_at, deadline_at, outcome, outcome_at, notes, units:unit_id(label)"
      )
      .eq("property_id", active.id)
      .order("placed_at", { ascending: false })
      .limit(100)
      .returns<TagRow[]>(),
  ]);

  const tenantByUnit = new Map((occ ?? []).map((o) => [o.unit_id, o.tenant_name]));
  const unitOptions: TagUnit[] = (units ?? [])
    .map((u) => ({ id: u.id, label: u.label, tenant: tenantByUnit.get(u.id) ?? null }))
    .sort((a, b) => {
      const [ax, ay, az] = unitOrder(a.label);
      const [bx, by, bz] = unitOrder(b.label);
      return ax - bx || ay - by || az.localeCompare(bz);
    });

  const now = new Date();
  const rows = tags ?? [];
  const open = rows.filter((t) => !t.outcome);
  const expired = open.filter((t) => new Date(t.deadline_at) <= now);

  const placedDefault = denverDateTimeInput(now);
  const deadlineDefault = denverDateTimeInput(new Date(now.getTime() + 24 * 3_600_000));

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Tow tags"
        subtitle="Every vehicle tagged, when, why, and what happened next — so a second offence is a record rather than a recollection."
        action={
          <Link href="/admin/parking" className="text-sm text-pine hover:underline">
            ← Back to parking
          </Link>
        }
      />

      <div className="mb-5 flex flex-wrap items-center gap-1.5 print:hidden">
        {places.map((p) => (
          <Link
            key={p.id}
            href={`/admin/parking/tags?place=${p.slug}`}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
              p.id === active.id ? "bg-pine text-cream" : "text-ink-soft hover:bg-sand"
            }`}
          >
            {p.name}
          </Link>
        ))}
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard label="Tags on file" value={String(rows.length)} />
        <StatCard label="Awaiting a follow-up" value={String(open.length)} />
        <StatCard label="Deadline passed" value={String(expired.length)} />
      </div>

      <Card className="mb-6 p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-semibold text-ink">Log a tag</h2>
          <Link
            href={`/admin/parking/tags/print?place=${active.slug}`}
            className="text-sm font-medium text-pine hover:text-pine-dark"
          >
            Print blank tags →
          </Link>
        </div>
        <VehicleTagForm
          propertyId={active.id}
          units={unitOptions}
          defaultPlaced={placedDefault}
          defaultDeadline={deadlineDefault}
        />
      </Card>

      <Card className="overflow-hidden">
        <div className="border-b border-clay bg-sand/50 px-6 py-4">
          <h2 className="font-display text-lg font-semibold text-ink">The log</h2>
        </div>
        {rows.length === 0 ? (
          <p className="px-6 py-8 text-sm text-ink-soft">
            Nothing tagged at {active.name} yet. Log each one as it goes on the glass — the date
            and time on this list is what answers &ldquo;nobody ever told me&rdquo;.
          </p>
        ) : (
          <ul className="divide-y divide-clay">
            {rows.map((t) => {
              const past = new Date(t.deadline_at) <= now;
              const weak = needsSignage(t.reasons);
              return (
                <li key={t.id} className="px-6 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium text-ink">{describeTag(t)}</p>
                      <p className="text-sm text-ink-soft">
                        {t.units?.label ?? "home not known"} ·{" "}
                        {t.reasons.map((r) => REASON_LABEL[r] ?? r).join(", ")}
                      </p>
                      <p className="mt-0.5 text-xs text-ink-faint">
                        Placed {whenDenver(t.placed_at)} · deadline {whenDenver(t.deadline_at)}
                        {past && !t.outcome && (
                          <span className="ml-1 font-semibold text-terracotta-dark">
                            — passed
                          </span>
                        )}
                      </p>
                      {t.notes && <p className="mt-1 text-xs text-ink-soft">{t.notes}</p>}
                      {weak && !t.outcome && (
                        <p className="mt-1 text-xs text-terracotta-dark">
                          House rule only — don&apos;t tow on this without the signage.
                        </p>
                      )}
                    </div>
                    <div className="shrink-0 text-right">
                      {t.outcome ? (
                        <>
                          <span className="rounded-full bg-sand px-2.5 py-1 text-xs font-medium text-ink-soft">
                            {OUTCOME_LABEL[t.outcome] ?? t.outcome}
                          </span>
                          {t.outcome_at && (
                            <p className="mt-1 text-[11px] text-ink-faint">
                              {whenDenver(t.outcome_at)}
                            </p>
                          )}
                        </>
                      ) : (
                        <form action={setTagOutcome} className="flex items-center gap-1.5">
                          <input type="hidden" name="id" value={t.id} />
                          <select
                            name="outcome"
                            defaultValue=""
                            required
                            className="rounded-lg border border-clay-deep bg-white px-2 py-1.5 text-xs text-ink"
                          >
                            <option value="" disabled>
                              What happened?
                            </option>
                            {OUTCOMES.map((o) => (
                              <option key={o.key} value={o.key}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                          <button
                            type="submit"
                            className="rounded-lg border border-clay-deep px-2.5 py-1.5 text-xs font-medium text-ink-soft hover:bg-sand"
                          >
                            Save
                          </button>
                        </form>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <p className="mt-4 text-xs text-ink-faint">
        A workflow aid, not legal advice. A nonconsensual tow from private property in Colorado
        needs signage naming the regulation being enforced and the property owner&apos;s
        authorisation within 24 hours of the tow — check your signs before relying on a house rule.
      </p>
    </div>
  );
}
