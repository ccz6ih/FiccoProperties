"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";
import {
  addVehicleForUnit,
  type OfficeParkingState,
} from "@/app/(admin)/admin/parking/actions";

const initial: OfficeParkingState = { ok: false };

const inputClass =
  "w-full rounded-lg border border-clay-deep bg-white px-3 py-2 text-sm text-ink placeholder:text-ink-faint focus:border-pine focus:outline-none focus:ring-2 focus:ring-pine/30";

/**
 * Logging a car at the door, on a phone, one home at a time. Collapsed until
 * it's needed so the roll-up above stays readable.
 */
export function OfficeParkingForm({ unitId, unitLabel }: { unitId: string; unitLabel: string }) {
  const [state, action, pending] = useActionState(addVehicleForUnit, initial);
  const [open, setOpen] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.ok) formRef.current?.reset();
  }, [state.ok]);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-xs font-medium text-pine hover:text-pine-dark print:hidden"
      >
        + Add a vehicle
      </button>
    );
  }

  return (
    <form ref={formRef} action={action} className="mt-2 space-y-2 print:hidden">
      <input type="hidden" name="unit_id" value={unitId} />

      {state.error && <p className="text-xs text-terracotta-dark">{state.error}</p>}
      {state.ok && state.notice && <p className="text-xs text-pine-dark">{state.notice}</p>}

      <div className="grid gap-2 sm:grid-cols-6">
        <input name="plate" className={`${inputClass} sm:col-span-2`} placeholder="Plate" />
        <input name="state" className={inputClass} placeholder="CO" defaultValue="CO" />
        <input name="year" inputMode="numeric" className={inputClass} placeholder="Year" />
        <input name="make" className={inputClass} placeholder="Make" />
        <input name="model" className={inputClass} placeholder="Model" />
      </div>
      <div className="grid gap-2 sm:grid-cols-6">
        <input name="color" className={inputClass} placeholder="Color" />
        <input
          name="notes"
          className={`${inputClass} sm:col-span-5`}
          placeholder={`Notes — e.g. temp tag expires 12/15, motorcycle, tagged ${unitLabel}`}
        />
      </div>
      <div className="flex gap-2">
        <Button type="submit" variant="primary" className="h-8 px-3 text-xs" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="h-8 px-3 text-xs"
          onClick={() => setOpen(false)}
        >
          Done
        </Button>
      </div>
    </form>
  );
}
