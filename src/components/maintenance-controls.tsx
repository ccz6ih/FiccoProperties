"use client";

import { useActionState, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import {
  setMaintenanceStatus,
  setMaintenancePriority,
  setMaintenanceAssignee,
  setMaintenanceUnit,
  type MoveRequestState,
} from "@/app/(admin)/admin/maintenance/actions";

const STATUS_OPTIONS = ["open", "in_progress", "on_hold", "completed", "cancelled"];
const PRIORITY_OPTIONS = ["low", "normal", "high", "emergency"];

const selectClass =
  "w-full rounded-lg border border-clay-deep bg-white px-2.5 py-1.5 text-sm font-medium text-ink focus:border-pine focus:outline-none focus:ring-2 focus:ring-pine/30";

function label(value: string) {
  const s = value.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * These dropdowns save the moment you pick — there's no Save button. Without a
 * cue that's unnerving, so say so, and show "Saving…" while it's in flight.
 */
function SaveHint({ savedLabel = "Saves as soon as you pick" }: { savedLabel?: string }) {
  const { pending } = useFormStatus();
  return (
    <span
      className={`mt-1 block text-[11px] ${pending ? "font-medium text-pine" : "text-ink-faint"}`}
    >
      {pending ? "Saving…" : savedLabel}
    </span>
  );
}

export function MaintenanceStatusControl({ id, status }: { id: string; status: string }) {
  const formRef = useRef<HTMLFormElement>(null);
  return (
    <form ref={formRef} action={setMaintenanceStatus}>
      <input type="hidden" name="id" value={id} />
      <select
        name="status"
        defaultValue={status}
        onChange={() => formRef.current?.requestSubmit()}
        className={selectClass}
      >
        {STATUS_OPTIONS.map((o) => (
          <option key={o} value={o}>
            {label(o)}
          </option>
        ))}
      </select>
      <SaveHint
        savedLabel={
          status === "completed"
            ? "✓ Completed — saved"
            : "Saves as soon as you pick"
        }
      />
    </form>
  );
}

export function MaintenancePriorityControl({ id, priority }: { id: string; priority: string }) {
  const formRef = useRef<HTMLFormElement>(null);
  return (
    <form ref={formRef} action={setMaintenancePriority}>
      <input type="hidden" name="id" value={id} />
      <select
        name="priority"
        defaultValue={priority}
        onChange={() => formRef.current?.requestSubmit()}
        className={selectClass}
      >
        {PRIORITY_OPTIONS.map((o) => (
          <option key={o} value={o}>
            {label(o)}
          </option>
        ))}
      </select>
      <SaveHint />
    </form>
  );
}

export type MoveUnitOpt = { id: string; label: string; property: string };

const moveInitial: MoveRequestState = { ok: false };

/**
 * Filed against the wrong home — move it.
 *
 * Every property has a "Unit 16", so picking the right unit number under the
 * wrong property is easy, and until now it could not be undone from any screen.
 *
 * Unlike the other controls here this one does NOT save on pick. Moving a
 * request to another home is not something to do by brushing a dropdown, so the
 * button stays disabled until the selection actually differs and the move needs
 * a deliberate click.
 */
export function MaintenanceMoveControl({
  id,
  currentUnitId,
  units,
  workOrderSentAt,
}: {
  id: string;
  currentUnitId: string | null;
  units: MoveUnitOpt[];
  workOrderSentAt: string | null;
}) {
  const [state, action, pending] = useActionState(setMaintenanceUnit, moveInitial);
  const [picked, setPicked] = useState(currentUnitId ?? "");

  const byProperty = new Map<string, MoveUnitOpt[]>();
  for (const u of units) {
    const arr = byProperty.get(u.property) ?? [];
    arr.push(u);
    byProperty.set(u.property, arr);
  }

  const moved = picked !== (currentUnitId ?? "") && picked !== "";

  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="id" value={id} />
      <span className="block text-xs font-medium uppercase tracking-wide text-ink-faint">
        Filed under
      </span>
      <select
        name="unit_id"
        value={picked}
        onChange={(e) => setPicked(e.target.value)}
        className={selectClass}
      >
        <option value="">No home</option>
        {[...byProperty.entries()].map(([prop, list]) => (
          <optgroup key={prop} label={prop}>
            {list.map((u) => (
              <option key={u.id} value={u.id}>
                {prop} · {u.label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>

      {moved && workOrderSentAt && (
        <p className="text-[11px] font-medium text-terracotta-dark">
          A work order has already gone out naming the current home. If the vendor is
          still coming, re-send it after you move this.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="submit"
          disabled={!moved || pending}
          className="inline-flex h-9 items-center rounded-full bg-pine px-4 text-xs font-medium text-cream transition-colors hover:bg-pine-dark disabled:cursor-not-allowed disabled:bg-clay-deep disabled:text-ink-faint"
        >
          {pending ? "Moving…" : "Move it"}
        </button>
        {state.ok && state.notice && (
          <span className="text-[11px] font-medium text-pine">{state.notice}</span>
        )}
        {state.error && (
          <span className="text-[11px] text-terracotta-dark">{state.error}</span>
        )}
      </div>
      {!moved && !state.ok && (
        <span className="block text-[11px] text-ink-faint">
          Pick a different home to move this request. The change is noted in the
          activity log.
        </span>
      )}
    </form>
  );
}

export function MaintenanceAssigneeControl({
  id,
  assignedTo,
  staff,
}: {
  id: string;
  assignedTo: string | null;
  staff: { id: string; full_name: string | null; email: string | null }[];
}) {
  const formRef = useRef<HTMLFormElement>(null);
  return (
    <form ref={formRef} action={setMaintenanceAssignee}>
      <input type="hidden" name="id" value={id} />
      <select
        name="assigned_to"
        defaultValue={assignedTo ?? ""}
        onChange={() => formRef.current?.requestSubmit()}
        className={selectClass}
      >
        <option value="">Unassigned</option>
        {staff.map((s) => (
          <option key={s.id} value={s.id}>
            {s.full_name ?? s.email ?? "Staff member"}
          </option>
        ))}
      </select>
      <SaveHint />
    </form>
  );
}
