"use client";

import { useActionState, useRef } from "react";
import {
  setUnitRentInline,
  type RentInlineState,
} from "@/app/(admin)/admin/properties/actions";

const initial: RentInlineState = { ok: false };

/**
 * The price cell on the community roster — type over it and it saves.
 *
 * `target` says which of a home's two prices this is editing: "asking" is the
 * unit's listing rent (public), "tenancy" is what the current resident pays
 * (what billing charges). The label under the box names it, because the two
 * look identical and only one of them is the one you meant.
 *
 * The input is uncontrolled and keyed on the saved figure, so a save (or
 * anyone else's edit) re-seeds it without this component having to mirror
 * server state in a hook.
 */
export function UnitRentControl({
  unitId,
  propertySlug,
  rentCents,
  target,
  listedPublicly = false,
}: {
  unitId: string;
  propertySlug: string;
  rentCents: number | null;
  target: "asking" | "tenancy";
  /** True when this home's status puts it on the public availability page, so
   *  the label can say the price is on show rather than just on file. */
  listedPublicly?: boolean;
}) {
  const [state, formAction, pending] = useActionState(setUnitRentInline, initial);
  const formRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const saved = rentCents == null ? "" : String(rentCents / 100);

  // Don't fire a write for a blur that didn't change anything — this cell is
  // tabbed through constantly.
  const submitIfChanged = () => {
    if ((inputRef.current?.value ?? "").trim() === saved) return;
    formRef.current?.requestSubmit();
  };

  return (
    <form ref={formRef} action={formAction} className="w-[7rem]">
      <input type="hidden" name="id" value={unitId} />
      <input type="hidden" name="target" value={target} />
      <input type="hidden" name="property_slug" value={propertySlug} />

      <div className="flex items-center rounded-lg border border-clay-deep bg-white focus-within:border-pine focus-within:ring-2 focus-within:ring-pine/30">
        <span className="pl-2 text-xs text-ink-faint">$</span>
        <input
          key={saved}
          ref={inputRef}
          name="rent_dollars"
          type="number"
          min="0"
          step="any"
          inputMode="decimal"
          defaultValue={saved}
          onBlur={submitIfChanged}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submitIfChanged();
            }
            if (e.key === "Escape" && inputRef.current) {
              inputRef.current.value = saved;
              inputRef.current.blur();
            }
          }}
          placeholder="—"
          aria-label={target === "asking" ? "Asking rent" : "Rent they pay"}
          className="w-full bg-transparent px-1.5 py-1.5 text-xs font-medium text-ink focus:outline-none"
        />
      </div>

      <div className="mt-1 text-[11px] leading-tight" aria-live="polite">
        {pending ? (
          <span className="text-ink-faint">Saving…</span>
        ) : state.error ? (
          <span className="text-terracotta-dark">{state.error}</span>
        ) : state.ok ? (
          <span className="text-pine">Saved ✓</span>
        ) : (
          <span className="text-ink-faint">
            {target === "tenancy"
              ? "They pay"
              : listedPublicly
                ? "Asking · public"
                : "Asking"}
          </span>
        )}
      </div>
    </form>
  );
}
