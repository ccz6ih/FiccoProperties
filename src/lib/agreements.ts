/**
 * Written agreements — a promise made at the door, put on paper.
 *
 * The first one: a household told us their truck's plates go on by the 22nd.
 * Verbal, it fails quietly — the date passes and nobody looks. Written, it has
 * a deadline both sides signed, a copy in their hands, and a task that brings
 * it back on the day. Everything here is plain functions so the same wording
 * renders on screen, on paper, and in the record.
 */
import { addDaysIso } from "@/lib/dates";
import { PARKING_EFFECTIVE, PARKING_PROPERTY_ID } from "@/lib/parking-announcement";

export type AgreementKind = "vehicle_plates" | "general";
export const AGREEMENT_KIND_LABEL: Record<AgreementKind, string> = {
  vehicle_plates: "Plates by a date",
  general: "Something else",
};

export type VehicleDetails = {
  make?: string;
  model?: string;
  year?: string;
  color?: string;
  vin_last6?: string;
  plate?: string;
  owner?: string;
};

/** The blanks printed under "The vehicle", in order. */
export const VEHICLE_LINES: { key: keyof VehicleDetails; label: string; hint?: string }[] = [
  { key: "make", label: "Make" },
  { key: "model", label: "Model" },
  { key: "year", label: "Year" },
  { key: "color", label: "Color" },
  { key: "vin_last6", label: "VIN (last 6)" },
  { key: "plate", label: "Plate or tag", hint: "blank if none yet" },
  { key: "owner", label: "Owner", hint: "registered owner's full name" },
];

export const LANDLORD_ATTESTATION =
  "I am signing this agreement for 38th Ave Properties. My typed name is my signature.";

export const RESIDENT_ATTESTATION =
  "I have read this agreement and I agree to it. Signing here is the same as signing the paper copy.";

export type Outcome = "complied" | "removed" | "not_done";

/** What can happen on the day, worded for the kind of agreement. */
export function outcomeOptions(kind: AgreementKind): { value: Outcome; label: string }[] {
  return kind === "vehicle_plates"
    ? [
        { value: "complied", label: "Plates are on" },
        { value: "removed", label: "Vehicle is gone" },
        { value: "not_done", label: "Not done" },
      ]
    : [
        { value: "complied", label: "They did it" },
        { value: "not_done", label: "Not done" },
      ];
}

export function outcomeLabel(kind: AgreementKind, o: Outcome): string {
  return outcomeOptions(kind).find((x) => x.value === o)?.label ?? o;
}

export const GIVEN_METHOD_LABEL: Record<string, string> = {
  hand: "handed to them",
  door: "taped to the door",
  mail: "mailed",
  email: "emailed",
  other: "other",
};

/** "Tuesday, December 22, 2026" (or without the weekday) from YYYY-MM-DD. */
export function longDate(iso: string, weekday = false): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: weekday ? "long" : undefined,
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

/** "Dec 22" — for lists. */
export function shortDate(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  });
}

/**
 * The plates agreement, as first written for Villa Victoria Unit 8 on
 * 17 Dec 2026. `verbal` keeps the sentence about the spoken agreement this
 * paper replaces — leave it off when nothing was agreed at the door first.
 */
export function vehiclePlatesTemplate(opts: {
  propertyId: string | null;
  propertyName: string | null;
  city: string | null;
  deadline: string;
  verbal: boolean;
}): { title: string; intro: string; terms: string[] } {
  const due = longDate(opts.deadline, true);
  const dueShort = longDate(opts.deadline);
  const after = longDate(addDaysIso(opts.deadline, 1));
  const place = opts.propertyName ? `${opts.propertyName}'s` : "The";
  const since =
    opts.propertyId === PARKING_PROPERTY_ID
      ? ` (in effect since ${longDate(PARKING_EFFECTIVE)})`
      : "";
  const code = opts.city ? `City of ${opts.city} code` : "city code";

  const intro = [
    `${place} parking rules${since} and ${code} require every vehicle parked here to have license plates that are present and in date. A temporary tag is fine while it is in date.`,
    `The vehicle below does not have current plates.`,
    opts.verbal
      ? `You told us the plates (tags) will be on it on ${dueShort}, and we agreed to that verbally. This paper puts that agreement in writing.`
      : `This paper sets the date the plates (tags) will be on it.`,
  ].join(" ");

  const terms = [
    `By the end of the day on ${due}, the vehicle will have current, valid license plates, or an in-date temporary tag, attached where they can be seen.`,
    `By the same day, you will show the office the plates or temporary tag and the registration, so we can record the plate number and expiry date.`,
    `Until then, we will not put a tow sticker on the vehicle or tow it for missing plates. All other parking rules still apply: no fire lanes, no other residents' spaces, and the vehicle must run.`,
    `If the plates are not on by the end of the day on ${dueShort}, the vehicle must be removed from the property. From ${after}, if it is still here without current plates, it may be towed at the owner's expense, as allowed by Colorado law. No further extension unless it is in writing and signed by 38th Ave Properties.`,
    opts.verbal
      ? `This replaces the verbal agreement and changes nothing else in your lease or the parking rules.`
      : `This changes nothing else in your lease or the parking rules.`,
  ];

  return { title: `Written Agreement: Plates (Tags) by ${dueShort}`, intro, terms };
}

