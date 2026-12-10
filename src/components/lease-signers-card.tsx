"use client";

import { useActionState } from "react";
import {
  addLeaseSigner,
  removeLeaseSigner,
  type SignerState,
} from "@/app/(admin)/admin/leases/actions";
import { formatDate } from "@/lib/format";

const initial: SignerState = { ok: false };

const inputClass =
  "w-full rounded-xl border border-clay-deep bg-white/80 px-3 py-2 text-sm text-ink placeholder:text-ink-faint focus:border-pine focus:outline-none focus:ring-2 focus:ring-pine/30";

export type SignerRow = {
  id: string;
  profile_id: string;
  signed_at: string | null;
  signature_name: string | null;
  name: string | null;
  email: string | null;
};

/**
 * Who has to sign, and who still hasn't.
 *
 * A lease names two people more often than one here, and until now only the
 * primary tenant could sign — so the second name on the paper had no way to
 * put their signature anywhere.
 */
export function LeaseSignersCard({
  leaseId,
  signers,
  primaryProfileId,
  leaseSigned,
}: {
  leaseId: string;
  signers: SignerRow[];
  primaryProfileId: string | null;
  leaseSigned: boolean;
}) {
  const [state, formAction, pending] = useActionState(addLeaseSigner, initial);
  const outstanding = signers.filter((s) => !s.signed_at);

  return (
    <div className="space-y-4">
      <ul className="space-y-2">
        {signers.map((s) => (
          <li
            key={s.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-clay bg-sand/30 px-3 py-2"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm">
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                    s.signed_at
                      ? "bg-pine text-cream"
                      : "border border-clay-deep bg-white text-ink-faint"
                  }`}
                  aria-hidden
                >
                  {s.signed_at ? "✓" : ""}
                </span>
                <span className="font-medium text-ink">
                  {s.name ?? s.email ?? "Tenant"}
                </span>
                {s.profile_id === primaryProfileId && (
                  <span className="rounded-full bg-sand px-2 py-0.5 text-[11px] font-medium text-ink-soft">
                    Primary
                  </span>
                )}
              </div>
              <div className="pl-7 text-xs text-ink-faint">
                {s.email ?? "no email — cannot be sent a link"}
                {s.signed_at
                  ? ` · signed ${formatDate(s.signed_at)}${
                      s.signature_name ? ` as “${s.signature_name}”` : ""
                    }`
                  : " · not signed yet"}
              </div>
            </div>
            {!s.signed_at && s.profile_id !== primaryProfileId && (
              <form action={removeLeaseSigner}>
                <input type="hidden" name="lease_id" value={leaseId} />
                <input type="hidden" name="signer_id" value={s.id} />
                <button
                  type="submit"
                  className="text-xs font-medium text-ink-faint hover:text-terracotta-dark"
                  title="Remove them from this lease"
                >
                  Remove
                </button>
              </form>
            )}
          </li>
        ))}
      </ul>

      {!leaseSigned && outstanding.length > 0 && (
        <p className="text-xs text-ink-faint">
          Waiting on {outstanding.length} of {signers.length}. The lease only becomes
          active once everyone has signed.
        </p>
      )}

      {!leaseSigned && (
        <form action={formAction} className="space-y-2 border-t border-clay pt-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
            Add another signer
          </div>
          <input type="hidden" name="lease_id" value={leaseId} />
          <div className="grid gap-2 sm:grid-cols-2">
            <input name="full_name" placeholder="Their full name" className={inputClass} />
            <input
              name="email"
              type="email"
              required
              placeholder="Their email"
              className={inputClass}
            />
          </div>
          <button
            type="submit"
            disabled={pending}
            className="inline-flex h-9 items-center rounded-full bg-pine px-4 text-sm font-medium text-cream hover:bg-pine-dark disabled:opacity-60"
          >
            {pending ? "Adding…" : "Add signer"}
          </button>
          <p className="text-xs text-ink-faint">
            Creates their portal login if they haven&apos;t got one, and puts them on the
            home so they get receipts, notices and maintenance too. Send the lease for
            signature afterwards to email them the link.
          </p>
          {state.error && (
            <p className="text-xs font-medium text-terracotta-dark">{state.error}</p>
          )}
          {state.ok && state.notice && (
            <p className="text-xs font-medium text-pine">{state.notice}</p>
          )}
        </form>
      )}
    </div>
  );
}
