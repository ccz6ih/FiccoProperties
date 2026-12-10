import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Button } from "@/components/ui";
import { PrintButton } from "@/components/print-button";
import { requireProfile, isStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { VEHICLES_PER_HOME, VEHICLE_FIELDS, describeVehicle, toVehicle } from "@/lib/parking";
import { formatDate } from "@/lib/format";

export const metadata: Metadata = { title: "Parking notice" };
export const dynamic = "force-dynamic";

type PropertyRow = { id: string; name: string; slug: string; address_line1: string | null };
type UnitRow = { id: string; label: string; status: string };
type OccRow = {
  unit_id: string;
  tenant_name: string | null;
  tenant_email: string | null;
  occupant_profile_id: string | null;
};
type VehicleRow = Parameters<typeof toVehicle>[0] & { unit_id: string | null };

function unitOrder(label: string): [number, number, string] {
  const m = label.match(/(\d+)/);
  return [/^unit/i.test(label) ? 0 : 1, m ? Number.parseInt(m[1], 10) : 9999, label];
}

/** Blank rows to write in at the door, so there's always room for one more. */
const WRITE_IN_ROWS = 3;

export default async function ParkingNotice({
  searchParams,
}: {
  searchParams: Promise<{ place?: string; who?: string; by?: string }>;
}) {
  const { profile } = await requireProfile("/admin/parking/notice");
  if (!isStaff(profile)) redirect("/portal");

  const sp = await searchParams;
  const supabase = await createClient();
  const db = supabase as unknown as SupabaseClient;

  const { data: properties } = await db
    .from("properties")
    .select("id, name, slug, address_line1")
    .order("name")
    .returns<PropertyRow[]>();
  const places = properties ?? [];
  const active =
    places.find((p) => p.slug === sp.place) ??
    places.find((p) => p.slug === "villa-victoria") ??
    places[0];

  if (!active) redirect("/admin/parking");

  const [{ data: units }, { data: occ }, { data: vehicles }] = await Promise.all([
    db
      .from("units")
      .select("id, label, status")
      .eq("property_id", active.id)
      .returns<UnitRow[]>(),
    db
      .from("unit_occupancy")
      .select("unit_id, tenant_name, tenant_email, occupant_profile_id")
      .returns<OccRow[]>(),
    db
      .from("vehicles")
      .select(`unit_id, ${VEHICLE_FIELDS}`)
      .returns<VehicleRow[]>(),
  ]);

  const occByUnit = new Map((occ ?? []).map((o) => [o.unit_id, o]));
  const vehByUnit = new Map<string, VehicleRow[]>();
  for (const v of vehicles ?? []) {
    if (!v.unit_id) continue;
    vehByUnit.set(v.unit_id, [...(vehByUnit.get(v.unit_id) ?? []), v]);
  }

  // Default to the homes an email can't reach — those are the ones that need
  // paper. "all" prints the whole property so the same notice can be shown to
  // have gone to every door. "missing" prints only the homes that still have
  // no vehicle on file and can't be emailed, which is the round you actually
  // walk once the reminder emails have gone out — there's no sense putting a
  // notice on the door of somebody who already did as they were asked.
  const who = sp.who === "all" ? "all" : sp.who === "missing" ? "missing" : "unreachable";
  const onlyUnreachable = who !== "all";
  const rows = (units ?? [])
    .map((u) => {
      const o = occByUnit.get(u.id) ?? null;
      return {
        unit: u,
        occ: o,
        vehicles: vehByUnit.get(u.id) ?? [],
        occupied: u.status === "occupied" && !!o,
        reachable: !!(o?.tenant_email || o?.occupant_profile_id),
      };
    })
    .filter((r) => r.occupied && (!onlyUnreachable || !r.reachable))
    .filter((r) => who !== "missing" || r.vehicles.length === 0)
    .sort((a, b) => {
      const [ax, ay, az] = unitOrder(a.unit.label);
      const [bx, by, bz] = unitOrder(b.unit.label);
      return ax - bx || ay - by || az.localeCompare(bz);
    });

  // The date the vehicle count starts being enforced. Defaults to two weeks
  // out: long enough that nobody can say they had no chance to move a car.
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const enforceFrom = new Date(now);
  enforceFrom.setDate(enforceFrom.getDate() + 14);
  const byDate = sp.by ?? enforceFrom.toISOString().slice(0, 10);

  return (
    <main className="min-h-dvh bg-cream py-10 print:bg-white print:py-0">
      <div className="mx-auto max-w-3xl px-4 print:max-w-none print:px-0">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 print:hidden">
          <div>
            <Link href="/admin/parking" className="text-sm font-medium text-pine">
              ← Back to parking
            </Link>
            <h1 className="mt-1 font-display text-2xl font-semibold text-ink">
              {active.name} — parking notice
            </h1>
            <p className="text-sm text-ink-soft">
              {rows.length} {rows.length === 1 ? "home" : "homes"} ·{" "}
              {onlyUnreachable ? "no email on file" : "every occupied home"} · enforced from{" "}
              {formatDate(byDate)}
            </p>
          </div>
          <PrintButton label="Print these" />
        </div>

        <div className="mb-6 flex flex-wrap gap-1.5 print:hidden">
          <Link
            href={`/admin/parking/notice?place=${active.slug}&who=missing`}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
              who === "missing" ? "bg-pine text-cream" : "text-ink-soft hover:bg-sand"
            }`}
          >
            Still owing, no email
          </Link>
          <Link
            href={`/admin/parking/notice?place=${active.slug}`}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
              who === "unreachable" ? "bg-pine text-cream" : "text-ink-soft hover:bg-sand"
            }`}
          >
            Homes with no email
          </Link>
          <Link
            href={`/admin/parking/notice?place=${active.slug}&who=all`}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
              who === "all" ? "bg-pine text-cream" : "text-ink-soft hover:bg-sand"
            }`}
          >
            Every occupied home
          </Link>
        </div>

        <form
          method="get"
          className="mb-6 flex flex-wrap items-end gap-3 rounded-xl border border-clay bg-white p-4 print:hidden"
        >
          <input type="hidden" name="place" value={active.slug} />
          {/* Keep whichever set is on screen when the date is changed. */}
          {who !== "unreachable" && <input type="hidden" name="who" value={who} />}
          <label className="block">
            <span className="mb-1 block text-xs font-medium uppercase tracking-wide text-ink-faint">
              Policy takes effect
            </span>
            <input
              type="date"
              name="by"
              defaultValue={byDate}
              className="rounded-lg border border-clay-deep bg-white px-3 py-2 text-sm text-ink"
            />
          </label>
          <Button type="submit" variant="outline" className="h-10">
            Set date
          </Button>
          <p className="flex-1 text-xs text-ink-soft">
            Set this to the same date the emailed announcement gives, or the printed sheets and
            the email will state different effective dates — which is the first thing anyone
            disputing a notice will point at. Left alone it drifts to two weeks from whenever you
            open this page.
          </p>
        </form>

        {rows.length === 0 && (
          <div className="rounded-2xl border border-clay bg-white p-6 text-sm text-ink-soft print:hidden">
            Nothing to print — every occupied home here has an email on file.
          </div>
        )}

        {rows.map((r) => (
          <section
            key={r.unit.id}
            className="mb-6 break-inside-avoid rounded-2xl border border-clay bg-white p-8 print:mb-0 print:break-after-page print:rounded-none print:border-0 print:p-0"
          >
            <header className="mb-5 border-b-2 border-ink pb-3">
              <p className="font-display text-xl font-semibold text-ink">38th Ave Properties</p>
              <p className="text-sm text-ink-soft">
                {active.name}
                {active.address_line1 ? ` · ${active.address_line1}` : ""} · Wheat Ridge, CO
              </p>
            </header>

            <div className="mb-5 flex items-baseline justify-between gap-4">
              <div>
                <p className="text-xs uppercase tracking-wide text-ink-soft">To the resident of</p>
                <p className="font-display text-2xl font-semibold text-ink">{r.unit.label}</p>
                {r.occ?.tenant_name && <p className="text-sm text-ink-soft">{r.occ.tenant_name}</p>}
              </div>
              <p className="text-sm text-ink-soft">{formatDate(today)}</p>
            </div>

            <h2 className="mb-2 font-display text-lg font-semibold text-ink">
              We&apos;re fixing the parking — here&apos;s the one thing we need from you
            </h2>
            <p className="mb-3 text-[15px] leading-relaxed text-ink">
              Several of you have told us you cannot find anywhere to park at your own home. You
              were right to tell us, and we are sorry it has taken this long. We are fixing it
              now.
            </p>
            <p className="mb-3 text-[15px] leading-relaxed text-ink">
              <strong>
                Please write your vehicles in the table below, sign at the bottom, and drop this
                back at the office — or just call us at (720) 527-2596.
              </strong>{" "}
              Include every vehicle you park here: a second car, a work vehicle, a motorcycle. We
              need the plate, the state, and the date the tag expires.
            </p>
            <p className="mb-5 text-[15px] leading-relaxed text-ink">
              Right now there are cars in these lots that nobody can account for, taking spaces
              from people who live here. We cannot have them removed, because from the outside we
              have no way of telling a neglected car from yours. The moment we know which vehicle
              belongs to which home, that problem goes away — we clear out what does not belong
              and leave your car completely alone. That is all this is.
            </p>

            <table className="mb-5 w-full border-collapse text-sm">
              <thead>
                <tr className="border-b-2 border-ink text-left text-xs uppercase tracking-wide text-ink-soft">
                  <th className="py-2 pr-2 font-medium">License plate</th>
                  <th className="py-2 pr-2 font-medium">State</th>
                  <th className="py-2 pr-2 font-medium">Tag expires</th>
                  <th className="py-2 pr-2 font-medium">Year</th>
                  <th className="py-2 pr-2 font-medium">Make</th>
                  <th className="py-2 pr-2 font-medium">Model</th>
                  <th className="py-2 font-medium">Color</th>
                </tr>
              </thead>
              <tbody>
                {r.vehicles.map((v) => (
                  <tr key={v.id} className="border-b border-clay">
                    <td className="py-2.5 pr-2 text-ink" colSpan={7}>
                      Already on file: {describeVehicle(toVehicle(v))}
                      {v.plate_expires ? ` · tag expires ${formatDate(v.plate_expires)}` : ""}
                    </td>
                  </tr>
                ))}
                {Array.from({ length: WRITE_IN_ROWS }).map((_, i) => (
                  <tr key={i} className="border-b border-ink/30">
                    <td className="h-10 pr-2" />
                    <td className="h-10 pr-2" />
                    <td className="h-10 pr-2" />
                    <td className="h-10 pr-2" />
                    <td className="h-10 pr-2" />
                    <td className="h-10 pr-2" />
                    <td className="h-10" />
                  </tr>
                ))}
              </tbody>
            </table>

            <h3 className="mb-1 font-display text-base font-semibold text-ink">
              How parking works here from {formatDate(byDate)}
            </h3>
            <p className="mb-3 text-xs leading-relaxed text-ink-soft">
              Issued by the Landlord as a rule and regulation for the care and good order of the
              property and the comfort of the residents, under the provision of your lease
              requiring compliance with the Landlord&apos;s reasonable rules. It applies to every
              home at {active.name} and takes effect{" "}
              <strong className="text-ink">{formatDate(byDate)}</strong>.
            </p>
            <ol className="mb-5 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-ink">
              <li>
                <strong>Every vehicle must be registered.</strong>{" "}Any vehicle parked on the
                property must be registered with the office — plate, state, year, make, model and
                color. A vehicle that is not registered is not authorized to park here and may be
                towed at the vehicle owner&apos;s expense.
              </li>
              <li>
                <strong>No more than {VEHICLES_PER_HOME} registered vehicles per home</strong>{" "}may
                be parked on the property, unless the office agrees otherwise in writing. There
                are not enough spaces when some homes keep three or four. If you need more room
                than that, call the office before {formatDate(byDate)} and we will talk it
                through.
              </li>
              <li>
                <strong>Plates must be present and not expired, and it has to run.</strong>{" "}Every
                vehicle must display a license plate that is current and in date, and must be
                operable. A temporary tag counts only while it is still in date —{" "}
                <strong>an expired tag is treated the same as no plate at all.</strong>{" "}A vehicle
                with a missing or expired plate, or one that does not run, may be towed at the
                vehicle owner&apos;s expense and may also be reported to the City of Wheat Ridge
                as a nonoperative vehicle. If you are waiting on the DMV, tell the office now and
                we will work with you.
              </li>
              <li>
                <strong>No space is assigned to your home.</strong>{" "}Parking here is unassigned and
                is a privilege the office controls — it is not a space rented to you with your
                home.
              </li>
              <li>
                <strong>Never in the fire lane.</strong>{" "}It has to stay clear for the fire
                department.
              </li>
              <li>
                <strong>No storage, no repairs, no washing.</strong>{" "}No vehicle storage and no
                trailers, except briefly while moving in or out. Repairs are limited to changing a
                flat tire or adding fluids — no cars on jacks and no oil changes.
              </li>
              <li>
                <strong>Motorcycles are fine</strong>{" "}as long as one isn&apos;t taking up a full
                car space that somebody else could use.
              </li>
            </ol>

            <div className="mb-5 rounded border-2 border-pine/30 bg-pine/5 p-4 print:bg-transparent">
              <p className="font-display text-base font-semibold text-ink">
                If something here does not fit your situation, please call us
              </p>
              <p className="mt-1 text-sm leading-relaxed text-ink">
                <strong>(720) 527-2596</strong>, any time before {formatDate(byDate)}. If your tag
                has run out, if you are stuck waiting on the DMV or a title, if your household has
                three drivers and genuinely needs three cars, if you are caring for someone who
                needs to park close — tell us. We will work it out with you and put it in writing
                so nobody bothers you about it again. We only ever act on the vehicles we have
                heard nothing at all about.
              </p>
            </div>

            <div className="mb-5 border-t-2 border-ink pt-4">
              <p className="mb-3 text-sm leading-relaxed text-ink">
                <strong>Please sign and return.</strong>{" "}Signing says you received this policy and
                that the vehicles written above are the ones your home parks here. It is not an
                admission of anything.
              </p>
              <div className="grid grid-cols-2 gap-6 text-xs text-ink-soft">
                <div>
                  <div className="mb-1 h-8 border-b border-ink" />
                  Resident signature
                </div>
                <div>
                  <div className="mb-1 h-8 border-b border-ink" />
                  Date
                </div>
                <div>
                  <div className="mb-1 h-8 border-b border-ink" />
                  Print name
                </div>
                <div>
                  <div className="mb-1 h-8 border-b border-ink" />
                  Best phone number
                </div>
                <div className="col-span-2">
                  <div className="mb-1 h-8 border-b border-ink" />
                  Email address — so we can reach you about your home, and set
                  up your portal login if you&apos;d like one
                </div>
              </div>
            </div>

            <div className="mb-5 rounded border border-clay bg-cream/60 p-3 text-xs text-ink-soft print:bg-transparent">
              <p className="mb-2 font-medium uppercase tracking-wide">Office use — record of delivery</p>
              <div className="grid grid-cols-3 gap-4">
                <div>
                  <div className="mb-1 h-6 border-b border-ink/40" />
                  Delivered by
                </div>
                <div>
                  <div className="mb-1 h-6 border-b border-ink/40" />
                  Date delivered
                </div>
                <div>
                  <div className="mb-1 h-6 border-b border-ink/40" />
                  Hand / door / mail
                </div>
              </div>
            </div>

            <div className="border-t border-clay pt-4 text-sm text-ink-soft">
              <p>
                You can also add your vehicles yourself at{" "}
                <strong className="text-ink">38thaveproperties.com</strong>{" "}→ Parking. If you
                don&apos;t have a portal login yet, call the office and we&apos;ll set one up.
              </p>
              <p className="mt-3">
                Thank you for bearing with us on this. Everybody at {active.name} should be able
                to park at their own home, and after {formatDate(byDate)} they will be.
              </p>
              <p className="mt-3">38th Ave Properties · (720) 527-2596</p>
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}