export type Stage =
  | "draft"
  | "signed_by_us"
  | "emailed"
  | "given"
  | "signed_by_them"
  | "signed"
  | "complied"
  | "removed"
  | "not_done"
  | "cancelled";

/**
 * Where an agreement stands, derived from what's been recorded — never stored,
 * so it can't drift from the facts underneath it.
 */
export function agreementStage(a: {
  cancelled_at: string | null;
  outcome: string | null;
  landlord_signed_at: string | null;
  given_on: string | null;
  emailed_at?: string | null;
  signatureCount: number;
}): Stage {
  if (a.cancelled_at) return "cancelled";
  if (a.outcome === "complied" || a.outcome === "removed" || a.outcome === "not_done") return a.outcome;
  if (a.signatureCount > 0) return a.landlord_signed_at ? "signed" : "signed_by_them";
  if (a.emailed_at) return "emailed";
  if (a.given_on) return "given";
  if (a.landlord_signed_at) return "signed_by_us";
  return "draft";
}

export function stageLabel(stage: Stage, kind: AgreementKind): string {
  switch (stage) {
    case "draft":
      return "Not signed yet";
    case "signed_by_us":
      return "Signed by us, not given yet";
    case "given":
      return "Given to them, not signed back";
    case "emailed":
      return "Emailed to them, not signed yet";
    case "signed_by_them":
      return "Signed by them — your signature next";
    case "signed":
      return "Signed by both sides";
    case "complied":
    case "removed":
    case "not_done":
      return outcomeLabel(kind, stage);
    case "cancelled":
      return "Cancelled";
  }
}

export const STAGE_TONE: Record<Stage, string> = {
  draft: "bg-sand text-ink-soft",
  signed_by_us: "bg-gold/15 text-gold",
  given: "bg-gold/15 text-gold",
  emailed: "bg-gold/15 text-gold",
  signed_by_them: "bg-gold/15 text-gold",
  signed: "bg-pine/10 text-pine",
  complied: "bg-pine text-cream",
  removed: "bg-pine text-cream",
  not_done: "bg-terracotta/15 text-terracotta-dark",
  cancelled: "bg-clay text-ink-faint",
};

/**
 * True once nothing on the paper should change: we signed, they did, or it has
 * been emailed to them — what they open has to be what they agreed to.
 */
export function wordingLocked(a: {
  landlord_signed_at: string | null;
  signatureCount: number;
  emailed_at?: string | null;
}): boolean {
  return !!a.landlord_signed_at || a.signatureCount > 0 || !!a.emailed_at;
}

export const SITE_URL = "https://38thaveproperties.com";
export const signUrl = (token: string) => `${SITE_URL}/sign/${token}`;
/** Sign-link tokens are 32 random bytes, base64url — anything else is not ours. */
export const SIGN_TOKEN_RE = /^[A-Za-z0-9_-]{40,64}$/;

/** Turn a textarea (one term per line) into the stored list. */
export function parseTerms(raw: string | null | undefined): string[] {
  return (raw ?? "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(\d+[.)]|[-•*])\s*/, "").trim())
    .filter(Boolean);
}

export function vehicleSummary(v: VehicleDetails): string {
  return [v.color, v.year, v.make, v.model].filter(Boolean).join(" ") || "the vehicle";
}
