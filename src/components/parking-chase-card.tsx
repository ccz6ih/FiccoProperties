"use client";

import Link from "next/link";
import { useActionState } from "react";
import {
  remindUnregisteredParking,
  type RemindState,
} from "@/app/(admin)/admin/parking/actions";

const initial: RemindState = { ok: false };

export type ChaseRow = {
  label: string;
  tenant: string | null;
  reachable: boolean;
  phone: string | null;
};

/**
 * The homes that still haven't registered a vehicle, split by whether an email
 * can reach them. The split is the point: emailing is one round of work and
 * walking the door notices round is another, and they need sizing separately.
 */
export function ParkingChaseCard({
  propertyId,
  propertySlug,
  rows,
  deadline,
}: {
  propertyId: string;
  propertySlug: string;
  rows: ChaseRow[];
  deadline: string;
}) {
  const [state, formAction, pending] = useActionState(remindUnregisteredParking, initial);
  if (rows.length === 0) return null;

  const byEmail = rows.filter((r) => r.reachable);
  const byDoor = rows.filter((r) => !r.reachable);

  return (
    <div className="mb-6 rounded-2xl border-2 border-gold/50 bg-gold/5 p-5 print:hidden">
      <p className="text-sm font-semibold text-ink">
        {rows.length} occupied {rows.length === 1 ? "home has" : "homes have"} no vehicle on
        file
      </p>
      <p className="mt-1 text-sm text-ink-soft">
        The deadline was {deadline}. These are the ones who haven&apos;t answered — everyone
        else is done.
      </p>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
            Can be emailed ({byEmail.length})
          </div>
          <ul className="mt-1.5 space-y-0.5 text-sm text-ink-soft">
            {byEmail.map((r) => (
              <li key={r.label}>
                <strong className="text-ink">{r.label}</strong>
                {r.tenant ? ` — ${r.tenant}` : ""}
              </li>
            ))}
            {byEmail.length === 0 && <li className="text-ink-faint">None</li>}
          </ul>
          {byEmail.length > 0 && (
            <form action={formAction} className="mt-3">
              <input type="hidden" name="property_id" value={propertyId} />
              <button
                type="submit"
                disabled={pending}
                className="inline-flex h-9 items-center rounded-full bg-pine px-4 text-sm font-medium text-cream hover:bg-pine-dark disabled:opacity-60"
              >
                {pending ? "Sending…" : `Remind these ${byEmail.length} by email`}
              </button>
            </form>
          )}
        </div>

        <div>
          <div className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
            Need a door notice ({byDoor.length})
          </div>
          <ul className="mt-1.5 space-y-0.5 text-sm text-ink-soft">
            {byDoor.map((r) => (
              <li key={r.label}>
                <strong className="text-ink">{r.label}</strong>
                {r.tenant ? ` — ${r.tenant}` : ""}
                {r.phone ? (
                  <span className="text-ink-faint"> · {r.phone}</span>
                ) : (
                  <span className="text-terracotta-dark"> · no phone either</span>
                )}
              </li>
            ))}
            {byDoor.length === 0 && <li className="text-ink-faint">None</li>}
          </ul>
          {byDoor.length > 0 && (
            <Link
              href={`/admin/parking/notice?place=${propertySlug}&who=missing`}
              className="mt-3 inline-block text-sm font-medium text-pine hover:text-pine-dark"
            >
              Print door notices for these {byDoor.length} →
            </Link>
          )}
        </div>
      </div>

      {state.notice && (
        <p className="mt-4 rounded-xl border border-pine/30 bg-pine/5 px-3 py-2 text-sm text-pine-dark">
          {state.notice}
        </p>
      )}
      {state.error && (
        <p className="mt-4 rounded-xl border border-terracotta/40 bg-terracotta/5 px-3 py-2 text-sm text-terracotta-dark">
          {state.error}
        </p>
      )}
    </div>
  );
}
