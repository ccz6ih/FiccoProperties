"use client";

import { useActionState, useEffect, useRef } from "react";
import { Button } from "@/components/ui";
import { registerVehicle, removeVehicle, type ParkingState } from "@/app/(resident)/portal/parking/actions";
import { describeVehicle, plateStatus, PLATE_LABEL, type Vehicle } from "@/lib/parking";

const initial: ParkingState = { ok: false };

const inputClass =
  "w-full rounded-xl border border-clay-deep bg-white/80 px-4 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:border-pine focus:outline-none focus:ring-2 focus:ring-pine/30";

export function ParkingForm({
  vehicles,
  limit,
  today,
}: {
  vehicles: Vehicle[];
  limit: number;
  /** Today as YYYY-MM-DD, resolved on the server so the page stays pure. */
  today: string;
}) {
  const [state, action, pending] = useActionState(registerVehicle, initial);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.ok) formRef.current?.reset();
  }, [state.ok]);

  const over = vehicles.length > limit;

  return (
    <div>
      {vehicles.length > 0 ? (
        <ul className="mb-6 divide-y divide-clay">
          {vehicles.map((v) => {
            const status = plateStatus(v, today);
            return (
            <li key={v.id} className="flex items-center justify-between gap-3 py-3">
              <div>
                <p className="text-sm font-medium text-ink">{describeVehicle(v)}</p>
                {(status === "none" || status === "expired" || status === "soon") && (
                  <p className="text-xs font-semibold text-terracotta-dark">
                    {PLATE_LABEL[status]}
                    {status === "expired" || status === "soon"
                      ? ` — ${v.plateExpires}. Please renew it, or call us if you're waiting on the DMV.`
                      : " — please add it."}
                  </p>
                )}
                {v.notes && <p className="text-xs text-ink-soft">{v.notes}</p>}
              </div>
              <form action={removeVehicle}>
                <input type="hidden" name="id" value={v.id} />
                <Button
                  type="submit"
                  variant="ghost"
                  className="h-8 px-3 text-xs text-terracotta-dark"
                >
                  Remove
                </Button>
              </form>
            </li>
            );
          })}
        </ul>
      ) : (
        <p className="mb-6 rounded-xl border border-clay bg-cream px-4 py-3 text-sm text-ink-soft">
          Nothing registered for your home yet.
        </p>
      )}

      {over && (
        <div className="mb-6 rounded-xl border border-terracotta/40 bg-terracotta-soft px-4 py-3 text-sm text-terracotta-dark">
          That&apos;s {vehicles.length} vehicles for your home, and the limit on the property is{" "}
          {limit}. Please give the office a call so we can work it out with you — we would much
          rather sort it on the phone than by notice.
        </div>
      )}

      <form ref={formRef} action={action} className="space-y-4 border-t border-clay pt-6">
        <h3 className="font-display text-base font-semibold text-ink">Add a vehicle</h3>

        {state.error && (
          <div className="rounded-xl border border-terracotta/40 bg-terracotta-soft px-4 py-2.5 text-sm text-terracotta-dark">
            {state.error}
          </div>
        )}
        {state.ok && state.notice && (
          <div className="rounded-xl border border-pine/30 bg-pine/5 px-4 py-2.5 text-sm text-pine-dark">
            {state.notice}
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-3">
          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-ink">
              Plate <span className="text-terracotta-dark">*</span>
            </span>
            <input name="plate" required className={inputClass} placeholder="ABC-123" />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-ink">State</span>
            <input name="state" className={inputClass} placeholder="CO" defaultValue="CO" />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-ink">Tag expires</span>
            <input type="date" name="plate_expires" className={inputClass} />
            <span className="block text-xs text-ink-soft">
              Off your plate sticker or temporary tag.
            </span>
          </label>
        </div>

        <div className="grid gap-4 sm:grid-cols-4">
          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-ink">Year</span>
            <input name="year" inputMode="numeric" className={inputClass} placeholder="2019" />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-ink">Make</span>
            <input name="make" className={inputClass} placeholder="Honda" />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-ink">Model</span>
            <input name="model" className={inputClass} placeholder="Civic" />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-ink">Color</span>
            <input name="color" className={inputClass} placeholder="Silver" />
          </label>
        </div>

        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-ink">Anything we should know</span>
          <input
            name="notes"
            className={inputClass}
            placeholder="Optional — motorcycle, temporary tag, work van, etc."
          />
        </label>

        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Saving…" : "Register this vehicle"}
        </Button>
      </form>
    </div>
  );
}
