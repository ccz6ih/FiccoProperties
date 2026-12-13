import Link from "next/link";
import { Card, Eyebrow } from "@/components/ui";
import { PageHeader, EmptyState } from "@/components/dashboard-ui";
import { NoticeGiveForm } from "@/components/notice-give-form";
import { requireProfile } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { getResidentUnitId } from "@/lib/occupancy";
import { formatDate } from "@/lib/format";
import { todayDenver, addDaysIso, daysBetweenIso } from "@/lib/dates";
import { MIN_NOTICE_DAYS } from "@/lib/notice-email";
import type { SupabaseClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

type OccRow = {
  notice_given_on: string | null;
  notice_move_out_on: string | null;
  notice_reason: string | null;
  forwarding_address: string | null;
  units: { label: string; properties: { name: string | null } | null } | null;
};

/**
 * Giving notice, from the resident's side.
 *
 * Every departure used to arrive as a letter or a text that someone then had to
 * remember to key in — which meant the date, the reason and the forwarding
 * address lived in a phone until they were needed. Here the resident puts them
 * in once and the record is made on the spot.
 */
export default async function GiveNoticePage() {
  const { user, profile } = await requireProfile("/portal/notice");

  const unitId = await getResidentUnitId(user.id);
  let occ: OccRow | null = null;
  if (unitId) {
    const admin = createAdminClient() as unknown as SupabaseClient;
    const { data } = await admin
      .from("unit_occupancy")
      .select(
        "notice_given_on, notice_move_out_on, notice_reason, forwarding_address, units:unit_id(label, properties(name))"
      )
      .eq("unit_id", unitId)
      .maybeSingle<OccRow>();
    occ = data;
  }

  const firstName = profile?.full_name?.split(" ")[0] ?? "there";
  const home = occ?.units
    ? `${occ.units.properties?.name ?? ""} · ${occ.units.label}`
    : null;

  if (!unitId || !occ) {
    return (
      <div className="mx-auto max-w-2xl">
        <PageHeader title="Give notice" subtitle="Ending your tenancy." />
        <EmptyState
          title="No home on file"
          body="We don't have a tenancy linked to your account yet. Please call the office on (720) 527-2596 and we'll sort it out."
        />
      </div>
    );
  }

  const today = todayDenver();
  const standing = occ.notice_move_out_on;

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Give notice"
        subtitle={home ? `${firstName} — ${home}` : firstName}
      />

      {standing ? (
        <Card className="mb-6 border-terracotta/30 bg-terracotta/5 p-6">
          <Eyebrow>Your notice is on file</Eyebrow>
          <div className="mt-2 font-display text-2xl text-ink">
            You&apos;re out on {formatDate(standing)}
          </div>
          <p className="mt-1 text-sm text-ink-soft">
            {occ.notice_given_on
              ? `Given ${formatDate(occ.notice_given_on)} — ${daysBetweenIso(
                  occ.notice_given_on,
                  standing
                )} days' notice.`
              : null}{" "}
            Keys back on or before that day.
          </p>

          {occ.notice_reason && (
            <div className="mt-4 whitespace-pre-line border-l-2 border-terracotta/40 pl-3 text-sm italic text-ink-soft">
              {occ.notice_reason}
            </div>
          )}

          <div className="mt-4 rounded-xl border border-clay bg-cream p-4">
            <div className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
              Your deposit goes to
            </div>
            {occ.forwarding_address ? (
              <div className="mt-1 whitespace-pre-line text-sm font-medium text-ink">
                {occ.forwarding_address}
              </div>
            ) : (
              <div className="mt-1 text-sm font-medium text-terracotta-dark">
                We don&apos;t have an address yet — please add one below.
              </div>
            )}
          </div>

          <p className="mt-4 text-sm text-ink-soft">
            Next:{" "}
            <Link href="/portal/move-out" className="font-medium text-pine underline">
              upload your move-out photos
            </Link>{" "}
            as you empty the home. They&apos;re the best protection your deposit has.
          </p>
        </Card>
      ) : (
        <Card className="mb-6 p-6">
          <Eyebrow>Before you start</Eyebrow>
          <p className="mt-2 text-sm leading-relaxed text-ink-soft">
            This is the formal way to tell us you&apos;re leaving, and it counts as your
            written notice — you don&apos;t need to send a letter as well. You&apos;ll
            need the date you&apos;ll be out and an address for your deposit. It takes
            about a minute.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-ink-soft">
            If you&apos;d rather tell us in person, or you&apos;re not sure yet, call the
            office on <span className="font-medium text-ink">(720) 527-2596</span> — this
            form is a convenience, not the only way.
          </p>
        </Card>
      )}

      <Card className="p-6">
        <Eyebrow>{standing ? "Change your notice" : "Your notice"}</Eyebrow>
        {standing && (
          <p className="mb-4 mt-1 text-sm text-ink-soft">
            Submitting this again replaces the dates above. If you&apos;ve decided to
            stay, call the office — that isn&apos;t something to do through a form.
          </p>
        )}
        <div className={standing ? "" : "mt-4"}>
          <NoticeGiveForm
            today={today}
            earliestClear={formatDate(addDaysIso(today, MIN_NOTICE_DAYS))}
            existingForwarding={occ.forwarding_address}
          />
        </div>
      </Card>
    </div>
  );
}
