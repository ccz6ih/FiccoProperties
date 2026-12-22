/**
 * Proof of residency, issued by the resident themselves.
 *
 * Agencies ask for this constantly — the DMV wants two proofs of address before
 * it will issue a licence, a school wants one to enrol a child, a benefits
 * office wants one before it will process anything at all. Every one of those
 * used to be a phone call to the office and a trip to collect a letter, which
 * is a day of someone's time for a document stating four facts we already hold.
 *
 * The letter asserts ONLY what the tenancy record says: who, where, since when,
 * and that they are a current resident. It deliberately does not vouch for
 * anyone — no "good standing", no payment history, no character reference,
 * nothing needing a judgement call. That is what makes it safe to issue with
 * nobody reviewing it, which is the entire point of putting it in the portal.
 *
 * Forgery is answered by the reference, not by a signature. A typed name proves
 * nothing and a scanned one proves less; a reference the office can confirm
 * over the phone is the thing an agency can actually rely on.
 */
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { addDaysIso } from "@/lib/dates";
import { formatDate, formatCents } from "@/lib/format";

const PAGE_W = 612; // US Letter at 72dpi
const PAGE_H = 792;
const MARGIN = 64;
const BODY_SIZE = 11;

/** How long a letter is good for before an agency should ask for a fresh one. */
export const RESIDENCY_LETTER_DAYS = 90;

export const OFFICE_PHONE = "(720) 527-2596";
export const OFFICE_EMAIL = "office@38thaveproperties.com";

export type ResidencyLetterData = {
  /** The household as the tenancy records it ("Dan Barone / Geimy Sundheim"). */
  residentName: string;
  /** "11250 W 38th Ave, Unit 3" */
  streetAddress: string;
  /** "Wheat Ridge, CO 80033" */
  cityStateZip: string;
  /** ISO move-in date, when one is on file. */
  since: string | null;
  /** Only set when the resident asked for rent to appear. */
  rentCents: number | null;
  /** "PR-20261222-A4F3" — what the office confirms over the phone. */
  reference: string;
  /** ISO date of issue. */
  issuedIso: string;
};

/**
 * A short reference that is easy to read down a phone line and effectively
 * impossible to guess. Date-stamped so the office can tell at a glance whether
 * a letter someone is holding is years old.
 */
export function makeResidencyReference(issuedIso: string): string {
  const stamp = issuedIso.replace(/-/g, "");
  // Ambiguous glyphs (0/O, 1/I) left out — this gets read aloud.
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let tail = "";
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  for (const b of bytes) tail += alphabet[b % alphabet.length];
  return `PR-${stamp}-${tail}`;
}

/** Greedily wrap `text` to `width`, honouring the newlines already in it. */
function wrap(
  text: string,
  width: number,
  measure: (s: string) => number
): string[] {
  const out: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    if (paragraph.trim() === "") {
      out.push("");
      continue;
    }
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (measure(candidate) <= width) {
        line = candidate;
        continue;
      }
      if (line) out.push(line);
      line = word;
    }
    if (line) out.push(line);
  }
  return out;
}

/** pdf-lib's standard fonts cannot encode curly quotes or em dashes. */
function ascii(s: string): string {
  return s
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/ /g, " ")
    .replace(/[•·]/g, "-")
    .replace(/[^\x09\x0A\x0D\x20-\xFF]/g, "");
}

