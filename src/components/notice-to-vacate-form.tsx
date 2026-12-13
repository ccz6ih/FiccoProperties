"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui";
import {
  recordNoticeToVacate,
  type NoticeState,
} from "@/app/(admin)/admin/units/actions";

const initial: NoticeState = { ok: false };

const input =
  "w-full rounded-lg border border-clay-deep bg-white px-3 py-2 text-sm text-ink";

/**
 * "They told me they're leaving." Recorded the day it's said, so the turn can
 * be planned and the listing can go up before the home is even empty.
 *
 * Takes their words and their forwarding address as well as the dates. Both go
 * straight into the owners' email, and the address is the one thing that is
 * easy to get today and nearly impossible to get once they have moved — with a
 * deposit deadline running either way.
 *
 * `today` comes from the server in Mountain Time. Computing it here would be
 * the server's UTC date during the first render, which after 5pm is tomorrow.
 */
export function NoticeToVacateForm({
  unitId,
  givenOn,
  leavingOn,
  reason,
  forwarding,
  today,
}: {
  unitId: string;
  givenOn: string | null;
  leavingOn: string | null;
  reason: string | null;
  forwarding: string | null;
  today: string;
}) {
  const [state, action, pending] = useActionState(recordNoticeToVacate, initial);

  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="unit_id" value={unitId} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          <span className="mb-1 block text-xs font-medium text-ink-soft">
            They told us on
          </span>
          <input
            type="date"
            name="notice_given_on"
            required
            defaultValue={givenOn ?? today}
            className={input}
          />
        </label>
        <label>
          <span className="mb-1 block text-xs font-medium text-ink-soft">
            They&apos;ll be out by
          </span>
          <input
            type="date"
            name="notice_move_out_on"
            required
            defaultValue={leavingOn ?? ""}
            className={input}
          />
        </label>
      </div>
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-ink-soft">
          Why, in their words
        </span>
        <textarea
          name="notice_reason"
          rows={3}
          defaultValue={reason ?? ""}
          placeholder="Bought a house. Paste what they wrote if they put it in writing — it goes to Lou and Tony as they said it."
          className={input}
        />
      </label>
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-ink-soft">
          Forwarding address
        </span>
        <textarea
          name="forwarding_address"
          rows={2}
          defaultValue={forwarding ?? ""}
          placeholder="Where the deposit check goes"
          className={input}
        />
        <span className="mt-1 block text-[11px] text-ink-faint">
          Ask now, while you&apos;re still talking. Colorado gives you 30 days from the
          day they hand back the keys to mail the deposit or an itemised list of
          deductions — and the clock runs whether you have an address or not.
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Saving…" : leavingOn ? "Update the notice" : "Record the notice"}
        </Button>
        {state.ok && state.notice && <span className="text-sm text-pine">{state.notice}</span>}
        {state.error && <span className="text-sm text-terracotta-dark">{state.error}</span>}
      </div>
    </form>
  );
}
