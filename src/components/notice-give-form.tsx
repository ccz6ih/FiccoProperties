"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui";
import { giveNotice, type GiveNoticeState } from "@/app/(resident)/portal/notice/actions";

const initial: GiveNoticeState = { ok: false };

const field =
  "w-full rounded-lg border border-clay-deep bg-white px-3 py-2 text-sm text-ink";

/**
 * The resident's own notice to vacate.
 *
 * Written for someone who is moving and may be anxious about doing this wrong,
 * so it says what happens next, shows the date that clears the 21-day minimum,
 * and asks for the forwarding address in the same breath — that is the one
 * detail that is easy today and a chase in six weeks.
 *
 * It does not refuse a date shorter than 21 days. Someone leaving sooner than
 * that is still better recorded than not, and blocking it would only push them
 * back to a phone call. The owners' email flags the short notice instead.
 */
export function NoticeGiveForm({
  today,
  earliestClear,
  existingForwarding,
}: {
  today: string;
  earliestClear: string;
  existingForwarding: string | null;
}) {
  const [state, action, pending] = useActionState(giveNotice, initial);

  if (state.ok) {
    return (
      <div className="rounded-xl border border-pine/30 bg-pine/5 p-5">
        <div className="font-display text-lg font-semibold text-pine">
          Your notice is on file
        </div>
        <p className="mt-1 text-sm text-ink-soft">{state.notice}</p>
        <p className="mt-3 text-sm text-ink-soft">
          Someone from the office will be in touch about the walk-through and your
          deposit. If anything changes, call us on (720) 527-2596 — don&apos;t rely on
          this form for a change of plan.
        </p>
      </div>
    );
  }

  return (
    <form action={action} className="space-y-4">
      <label className="block">
        <span className="mb-1 block text-sm font-medium text-ink">
          The day you&apos;ll be out
        </span>
        <input
          type="date"
          name="move_out_on"
          required
          min={today}
          className={field}
        />
        <span className="mt-1 block text-xs text-ink-faint">
          Keys back on or before this day. Colorado asks for at least 21 days&apos;
          notice on a month-to-month tenancy, so {earliestClear} or later is clear.
          If you need to go sooner, put the real date — we&apos;d rather know.
        </span>
      </label>

      <label className="block">
        <span className="mb-1 block text-sm font-medium text-ink">
          Anything you&apos;d like us to know
        </span>
        <textarea
          name="reason"
          rows={3}
          placeholder="Buying a house, moving closer to family, a new job — whatever it is."
          className={field}
        />
        <span className="mt-1 block text-xs text-ink-faint">
          Optional, and passed on as you wrote it.
        </span>
      </label>

      <label className="block">
        <span className="mb-1 block text-sm font-medium text-ink">
          Where should we send your deposit?
        </span>
        <textarea
          name="forwarding_address"
          rows={3}
          defaultValue={existingForwarding ?? ""}
          placeholder="Street, city, state, ZIP"
          className={field}
        />
        <span className="mt-1 block text-xs text-ink-faint">
          You can change this later. We have 30 days from the day you hand the keys
          back to return your deposit or send you an itemised list of any deductions.
        </span>
      </label>

      <div className="rounded-xl border border-clay bg-sand/30 p-4">
        <div className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
          What happens when you submit this
        </div>
        <ul className="mt-2 space-y-1 text-[13px] text-ink-soft">
          <li>· Your notice is dated today and put on your home&apos;s record</li>
          <li>· The owners are emailed, so nobody has to be told twice</li>
          <li>· We&apos;ll arrange a walk-through with you before you go</li>
          <li>· Your move-out photo upload opens under Tenancy → Move-out</li>
        </ul>
      </div>

      <label className="flex items-start gap-2.5">
        <input
          type="checkbox"
          name="confirm"
          className="mt-0.5 h-4 w-4 rounded border-clay-deep text-pine"
        />
        <span className="text-sm text-ink-soft">
          This is my notice to end my tenancy, and the date above is the day I&apos;ll be
          out.
        </span>
      </label>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Sending…" : "Give notice"}
        </Button>
        {state.error && (
          <span className="text-sm text-terracotta-dark">{state.error}</span>
        )}
      </div>
    </form>
  );
}
