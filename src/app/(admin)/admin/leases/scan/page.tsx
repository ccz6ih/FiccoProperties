import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PageHeader } from "@/components/dashboard-ui";
import {
  LeaseScanImporter,
  type ScanUnit,
  type ScanProperty,
} from "@/components/lease-scan-importer";
import { requireProfile, isStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Import scanned leases" };
export const dynamic = "force-dynamic";

type UnitRow = {
  id: string;
  label: string;
  property_id: string;
  properties: { name: string | null } | null;
};

/** "Unit 2" before "Unit 10", and oddly-named homes at the end. */
function unitOrder(label: string): [number, number, string] {
  const m = label.match(/(\d+)/);
  return [/^unit/i.test(label) ? 0 : 1, m ? Number.parseInt(m[1], 10) : 9999, label];
}

export default async function ImportScannedLeases() {
  const { profile } = await requireProfile("/admin/leases/scan");
  if (!isStaff(profile)) redirect("/portal");

  const supabase = await createClient();
  const db = supabase as unknown as SupabaseClient;

  const [{ data: properties }, { data: units }] = await Promise.all([
    db
      .from("properties")
      .select("id, name")
      .order("name")
      .returns<{ id: string; name: string }[]>(),
    db
      .from("units")
      .select("id, label, property_id, properties(name)")
      .returns<UnitRow[]>(),
  ]);

  const props: ScanProperty[] = (properties ?? []).map((p) => ({ id: p.id, name: p.name }));
  const list: ScanUnit[] = (units ?? [])
    .map((u) => ({
      id: u.id,
      label: u.label,
      property: u.properties?.name ?? "",
      propertyId: u.property_id,
    }))
    .sort((a, b) => {
      const [ax, ay, az] = unitOrder(a.label);
      const [bx, by, bz] = unitOrder(b.label);
      return ax - bx || ay - by || az.localeCompare(bz);
    });

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Import scanned leases"
        subtitle="A stack of paper leases into the right homes, in two passes through the feeder."
      />

      <div className="mb-6 rounded-2xl border border-clay bg-cream/60 p-5 text-sm leading-relaxed text-ink-soft">
        <p className="font-medium text-ink">Before you scan</p>
        <p className="mt-1">
          Sort the physical stack by unit number first. The homes below are guessed in that
          order, so a sorted stack turns this screen into confirming rather than choosing — which
          is where the time actually goes.
        </p>
        <p className="mt-2">
          Then: every front through the feeder in one pass, flip the whole stack, every back in a
          second pass. Two files. The backs come out reversed and this screen puts them back.
        </p>
      </div>

      <LeaseScanImporter properties={props} units={list} />

      <p className="mt-6 text-sm text-ink-soft">
        Uploaded leases land on each home&apos;s own page under Documents, where you can share
        one into a resident&apos;s portal.{" "}
        <Link href="/admin/leases" className="font-medium text-pine">
          Back to leases
        </Link>
      </p>
    </div>
  );
}
