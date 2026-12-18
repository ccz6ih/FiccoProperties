import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Card } from "@/components/ui";
import { PageHeader, EmptyState } from "@/components/dashboard-ui";
import { requireProfile, isStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { todayDenver } from "@/lib/dates";
import { STAGE_TONE, agreementStage, shortDate, stageLabel, type AgreementKind } from "@/lib/agreements";

export const metadata: Metadata = { title: "Written agreements" };
export const dynamic = "force-dynamic";

type Row = {
  id: string;
  unit_id: string;
  kind: AgreementKind;
  title: string;
  deadline: string | null;
  prepared_on: string;
  landlord_signed_at: string | null;
  given_on: string | null;
  emailed_at: string | null;
  outcome: string | null;
  cancelled_at: string | null;
  units: { label: string; properties: { name: string | null } | null } | null;
};

export default async function Agreements({ searchParams }: { searchParams: Promise<{ unit?: string }> }) {
  const { profile } = await requireProfile("/admin/agreements");
  if (!isStaff(profile)) redirect("/portal");
  const { unit } = await searchParams;

  const supabase = await createClient();
  const db = supabase as unknown as SupabaseClient;

  let q = db
    .from("agreements")
    .select("id, unit_id, kind, title, deadline, prepared_on, landlord_signed_at, given_on, emailed_at, outcome, cancelled_at, units:unit_id(label, properties(name))")
    .order("created_at", { ascending: false });
  if (unit) q = q.eq("unit_id", unit);
  const { data } = await q.returns<Row[]>();
  const rows = data ?? [];

  const counts = new Map<string, number>();
  if (rows.length > 0) {
    const { data: sigs } = await db
      .from("agreement_signatures")
      .select("agreement_id")
      .in("agreement_id", rows.map((r) => r.id))
      .returns<{ agreement_id: string }[]>();
    for (const s of sigs ?? []) counts.set(s.agreement_id, (counts.get(s.agreement_id) ?? 0) + 1);
  }
  const today = todayDenver();

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Written agreements"
        subtitle="A promise made at the door, put on paper: signed by both sides, and checked on the day."
        action={
          <Link
            href={unit ? `/admin/agreements/new?unit=${unit}` : "/admin/agreements/new"}
            className="rounded-full bg-pine px-4 py-2 text-sm font-medium text-cream hover:bg-pine-dark"
          >
            New agreement
          </Link>
        }
      />

      {rows.length > 0 ? (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-clay text-left text-xs uppercase tracking-wide text-ink-faint">
                  <th className="px-5 py-3 font-medium">Home</th>
                  <th className="px-5 py-3 font-medium">Agreement</th>
                  <th className="px-5 py-3 font-medium">Deadline</th>
                  <th className="px-5 py-3 font-medium">Where it stands</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-clay">
                {rows.map((r) => {
                  const stage = agreementStage({ ...r, signatureCount: counts.get(r.id) ?? 0 });
                  const open = !r.outcome && !r.cancelled_at;
                  const late = open && r.deadline && r.deadline < today;
                  return (
                    <tr key={r.id} className="hover:bg-sand/30">
                      <td className="px-5 py-3 text-ink-soft">
                        {r.units?.properties?.name} · {r.units?.label}
                      </td>
                      <td className="px-5 py-3">
                        <Link href={`/admin/agreements/${r.id}`} className="font-medium text-pine hover:text-pine-dark">
                          {r.title}
                        </Link>
                      </td>
                      <td className={`px-5 py-3 ${late ? "font-semibold text-terracotta-dark" : "text-ink-soft"}`}>
                        {r.deadline ? shortDate(r.deadline) : "—"}
                        {late ? " · passed" : r.deadline === today && open ? " · today" : ""}
                      </td>
                      <td className="px-5 py-3">
                        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STAGE_TONE[stage]}`}>
                          {stageLabel(stage, r.kind)}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      ) : (
        <EmptyState
          title="No written agreements yet"
          body="When someone promises something at the door (plates on by Friday, the trailer gone by the 1st), write it down here, sign it, and hand them a copy."
        />
      )}
    </div>
  );
}
