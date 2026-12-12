"use client";

import { useActionState, useState } from "react";
import { logVehicleTag, type TagState } from "@/app/(admin)/admin/parking/tags/actions";
import { TAG_REASONS, needsSignage } from "@/lib/vehicle-tags";

const initial: TagState = { ok: false };

const input =
  "w-full rounded-lg border border-clay-deep bg-white px-3 py-2 text-sm text-ink placeholder:text-ink-faint focus:border-pine focus:outline-none focus:ring-2 focus:ring-pine/30";

export type TagUnit = { id: string; label: string; tenant: string | null };

/**
 * Log a tag as it goes on the glass.
 *
 * The reason tick-boxes carry their standing beside them, because the choice
 * between "expired plates" and "over the limit" is the difference between a tow
 * that holds up and one that doesn't — and that is not obvious at 8am in a car
 * park with a roll of tape in your hand.
 */
export function VehicleTagForm({
  propertyId,
  units,
  defaultPlaced,
  defaultDeadline,
}: {
  propertyId: string;
  units: TagUnit[];
  defaultPlaced: string;
  defaultDeadline: string;
}) {
  const [state, formAction, pending] = useActionState(logVehicleTag, initial);
  const [reasons, setReasons] = useState<string[]>([]);
  // Remount the fields after a save so the next car starts clean, without an
  // effect that writes state during render.
  const [round, setRound] = useState(0);
  const savedRound = state.ok ? round : -1;

  const toggle = (key: string) =>
    setReasons((r) => (r.includes(key) ? r.filter((k) => k !== key) : [...r, key]));

  return (
    <form
      action={(fd) => {
        formAction(fd);
        setRound((n) => n + 1);
        setReasons([]);
      }}
      className="space-y-4"
      key={savedRound}
    >
      <input type="hidden" name="property_id" value={propertyId} />

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block space-y-1.5 sm:col-span-1">
          <span className="text-sm font-medium text-ink">Plate</span>
          <input name="plate" className={`${input} uppercase`} placeholder="ABC-123" />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-ink">State</span>
          <input name="plate_state" className={`${input} uppercase`} placeholder="CO" maxLength={3} />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-ink">Home (if known)</span>
          <select name="unit_id" className={input} defaultValue="">
            <option value="">Not known</option>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.label}
                {u.tenant ? ` — ${u.tenant}` : ""}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-ink">Description</span>
        <input
          name="description"
          className={input}
          placeholder="2011 silver Honda Civic, flat front-left tyre"
        />
      </label>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-ink">Why it&apos;s being tagged</legend>
        <div className="space-y-1.5">
          {TAG_REASONS.map((r) => (
            <label
              key={r.key}
              className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-clay px-3 py-2 hover:bg-sand/50"
            >
              <input
                type="checkbox"
                name="reasons"
                value={r.key}
                checked={reasons.includes(r.key)}
                onChange={() => toggle(r.key)}
                className="mt-0.5 h-4 w-4 accent-pine"
              />
              <span className="min-w-0">
                <span className="block text-sm text-ink">
                  {r.label}
                  <span
                    className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      r.standing === "code"
                        ? "bg-pine/10 text-pine-dark"
                        : "bg-terracotta-soft text-terracotta-dark"
                    }`}
                  >
                    {r.standing === "code" ? "stands on code" : "house rule"}
                  </span>
                </span>
                <span className="block text-xs text-ink-faint">{r.basis}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {reasons.length > 0 && needsSignage(reasons) && (
        <p className="rounded-xl border border-terracotta/40 bg-terracotta-soft px-4 py-2.5 text-sm text-terracotta-dark">
          <strong>House rule only.</strong> Nothing ticked stands on city code, so a tow here
          depends on your signs naming this rule and on the policy having been delivered to that
          home. Tag it as a warning by all means — just don&apos;t tow on this alone.
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-ink">Tag went on</span>
          <input
            type="datetime-local"
            name="placed_at"
            defaultValue={defaultPlaced}
            className={input}
            required
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-ink">Deadline on the tag</span>
          <input
            type="datetime-local"
            name="deadline_at"
            defaultValue={defaultDeadline}
            className={input}
            required
          />
          <span className="block text-xs text-ink-faint">
            At least 24 hours after it goes on. Longer is fine.
          </span>
        </label>
      </div>

      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-ink">
          Notes <span className="font-normal text-ink-faint">(optional)</span>
        </span>
        <input
          name="notes"
          className={input}
          placeholder="Photographed from the kerb. Owner spoken to 8 Dec, said he was too busy."
        />
      </label>

      <button
        type="submit"
        disabled={pending}
        className="inline-flex h-10 items-center rounded-full bg-pine px-5 text-sm font-medium text-cream hover:bg-pine-dark disabled:opacity-60"
      >
        {pending ? "Saving…" : "Log this tag"}
      </button>

      {state.error && (
        <p className="text-sm font-medium text-terracotta-dark">{state.error}</p>
      )}
      {state.ok && state.notice && (
        <p className="text-sm font-medium text-pine">{state.notice}</p>
      )}
    </form>
  );
}
