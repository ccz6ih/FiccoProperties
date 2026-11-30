import type { Metadata } from "next";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Card, Eyebrow } from "@/components/ui";
import { PageHeader, EmptyState } from "@/components/dashboard-ui";
import { ParkingForm } from "@/components/parking-form";
import { requireProfile } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { getResidentUnitId } from "@/lib/occupancy";
import { VEHICLES_PER_HOME, VEHICLE_FIELDS, toVehicle } from "@/lib/parking";
import { TOWNHOME_SLUGS } from "@/lib/house-guides";

export const metadata: Metadata = { title: "Parking" };
export const dynamic = "force-dynamic";

type UnitRow = {
  label: string;
  properties: { name: string | null; slug: string | null } | null;
};

export default async function ParkingPage() {
  const { user, profile } = await requireProfile("/portal/parking");
  const unitId = await getResidentUnitId(user.id);

  if (!unitId) {
    return (
      <div className="mx-auto max-w-3xl">
        <PageHeader title="Parking" subtitle="Your registered vehicles." />
        <EmptyState
          title="No home on file"
          body="Give the office a call and we'll get your home linked to your account."
        />
      </div>
    );
  }

  // Read through the service-role client so a co-tenant sees the whole home's
  // vehicles the same way the primary leaseholder does.
  const admin = createAdminClient() as unknown as SupabaseClient;
  const [{ data: unit }, { data: vehicles }] = await Promise.all([
    admin
      .from("units")
      .select("label, properties(name, slug)")
      .eq("id", unitId)
      .maybeSingle<UnitRow>(),
    admin
      .from("vehicles")
      .select(VEHICLE_FIELDS)
      .eq("unit_id", unitId)
      .order("created_at", { ascending: true })
      .returns<Parameters<typeof toVehicle>[0][]>(),
  ]);

  const today = new Date().toISOString().slice(0, 10);

  const firstName = profile?.full_name?.split(" ")[0] ?? "there";
  const home = unit ? `${unit.properties?.name ?? ""} · ${unit.label}` : null;
  const isTownhome = TOWNHOME_SLUGS.includes(unit?.properties?.slug ?? "");

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Parking" subtitle={home ? `${firstName} — ${home}` : firstName} />

      <Card className="mb-6 p-6">
        <Eyebrow>Why we&apos;re asking</Eyebrow>
        <p className="mt-1 text-sm leading-relaxed text-ink-soft">
          Several residents told us they couldn&apos;t find anywhere to park at their own home.
          They were right to tell us, and we&apos;re fixing it.
        </p>
        <p className="mt-3 text-sm leading-relaxed text-ink-soft">
          There are cars in these lots that nobody can account for, taking spaces from people who
          live here. We can&apos;t have them removed, because from the outside there&apos;s no way
          to tell a neglected car from yours. The moment we know which vehicle belongs to which
          home, that problem goes away — we clear out what doesn&apos;t belong and leave your car
          completely alone.
        </p>
        <p className="mt-3 text-sm leading-relaxed text-ink-soft">
          So please add every vehicle you park here — a second car, a work vehicle, a motorcycle.
          About a minute each. The plate and its expiry date are the parts that matter.
        </p>
      </Card>

      <Card className="mb-6 p-6">
        <Eyebrow>Your home&apos;s vehicles</Eyebrow>
        <p className="mb-5 mt-1 text-sm text-ink-soft">
          Up to {VEHICLES_PER_HOME} vehicles per home on the property. Everyone on your lease sees
          and can update this list.
        </p>
        <ParkingForm
          vehicles={(vehicles ?? []).map(toVehicle)}
          limit={VEHICLES_PER_HOME}
          today={today}
        />
      </Card>

      <Card className="p-6">
        <Eyebrow>The parking rules</Eyebrow>
        <ul className="mt-2 space-y-3 text-sm leading-relaxed text-ink-soft">
          <li>
            <strong className="text-ink">Current plates, and it has to run.</strong>{" "}Every vehicle
            must show a license plate that is <strong className="text-ink">present and not
            expired</strong>, and must be operable. A temporary tag counts only while it is still
            in date — an expired tag is treated the same as no plate at all. A missing, expired or
            dead vehicle can be towed at the owner&apos;s expense. If you are waiting on the DMV,
            tell us now and we will work with you; we only act on the ones we have heard nothing
            about.
          </li>
          <li>
            <strong className="text-ink">
              Up to {VEHICLES_PER_HOME} vehicles per home.
            </strong>{" "}
            There are fewer spaces than there are cars when some homes keep three or four. If you
            need more room than that, call the office rather than waiting for a notice.
          </li>
          {isTownhome && (
            <li>
              <strong className="text-ink">One in front, the rest in the back lot.</strong>{" "}Please
              keep to one vehicle in front of your town home. Second vehicles and visitors use the
              rear parking lot.
            </li>
          )}
          <li>
            <strong className="text-ink">Never in the fire lane.</strong>{" "}It has to stay clear for
            the fire department — this isn&apos;t ours to bend.
          </li>
          <li>
            <strong className="text-ink">No storage, no repairs, no washing.</strong>{" "}No vehicle
            storage and no trailers, except briefly while you&apos;re moving in. Repairs are
            limited to a flat tire or topping up fluids — no cars on jacks, no oil changes, and no
            washing in the lot.
          </li>
          <li>
            <strong className="text-ink">Motorcycles are fine.</strong>{" "}We just ask that a
            motorcycle doesn&apos;t take up a full car space that someone else could use.
          </li>
        </ul>
        <p className="mt-5 text-sm text-ink-soft">
          Questions, or a situation that doesn&apos;t fit the above? Call the office at{" "}
          <strong className="text-ink">(720) 527-2596</strong>{" "}— we&apos;d rather hear from you
          first.
        </p>
      </Card>
    </div>
  );
}
