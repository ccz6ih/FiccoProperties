"use client";

import { useActionState } from "react";
import { setNoticeServed, type ServeState } from "@/app/(admin)/admin/notices/actions";

const initial: ServeState = { ok: false };

const inputClass =
  "w-full rounded-xl border border-clay-deep bg-white/80 px-4 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:border-pine focus:outline-none focus:ring-2 focus:ring-pine/30";

const METHODS: Array<{ value: string; label: string; statutory: boolean }> = [
  { value: "posted", label: "Posted on the door", statutory: true },
  { value: "hand", label: "Handed to them", statutory: true },
  { value: "mailed", label: "Mailed", statutory: false },
  { value: "email", label: "Email", statutory: false },
  { value: "portal", label: "Resident portal", statutory: false },
];

/**
 * Records service, and refuses it when the deadline printed on the paper is
 * shorter than the statute allows from the day it went out. The refusal text
 * comes back from the server, which is the only side that knows what the
 * document actually says.
 */
export function NoticeServeForm({
  id,
  servedAt,
  servedMethod,
  today,
}: {
  id: string;
  servedAt: string | null;
  servedMethod: string | null;
  today: string;
}) {
  const [state, formAction, pending] = useActionState(setNoticeServed, initial);

  return (
    <div className="space-y-3">
      <form action={formAction} className="grid gap-4 sm:grid-cols-3">
        <input type="hidden" name="id" value={id} />
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-ink">Served date</span>
          <input
            type="date"
            name="served_at"
            required
            max={today}
            defaultValue={servedAt ?? today}
            className={inputClass}
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-ink">How</span>
          <select
            name="served_method"
            required
            defaultValue={servedMethod ?? "posted"}
            className={inputClass}
          >
            {METHODS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
                {m.statutory ? "" : " (not service on its own)"}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-end">
          <button
            type="submit"
            disabled={pending}
            className="inline-flex h-10 items-center rounded-full bg-pine px-5 text-sm font-medium text-cream transition-colors hover:bg-pine-dark disabled:opacity-60"
          >
            {pending ? "Recording…" : "Record service"}
          </button>
        </div>
      </form>

      {state.error && (
        <div
          className="rounded-xl border-2 border-terracotta/45 bg-terracotta/5 px-4 py-3 text-sm text-terracotta-dark"
          aria-live="polite"
        >
          <span className="font-semibold">Not recorded.</span> {state.error}
        </div>
      )}
      {state.ok && state.notice && (
        <div
          className="rounded-xl border border-pine/30 bg-pine/5 px-4 py-3 text-sm text-pine-dark"
          aria-live="polite"
        >
          {state.notice}
        </div>
      )}
    </div>
  );
}
