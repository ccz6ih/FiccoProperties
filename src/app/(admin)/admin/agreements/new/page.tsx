import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Button, Card } from "@/components/ui";
import { PageHeader } from "@/components/dashboard-ui";
import { requireProfile, isStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { addDaysIso, todayDenver } from "@/lib/dates";
import { describeVehicle, VEHICLE_FIELDS, type Vehicle } from "@/lib/parking";
import { createAgreement } from "@/app/(admin)/admin/agreements/actions";

export const metadata: Metadata = { title: "New written agreement" };
export const dynamic = "force-dynamic";

const field =
  "w-full rounded-lg border border-clay-deep bg-white px-3 py-2.5 text-base text-ink focus:border-pine focus:outline-none focus:ring-2 focus:ring-pine/30";

type UnitRow = { id: string; label: string; properties: { name: string | null } | null };

export default async function NewAgreement({
  searchParams,
}: {
  searchParams: Promise<{ unit?: string; kind?: string }>;
}) {
  const { profile } = await requireProfile("/admin/agreements/new");
  if (!isStaff(profile)) redirect("/portal");
  const { unit: unitId, kind: kindRaw } = await searchParams;
  const kind = kindRaw === "general" ? "general" : "vehicle_plates";

  const supabase = await createClient();
  const db = supabase as unknown as SupabaseClient;
  const today = todayDenver();

  // Step 1: which home.
  if (!unitId) {
    const { data: units } = await db
      .from("units")
      .select("id, label, properties(name)")
      .order("label")
      .returns<UnitRow[]>();
    const sorted = (units ?? []).sort(
      (a, b) =>
        (a.properties?.name ?? "").localeCompare(b.properties?.name ?? "") ||
        a.label.localeCompare(b.label, undefined, { numeric: true })
    );
    return (
      <div className="mx-auto max-w-2xl">
        <PageHeader title="New written agreement" subtitle="First, which home is it for?" />
        <Card className="p-6">
          <form method="get" className="space-y-4">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-ink">Home</span>
              <select name="unit" required className={field} defaultValue="">
                <option value="" disabled>Choose a home…</option>
                {sorted.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.properties?.name} · {u.label}
                  </option>
                ))}
              </select>
            </label>
            <Button type="submit">Next</Button>
          </form>
        </Card>
      </div>
    );
  }

  const [{ data: unit }, { data: vehicles }] = await Promise.all([
    db.from("units").select("id, label, properties(name)").eq("id", unitId).maybeSingle<UnitRow>(),
    db
      .from("vehicles")
      .select(VEHICLE_FIELDS)
      .eq("unit_id", unitId)
      .order("created_at")
      .returns<Vehicle[]>(),
  ]);
  if (!unit) redirect("/admin/agreements/new");
  const home = `${unit.properties?.name ?? ""} · ${unit.label}`;

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="New written agreement"
        subtitle={home}
        action={
          <Link href="/admin/agreements/new" className="rounded-lg border border-clay-deep px-3 py-2 text-sm font-medium text-ink-soft hover:bg-sand">
            Different home
          </Link>
        }
      />

      <div className="mb-4 flex gap-2">
        <KindTab href={`/admin/agreements/new?unit=${unitId}`} active={kind === "vehicle_plates"}>Plates by a date</KindTab>
        <KindTab href={`/admin/agreements/new?unit=${unitId}&kind=general`} active={kind === "general"}>Something else</KindTab>
      </div>

      <Card className="p-6">
        <form action={createAgreement} className="space-y-5">
          <input type="hidden" name="unit_id" value={unitId} />
          <input type="hidden" name="kind" value={kind} />

          {kind === "vehicle_plates" ? (
            <>
              <fieldset className="space-y-2">
                <legend className="mb-1 text-sm font-medium text-ink">Which vehicle?</legend>
                {(vehicles ?? []).map((v, i) => (
                  <label key={v.id} className="flex items-center gap-2.5 text-base text-ink">
                    <input type="radio" name="vehicle_id" value={v.id} defaultChecked={i === 0} className="accent-pine" />
                    {describeVehicle(v)}
                    {!v.plate && <span className="text-ink-faint"> · no plate on file</span>}
                  </label>
                ))}
                <label className="flex items-center gap-2.5 text-base text-ink">
                  <input type="radio" name="vehicle_id" value="new" defaultChecked={(vehicles ?? []).length === 0} className="accent-pine" />
                  A vehicle that isn&apos;t listed:
                  <input name="vehicle_make" placeholder="e.g. Volkswagen truck" className={`${field} max-w-xs py-1.5`} />
                </label>
                <p className="text-xs text-ink-faint">A new one is added to this home&apos;s vehicles, so it shows on the parking list.</p>
              </fieldset>

              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-ink">Plates on by</span>
                <input name="deadline" type="date" required min={today} defaultValue={addDaysIso(today, 7)} className={field} />
              </label>

              <label className="flex items-start gap-2.5 text-base text-ink">
                <input type="checkbox" name="verbal" defaultChecked className="mt-1.5 h-4 w-4 accent-pine" />
                <span>
                  They already agreed to this date out loud
                  <span className="block text-sm text-ink-faint">Adds a line saying this paper puts the verbal agreement in writing.</span>
                </span>
              </label>

              <p className="rounded-xl bg-sand/50 px-4 py-3 text-sm text-ink-soft">
                The wording is filled in for you, the same as the paper for Villa Victoria Unit 8. You can read it and change it on the next screen before anyone signs.
              </p>
            </>
          ) : (
            <>
              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-ink">Title</span>
                <input name="title" required placeholder="e.g. Written Agreement: Trailer removed by January 5, 2027" className={field} />
              </label>
              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-ink">Deadline (optional)</span>
                <input name="deadline" type="date" min={today} className={field} />
              </label>
              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-ink">Opening paragraph — what this is about</span>
                <textarea name="intro" rows={4} className={field} />
              </label>
              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-ink">What we agree — one point per line</span>
                <textarea name="terms" rows={6} required className={field} />
              </label>
            </>
          )}

          <p className="text-sm text-ink-soft">
            Creating it also puts a task on the board for the deadline, so it comes back to you on the day.
          </p>
          <Button type="submit">Create the agreement</Button>
        </form>
      </Card>
    </div>
  );
}

function KindTab({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className={`rounded-full px-4 py-2 text-sm font-medium ${
        active ? "bg-pine text-cream" : "border border-clay-deep text-ink-soft hover:bg-sand"
      }`}
    >
      {children}
    </Link>
  );
}
