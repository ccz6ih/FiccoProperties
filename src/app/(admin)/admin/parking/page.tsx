import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Card } from "@/components/ui";
import { PageHeader, StatCard } from "@/components/dashboard-ui";
import { OfficeParkingForm } from "@/components/office-parking-form";
import { ParkingChaseCard } from "@/components/parking-chase-card";
import { removeVehicleForUnit } from "@/app/(admin)/admin/parking/actions";
import { requireProfile, isStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { PARKING_DEADLINE } from "@/lib/parking-announcement";
import { formatDate } from "@/lib/format";
import {
  VEHICLES_PER_HOME,
  VEHICLE_FIELDS,
  describeVehicle,
  plateStatus,
  PLATE_LABEL,
  isOverLimit,
  splitByPlate,
  toVehicle,
  type Vehicle,
} from "@/lib/parking";

export const metadata: Metadata = { title: "Parking" };
export const dynamic = "force-dynamic";

type PropertyRow = { id: string; name: string; slug: string };
type UnitRow = { id: string; label: string; status: string; property_id: string };
type OccRow = {
  unit_id: string;
  tenant_name: string | null;
  tenant_email: string | null;
  tenant_phone: string | null;
  occupant_profile_id: string | null;
};
type VehicleRow = Parameters<typeof toVehicle>[0] & {
  unit_id: string | null;
  profile_id: string | null;
};
/** A vehicle plus the two office-only facts the roll-up shows beside it. */
type RollUpVehicle = Vehicle & { id: string; officeEntered: boolean };

/** Sorts "Unit 2" before "Unit 10", and keeps "House (28)" out of the middle. */
function unitOrder(label: string): [number, number, string] {
  const m = label.match(/(\d+)/);
  const isUnit = /^unit/i.test(label);
  return [isUnit ? 0 : 1, m ? Number.parseInt(m[1], 10) : 9999, label];
}

export default async function ParkingRollUp({
  searchParams,
}: {
  searchParams: Promise<{ place?: string }>;
}) {
  const { profile } = await requireProfile("/admin/parking");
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
  // Villa Victoria is where the parking problem is, so it opens there.
  const active =
    places.find((p) => p.slug === sp.place) ??
    places.find((p) => p.slug === "villa-victoria") ??
    places[0];

  if (!active) {
    return (
      <div className="mx-auto max-w-5xl">
        <PageHeader title="Parking" subtitle="Registered vehicles, by home." />
        <Card className="p-6 text-sm text-ink-soft">No properties on file.</Card>
      </div>
    );
  }

  const [{ data: units }, { data: occ }, { data: vehicles }] = await Promise.all([
    db
      .from("units")
      .select("id, label, status, property_id")
      .eq("property_id", active.id)
      .returns<UnitRow[]>(),
    db
      .from("unit_occupancy")
      .select("unit_id, tenant_name, tenant_email, tenant_phone, occupant_profile_id")
      .returns<OccRow[]>(),
    db
      .from("vehicles")
      .select(`unit_id, profile_id, ${VEHICLE_FIELDS}`)
      .order("created_at", { ascending: true })
      .returns<VehicleRow[]>(),
  ]);

  const today = new Date().toISOString().slice(0, 10);

  const occByUnit = new Map((occ ?? []).map((o) => [o.unit_id, o]));
  const vehByUnit = new Map<string, RollUpVehicle[]>();
  for (const v of vehicles ?? []) {
    if (!v.unit_id) continue;
    const list = vehByUnit.get(v.unit_id) ?? [];
    list.push({ ...toVehicle(v), officeEntered: !v.profile_id });
    vehByUnit.set(v.unit_id, list);
  }

  const rows = (units ?? [])
    .map((u) => {
      const o = occByUnit.get(u.id) ?? null;
      const vs = vehByUnit.get(u.id) ?? [];
      return {
        unit: u,
        occ: o,
        vehicles: vs,
        occupied: u.status === "occupied" && !!o,
        reachable: !!(o?.tenant_email || o?.occupant_profile_id),
      };
    })
    .sort((a, b) => {
      const [ax, ay, az] = unitOrder(a.unit.label);
      const [bx, by, bz] = unitOrder(b.unit.label);
      return ax - bx || ay - by || az.localeCompare(bz);
    });

  const occupied = rows.filter((r) => r.occupied);
  const registered = occupied.filter((r) => r.vehicles.length > 0);
  const over = occupied.filter((r) => isOverLimit(r.vehicles));
  const unreachable = occupied.filter((r) => !r.reachable);
  const totalVehicles = occupied.reduce((s, r) => s + r.vehicles.length, 0);
  // The tow/enforce worklist: a plate that is missing or out of date. An
  // unknown expiry is not on it — we simply never asked, and that is a phone
  // call, not a notice.
  const badPlates = occupied.flatMap((r) =>
    r.vehicles
      .filter((v) => {
        const s = plateStatus(v, today);
        return s === "none" || s === "expired";
      })
      .map((v) => ({ unit: r.unit.label, vehicle: v }))
  );

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Parking"
        subtitle="Every registered vehicle, by home — so the rule can be shown to have been applied to everybody."
      />

      <div className="mb-5 flex flex-wrap items-center gap-1.5 print:hidden">
        {places.map((p) => (
          <Link
            key={p.id}
            href={`/admin/parking?place=${p.slug}`}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
              p.id === active.id ? "bg-pine text-cream" : "text-ink-soft hover:bg-sand"
            }`}
          >
            {p.name}
          </Link>
        ))}
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-5">
        <StatCard label="Homes registered" value={`${registered.length} of ${occupied.length}`} />
        <StatCard label="Vehicles on file" value={String(totalVehicles)} />
        <StatCard label={`Over ${VEHICLES_PER_HOME}`} value={String(over.length)} />
        <StatCard label="Plate missing / expired" value={String(badPlates.length)} />
        <StatCard label="No email on file" value={String(unreachable.length)} />
      </div>

      <ParkingChaseCard
        propertyId={active.id}
        propertySlug={active.slug}
        deadline={formatDate(PARKING_DEADLINE)}
        rows={occupied
          .filter((r) => r.vehicles.length === 0)
          .map((r) => ({
            label: r.unit.label,
            tenant: r.occ?.tenant_name ?? null,
            reachable: r.reachable,
            phone: r.occ?.tenant_phone ?? null,
          }))}
      />

      {badPlates.length > 0 && (
        <Card className="mb-6 border-terracotta/40 p-5 print:hidden">
          <p className="text-sm font-medium text-terracotta-dark">
            {badPlates.length} {badPlates.length === 1 ? "vehicle has" : "vehicles have"} no plate
            or an expired tag
          </p>
          <ul className="mt-2 space-y-1 text-sm text-ink-soft">
            {badPlates.map(({ unit, vehicle }) => (
              <li key={vehicle.id}>
                <strong className="text-ink">{unit}</strong>{" "}— {describeVehicle(vehicle)}
                {" · "}
                <span className="font-semibold text-terracotta-dark">
                  {PLATE_LABEL[plateStatus(vehicle, today)]}
                  {vehicle.plateExpires ? ` ${vehicle.plateExpires}` : ""}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-ink-soft">
            Current plates and an operable vehicle are enforceable now, not from the policy date.
            An expired tag also counts as &ldquo;legally incapable of operating&rdquo; for a Wheat
            Ridge nuisance report, which puts the notice work on the city.
          </p>
          <Link
            href={`/admin/parking/tags?place=${active.slug}`}
            className="mt-3 inline-block text-sm font-medium text-pine hover:text-pine-dark"
          >
            Tag a vehicle →
          </Link>
        </Card>
      )}

      {unreachable.length > 0 && (
        <Card className="mb-6 p-5 print:hidden">
          <p className="text-sm font-medium text-ink">
            {unreachable.length} occupied {unreachable.length === 1 ? "home has" : "homes have"} no
            email address
          </p>
          <p className="mt-1 text-sm text-ink-soft">
            An emailed request never reaches{" "}
            {unreachable.length === 1 ? "this home" : "these homes"}, so asking by email alone
            can&apos;t be called asking everyone. Print the door notice for{" "}
            {unreachable.map((r) => r.unit.label.replace(/^Unit /i, "")).join(", ")} and log what
            you collect here.
          </p>
          <Link
            href={`/admin/parking/notice?place=${active.slug}`}
            className="mt-3 inline-block text-sm font-medium text-pine hover:text-pine-dark"
          >
            Print the door notice →
          </Link>
          <Link
            href={`/admin/parking/slips?place=${active.slug}`}
            className="mt-3 ml-5 inline-block text-sm font-medium text-pine hover:text-pine-dark"
          >
            Print windscreen slips →
          </Link>
        </Card>
      )}

      <Card className="overflow-hidden">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-clay bg-cream text-xs uppercase tracking-wide text-ink-soft">
            <tr>
              <th className="px-5 py-3 font-medium">Home</th>
              <th className="px-5 py-3 font-medium">Resident</th>
              <th className="px-5 py-3 font-medium">Vehicles</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-clay">
            {rows.map((r) => {
              const count = r.vehicles.length;
              const { identified, unidentified } = splitByPlate(r.vehicles);
              const isOver = identified.length > VEHICLES_PER_HOME;
              return (
                <tr key={r.unit.id} className={isOver ? "bg-terracotta-soft/40" : undefined}>
                  <td className="px-5 py-3 align-top">
                    <p className="font-medium text-ink">{r.unit.label}</p>
                    {!r.occupied && (
                      <p className="text-xs text-ink-faint">{r.unit.status.replace("_", " ")}</p>
                    )}
                  </td>
                  <td className="px-5 py-3 align-top">
                    <p className="text-ink-soft">{r.occ?.tenant_name ?? "—"}</p>
                    {r.occupied && !r.reachable && (
                      <p className="text-xs text-terracotta-dark">
                        no email{r.occ?.tenant_phone ? ` · ${r.occ.tenant_phone}` : " · no phone"}
                      </p>
                    )}
                  </td>
                  <td className="px-5 py-3 align-top">
                    {count === 0 ? (
                      <p className="text-ink-faint">
                        {r.occupied ? "Nothing registered" : "—"}
                      </p>
                    ) : (
                      <ul className="space-y-1">
                        {r.vehicles.map((v) => {
                          const ps = plateStatus(v, today);
                          return (
                          <li key={v.id} className="flex items-start justify-between gap-3">
                            <span className="text-ink">
                              {describeVehicle(v)}
                              {v.officeEntered && (
                                <span className="ml-1 text-xs text-ink-faint">(office)</span>
                              )}
                              {ps !== "ok" && (
                                <span
                                  className={`block text-xs font-semibold ${
                                    ps === "unknown" ? "text-ink-faint" : "text-terracotta-dark"
                                  }`}
                                >
                                  {PLATE_LABEL[ps]}
                                  {v.plateExpires ? ` — ${v.plateExpires}` : ""}
                                </span>
                              )}
                              {v.notes && (
                                <span className="block text-xs text-ink-soft">{v.notes}</span>
                              )}
                            </span>
                            <form action={removeVehicleForUnit} className="print:hidden">
                              <input type="hidden" name="id" value={v.id} />
                              <button
                                type="submit"
                                title="Remove"
                                className="text-xs text-ink-faint hover:text-terracotta-dark"
                              >
                                ✕
                              </button>
                            </form>
                          </li>
                          );
                        })}
                      </ul>
                    )}
                    {isOver && (
                      <p className="mt-1 text-xs font-semibold text-terracotta-dark">
                        {identified.length} vehicles with plates — over the limit of{" "}
                        {VEHICLES_PER_HOME}
                      </p>
                    )}
                    {identified.length > 0 && unidentified.length > 0 && (
                      <p className="mt-1 text-xs text-ink-soft">
                        {unidentified.length === 1 ? "The plateless row above may be" : "The plateless rows above may be"}{" "}
                        the same vehicle registered with a plate. Remove it if so — it is not
                        counted against the limit.
                      </p>
                    )}
                    {r.occupied && (
                      <div className="mt-1.5">
                        <OfficeParkingForm unitId={r.unit.id} unitLabel={r.unit.label} />
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>

      <p className="mt-4 text-xs text-ink-faint">
        House rule: up to {VEHICLES_PER_HOME} vehicles per home on the property. Current plates and
        an operable vehicle are lease terms and enforceable now; the count is a posted standard,
        so enforce it by notice going forward rather than treating it as an existing breach.
      </p>
    </div>
  );
}