export async function buildResidencyLetter(
  d: ResidencyLetterData
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const body = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const width = PAGE_W - MARGIN * 2;
  let page = doc.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - MARGIN;

  const ink = rgb(0.17, 0.15, 0.13);
  const pine = rgb(0.18, 0.36, 0.31);
  const faint = rgb(0.55, 0.52, 0.48);
  const line = rgb(0.9, 0.86, 0.78);

  const newPage = () => {
    page = doc.addPage([PAGE_W, PAGE_H]);
    y = PAGE_H - MARGIN;
  };

  const draw = (
    text: string,
    opts: {
      size?: number;
      font?: typeof body;
      color?: typeof ink;
      gap?: number;
      indent?: number;
    } = {}
  ) => {
    const size = opts.size ?? BODY_SIZE;
    const font = opts.font ?? body;
    const color = opts.color ?? ink;
    const indent = opts.indent ?? 0;
    const step = size + 5;
    for (const l of wrap(ascii(text), width - indent, (s) =>
      font.widthOfTextAtSize(s, size)
    )) {
      if (y - step < MARGIN) newPage();
      if (l)
        page.drawText(l, {
          x: MARGIN + indent,
          y: y - size,
          size,
          font,
          color,
        });
      y -= step;
    }
    y -= opts.gap ?? 0;
  };

  const rule = (gap = 16) => {
    if (y - 1 < MARGIN) newPage();
    page.drawLine({
      start: { x: MARGIN, y },
      end: { x: PAGE_W - MARGIN, y },
      thickness: 0.75,
      color: line,
    });
    y -= gap;
  };

  /** A label/value row, so an agency clerk can find a field without reading. */
  const field = (label: string, value: string) => {
    const size = BODY_SIZE;
    const step = size + 7;
    if (y - step < MARGIN) newPage();
    page.drawText(ascii(label), {
      x: MARGIN,
      y: y - size,
      size: size - 1,
      font: body,
      color: faint,
    });
    page.drawText(ascii(value), {
      x: MARGIN + 140,
      y: y - size,
      size,
      font: bold,
      color: ink,
    });
    y -= step;
  };

  // ---- Letterhead -------------------------------------------------------
  draw("38th Ave Properties", { size: 18, font: bold, color: pine });
  draw(`W 38th Ave, Wheat Ridge, CO 80033  -  ${OFFICE_PHONE}  -  ${OFFICE_EMAIL}`, {
    size: 9,
    color: faint,
    gap: 10,
  });
  rule();

  draw(formatDate(d.issuedIso), { size: 10, color: faint, gap: 14 });

  draw("TO WHOM IT MAY CONCERN", { size: 10, font: bold, color: faint, gap: 8 });
  draw(`RE: Proof of Residency - ${d.residentName}`, {
    size: 14,
    font: bold,
    gap: 14,
  });

  draw(
    "This letter confirms that the person named below is a current resident of the address shown, and that this address is their residence of record with this office.",
    { gap: 18 }
  );

  // ---- The facts --------------------------------------------------------
  field("Resident", d.residentName);
  field("Address", d.streetAddress);
  field("", d.cityStateZip);
  if (d.since) field("Residing since", formatDate(d.since));
  field("Status", "Current resident");
  if (d.rentCents !== null) field("Monthly rent", formatCents(d.rentCents));
  y -= 10;

  draw(
    "The property is owned by Ficco Brothers and managed by 38th Ave Properties.",
    { gap: 20 }
  );

  // ---- Verification -----------------------------------------------------
  rule(14);
  draw("HOW TO VERIFY THIS LETTER", { size: 10, font: bold, color: pine, gap: 8 });
  draw(
    `This letter was issued from our resident portal and carries the reference below. To confirm it is genuine, call ${OFFICE_PHONE} or email ${OFFICE_EMAIL} and quote the reference. We will confirm whether it was issued by this office.`,
    { size: 10, gap: 12 }
  );

  field("Reference", d.reference);
  field("Issued", formatDate(d.issuedIso));
  field("Valid through", formatDate(addDaysIso(d.issuedIso, RESIDENCY_LETTER_DAYS)));
  y -= 18;

  // ---- Signature, only for the agencies that insist on ink --------------
  if (y - 70 < MARGIN) newPage();
  for (const [label, x] of [
    ["Landlord / agent signature", MARGIN],
    ["Date", PAGE_W / 2 + 10],
  ] as [string, number][]) {
    const w = PAGE_W / 2 - MARGIN - 20;
    page.drawLine({
      start: { x, y: y - 2 },
      end: { x: x + w, y: y - 2 },
      thickness: 0.75,
      color: faint,
    });
    page.drawText(label, { x, y: y - 14, size: 8, font: body, color: faint });
  }
  y -= 30;

  draw(
    "A signature is only needed if the office receiving this letter requires one in ink. The reference above verifies the letter without it. If you do need it signed, bring this page to the office.",
    { size: 8, color: faint }
  );

  return await doc.save();
}
