/**
 * Append the companion letter to a filled court form, as pages of the same PDF.
 *
 * The form is the operative notice; the letter is what makes it legible to the
 * person reading it off their door — the balance, the months missed, the offer
 * of mediation. They have to travel together, and they have to be ONE print
 * job: a flow that needs two separate prints is a flow where half of it gets
 * left in the tray.
 */
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const PAGE_W = 612; // US Letter at 72dpi
const PAGE_H = 792;
const MARGIN = 64;
const BODY_SIZE = 10;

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
      // A single word longer than the line (a URL, a long email) is cut rather
      // than allowed to run off the page.
      if (measure(word) > width) {
        let chunk = "";
        for (const ch of word) {
          if (measure(chunk + ch) > width) {
            out.push(chunk);
            chunk = ch;
          } else chunk += ch;
        }
        line = chunk;
      } else line = word;
    }
    if (line) out.push(line);
  }
  return out;
}

export type LetterData = {
  title: string;
  body: string;
  homeLabel: string | null;
  recipientName: string | null;
  dateLabel: string;
};

/**
 * Returns new PDF bytes: the given document, then the letter. Sanitises the
 * text to WinAnsi, because pdf-lib's standard fonts cannot encode the typographic
 * dashes and curly quotes the notice templates use and will throw on them.
 */
export async function appendCompanionLetter(
  formBytes: Uint8Array,
  letter: LetterData
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(formBytes, { ignoreEncryption: true });
  const body = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const ascii = (s: string) =>
    s
      .replace(/[‘’‚‛]/g, "'")
      .replace(/[“”„]/g, '"')
      .replace(/[–—]/g, "-")
      .replace(/…/g, "...")
      .replace(/ /g, " ")
      .replace(/[•]/g, "-")
      // Anything still outside WinAnsi would throw at draw time.
      .replace(/[^\x09\x0A\x0D\x20-\xFF]/g, "");

  const width = PAGE_W - MARGIN * 2;
  let page = doc.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - MARGIN;

  const ink = rgb(0.17, 0.15, 0.13);
  const pine = rgb(0.18, 0.36, 0.31);
  const faint = rgb(0.55, 0.52, 0.48);

  const newPage = () => {
    page = doc.addPage([PAGE_W, PAGE_H]);
    y = PAGE_H - MARGIN;
  };

  const draw = (
    text: string,
    opts: { size?: number; font?: typeof body; color?: typeof ink; gap?: number } = {}
  ) => {
    const size = opts.size ?? BODY_SIZE;
    const font = opts.font ?? body;
    const color = opts.color ?? ink;
    const step = size + 4;
    for (const line of wrap(ascii(text), width, (s) => font.widthOfTextAtSize(s, size))) {
      if (y - step < MARGIN) newPage();
      if (line) page.drawText(line, { x: MARGIN, y: y - size, size, font, color });
      y -= step;
    }
    y -= opts.gap ?? 0;
  };

  // Letterhead
  draw("38th Ave Properties", { size: 16, font: bold, color: pine });
  draw("W 38th Ave, Wheat Ridge, CO 80033  ·  office@38thaveproperties.com", {
    size: 9,
    color: faint,
    gap: 10,
  });

  if (y - 1 < MARGIN) newPage();
  page.drawLine({
    start: { x: MARGIN, y },
    end: { x: PAGE_W - MARGIN, y },
    thickness: 0.75,
    color: rgb(0.9, 0.86, 0.78),
  });
  y -= 16;

  draw(letter.dateLabel, { size: 9, color: faint, gap: 6 });
  if (letter.recipientName) draw(letter.recipientName, { font: bold });
  if (letter.homeLabel) draw(letter.homeLabel, { size: 9, color: faint });
  y -= 10;

  draw(letter.title, { size: 12, font: bold, gap: 8 });
  draw(letter.body, { gap: 24 });

  // Signature block — a line for a pen, never a typed name.
  if (y - 60 < MARGIN) newPage();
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

  return await doc.save({ updateFieldAppearances: false });
}
