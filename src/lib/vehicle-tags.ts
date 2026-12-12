/**
 * Windscreen tow tags, and the record of having placed them.
 *
 * The reasons are split deliberately. Some of them stand on city code and the
 * vehicle's own condition, and hold whatever the lease says. Others rest on a
 * house rule, which only binds a household the rule was actually delivered to —
 * and under Colorado's 2022 towing law a nonconsensual tow needs signage naming
 * the regulation being enforced. Tagging on the weak ones before the signs say
 * so is how a landlord ends up paying for the tow and then some, so the UI says
 * which is which rather than leaving it to memory.
 */

export type TagReason =
  | "expired_plate"
  | "no_plate"
  | "inoperable"
  | "over_limit"
  | "unregistered"
  | "fire_lane";

export type ReasonSpec = {
  key: TagReason;
  /** What the tag itself says. */
  label: string;
  /** Why it holds — shown to staff, never printed. */
  basis: string;
  /**
   * `code` stands on municipal/state law and the vehicle's condition.
   * `rule` stands on the posted house rule, so it needs delivery AND signage
   * before it can support a tow.
   */
  standing: "code" | "rule";
};

export const TAG_REASONS: ReasonSpec[] = [
  {
    key: "expired_plate",
    label: "Expired registration",
    basis: "State registration law and the city nuisance code. Holds on its own.",
    standing: "code",
  },
  {
    key: "no_plate",
    label: "No licence plate",
    basis: "Same footing as an expired tag — the vehicle can't lawfully be driven.",
    standing: "code",
  },
  {
    key: "inoperable",
    label: "Inoperable (flat tyre, won't start, damaged)",
    basis: "Storing an inoperable vehicle on the property. Holds on its own.",
    standing: "code",
  },
  {
    key: "fire_lane",
    label: "Blocking a fire lane or another resident's space",
    basis: "Fire code and immediate safety. The strongest and the most urgent.",
    standing: "code",
  },
  {
    key: "over_limit",
    label: "Over the vehicle limit for this home",
    basis:
      "House rule only. Needs the policy delivered to that home AND signage naming the limit before it can support a tow.",
    standing: "rule",
  },
  {
    key: "unregistered",
    label: "Not registered to park here",
    basis:
      "House rule only. Needs the policy delivered and signage. Good as a request; weak as a tow reason.",
    standing: "rule",
  },
];

export const REASON_LABEL: Record<string, string> = Object.fromEntries(
  TAG_REASONS.map((r) => [r.key, r.label])
);

export function isTagReason(value: string): value is TagReason {
  return TAG_REASONS.some((r) => r.key === value);
}

/** True when nothing chosen stands on code — i.e. a tow would rest on signage. */
export function needsSignage(reasons: readonly string[]): boolean {
  if (reasons.length === 0) return true;
  return !reasons.some((r) => TAG_REASONS.find((s) => s.key === r)?.standing === "code");
}

export const OUTCOMES = [
  { key: "complied", label: "Fixed — plates on / moved / made operable" },
  { key: "removed", label: "Gone — the owner took it away" },
  { key: "towed", label: "Towed" },
  { key: "still_there", label: "Still there, unchanged" },
] as const;

export const OUTCOME_LABEL: Record<string, string> = Object.fromEntries(
  OUTCOMES.map((o) => [o.key, o.label])
);

/** "WHITE 2011 HONDA CIVIC · ABC-123" — for a list, never blank. */
export function describeTag(t: {
  description: string | null;
  plate: string | null;
  plate_state: string | null;
}): string {
  const bits: string[] = [];
  if (t.description?.trim()) bits.push(t.description.trim());
  if (t.plate?.trim()) {
    bits.push(`${t.plate_state?.trim() ? `${t.plate_state.trim()} ` : ""}${t.plate.trim()}`);
  }
  return bits.join(" · ") || "Vehicle (no plate or description recorded)";
}
