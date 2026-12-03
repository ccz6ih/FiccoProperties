/**
 * Fill the Colorado Judicial Department's own eviction notices.
 *
 * The app writes good notices, but a clerk who sees JDF 99 A every day reads it
 * in seconds and reads anything else slowly — and slowly is where a defective
 * notice gets found. The tenant's answer form even has a pre-printed box for
 * "I was served a Demand for Compliance but not given the correct cure period".
 * So the operative notice is the real form; the app's prose goes beside it as a
 * companion letter, built from the same record so the two cannot disagree on a
 * date.
 *
 * Field names were derived by reading each widget's coordinates against the
 * printed labels, not inferred from the section numbering — which does not
 * match. The cure date and time are 0.2 and 0.3, nowhere near section 4.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument, PDFTextField, PDFCheckBox, PDFRadioGroup, PDFDropdown } from "pdf-lib";

/** Which cure period applies. 38th Ave has no CARES-covered property. */
export type AgreementType = "residential" | "exempt" | "employer" | "cares";

const AGREEMENT_OPTION: Record<AgreementType, string> = {
  residential: "The tenant had a regular residential agreement.",
  exempt: "The tenant had an exempt residential agreement.",
  employer: "The home was employer-provided housing.",
  cares: "The property is a 15 U.S.C. § 9058(a)(2) CARES Act property.",
};

/** Days to cure, by agreement type — the figure the form's own table gives. */
export const CURE_DAYS: Record<AgreementType, number> = {
  residential: 10,
  exempt: 5,
  employer: 3,
  cares: 30,
};

export type SignerRole = "landlord" | "agent" | "attorney";
const SIGNER_OPTION: Record<SignerRole, string> = {
  landlord: "The Landlord",
  agent: "The Landlord's Agent",
  attorney: "The Landlord's Attorney",
};

export type ServiceMethod = "personal" | "posting";
const SERVICE_OPTION: Record<ServiceMethod, string> = {
  personal: "By Personal Service",
  posting:
    "By Posting on the property.  Enter the date personal service was attempted in the space provided.",
};

export type Jdf99aData = {
  tenantName: string;
  /** Tick "And any other occupants" — almost always yes. */
  andOtherOccupants?: boolean;
  agreementType: AgreementType;

  /** (a) Pay Your Rent */
  rentDue?: string | null;
  missedPaymentDates?: string | null;

  /** (b) Comply with the Lease */
  leaseTermViolated?: string | null;
  leaseViolationExplanation?: string | null;

  /** (c) Stop Disturbing Conduct */
  disturbingConduct?: string | null;

  streetAddress: string;
  city: string;
  county: string;
  rentAmount: string;
  rentPer: "Day" | "Week" | "Month" | "Year";

  /** Time to cure — must be at least the cure period after service. */
  cureDate: string;
  cureTime?: string;
  cureMeridiem?: "AM" | "PM";

  signerRole: SignerRole;
  signedDate: string;

  dateServed?: string | null;
  serviceMethod?: ServiceMethod | null;
  failedAttemptDates?: string | null;
};

type Form = ReturnType<PDFDocument["getForm"]>;

const set = (form: Form, touched: Set<string>, name: string, value: string | null | undefined) => {
  if (value == null || value === "") return;
  const f = form.getFieldMaybe(name);
  if (f instanceof PDFTextField) { f.setText(value); touched.add(name); }
};

const pick = (form: Form, touched: Set<string>, name: string, option: string | null | undefined) => {
  if (!option) return;
  const f = form.getFieldMaybe(name);
  if (f instanceof PDFRadioGroup) { f.select(option); touched.add(name); }
  else if (f instanceof PDFDropdown) { f.select(option); touched.add(name); }
};

const tick = (form: Form, touched: Set<string>, name: string, on: boolean | undefined) => {
  if (!on) return;
  const f = form.getFieldMaybe(name);
  if (f instanceof PDFCheckBox) { f.check(); touched.add(name); }
};

/**
 * Regenerate appearances for the fields we filled, and only those.
 *
 * form.updateFieldAppearances() walks every field in the document, and the
 * Jefferson packet carries a rich-text note box (B7.0) that pdf-lib cannot
 * read — one untouched field on an unrelated page would otherwise throw away
 * the whole filled complaint.
 */
const refresh = (form: Form, touched: Set<string>) => {
  const font = form.getDefaultFont();
  for (const name of touched) {
    const f = form.getFieldMaybe(name);
    if (!f) continue;
    // A PDF draws the whole string and then clips it to the box, so an
    // over-long value does not look wrong on screen here — it just prints
    // chopped off mid-word. Shrink it to fit instead. Only single-line fields
    // need this; the multiline boxes wrap on their own.
    if (f instanceof PDFTextField && !f.isMultiline()) {
      const text = (() => { try { return f.getText(); } catch { return null; } })();
      const widget = f.acroField.getWidgets()[0];
      if (text && widget) {
        const room = widget.getRectangle().width - 4;
        // The size lives in the field's default-appearance string, e.g.
        // "/Helv 9 Tf 0 g". A 0 there means "auto", which already fits.
        const da = f.acroField.getDefaultAppearance() ?? "";
        const size = Number(/([0-9.]+)\s+Tf/.exec(da)?.[1] ?? 10) || 10;
        let w: number | null = null;
        try { w = font.widthOfTextAtSize(text, size); } catch { /* unmeasurable */ }
        // Floor at 6pt: below that it is too small to read, and a value that
        // still will not fit is a sign the wrong thing went in the field.
        if (w != null && w > room) f.setFontSize(Math.max(6, (size * room) / w));
      }
    }
    try { f.defaultUpdateAppearances?.(font); }
    catch { /* a field that will not repaint is still filled */ }
  }
};

async function blank(file: string): Promise<Uint8Array> {
  return new Uint8Array(await readFile(path.join(process.cwd(), "public", "jdf", file)));
}

/** A filled JDF 99 A — Demand for Compliance — as PDF bytes. */
export async function fillJdf99a(d: Jdf99aData): Promise<Uint8Array> {
  const doc = await PDFDocument.load(await blank("jdf-99a.pdf"), { ignoreEncryption: true });
  const form = doc.getForm();
  const touched = new Set<string>();

  set(form, touched, "0.0", d.tenantName);
  tick(form, touched, "0.1", d.andOtherOccupants ?? true);
  pick(form, touched, "Group3.0", AGREEMENT_OPTION[d.agreementType]);

  // Grounds — only the ones that apply, each with its own explanation.
  if (d.rentDue) {
    tick(form, touched, "1A.0", true);
    set(form, touched, "1A.1", d.rentDue);
    set(form, touched, "1A.2", d.missedPaymentDates);
  }
  if (d.leaseTermViolated || d.leaseViolationExplanation) {
    tick(form, touched, "1B.0", true);
    set(form, touched, "1B.1", d.leaseTermViolated);
    set(form, touched, "1B.2", d.leaseViolationExplanation);
  }
  if (d.disturbingConduct) {
    tick(form, touched, "1C.0", true);
    set(form, touched, "1C.1", d.disturbingConduct);
  }

  set(form, touched, "4.1", d.streetAddress);
  set(form, touched, "4.2", d.city);
  set(form, touched, "4.3", d.county);
  set(form, touched, "4.7", d.rentAmount);
  pick(form, touched, "4.8", d.rentPer);

  // Time to cure. Default to the end of the day so the tenant gets the whole
  // of the final date — a morning deadline shortens the statutory period.
  set(form, touched, "0.2", d.cureDate);
  set(form, touched, "0.3", d.cureTime ?? "11:59");
  pick(form, touched, "Group4.0", d.cureMeridiem ?? "PM");

  pick(form, touched, "Group5.0", SIGNER_OPTION[d.signerRole]);
  set(form, touched, "6.2", d.signedDate);

  // Service is completed by whoever serves it, on the day they serve it.
  set(form, touched, "7.1", d.dateServed);
  pick(form, touched, "Group6.0", d.serviceMethod ? SERVICE_OPTION[d.serviceMethod] : null);
  set(form, touched, "7.2", d.failedAttemptDates);

  // Signatures stay blank: 6.1 is signed by the landlord or agent, 7.3 by
  // whoever served it. Printing a typed name in a signature box is worse than
  // leaving it for a pen.
  refresh(form, touched);
  // refresh() has already repainted what we filled; save()'s own blanket pass
  // would walk the untouched rich-text fields and throw.
  return await doc.save({ updateFieldAppearances: false });
}

/** The cure date that is exactly `days` clear days after service. */
export function cureDateFor(servedIso: string, days: number): string {
  const d = new Date(`${servedIso}T00:00:00`);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

/** MM/DD/YYYY, which is what every one of these forms asks for. */
export function usDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${m}/${d}/${y}`;
}

/* ------------------------------------------------------------------------ *
 * JDF 101 — Eviction Complaint, on the Jefferson County packet.
 *
 * Filed only once the notice period has run out. Late fees belong HERE, on
 * their own line (10A.3), not in the demand: the statute bars a fee from being
 * grounds to end a tenancy, but nothing stops claiming it as money owed, and
 * the form separates the two for exactly that reason.
 * ------------------------------------------------------------------------ */

export type Jdf101Data = {
  plaintiff: string;
  defendant: string;
  /** Who is filing — name, address and contact for section 3. */
  filedByName: string;
  filedByAddress: string;
  filedByCity: string;
  filedByState: string;
  filedByZip: string;
  filedByPhone: string;
  filedByEmail: string;

  /** Section 7 — every tenant being evicted, full names. */
  tenantsListed: string;

  streetAddress: string;
  city: string;
  county: string;
  zip: string;

  /** Section 8 — we answer No; none of the four properties is CARES-covered. */
  federallyBackedMortgage: boolean;

  writtenLease: boolean;

  /** Section 10 — the notice already served. */
  noticeServedDate: string;
  noticeType: "99a" | "99b" | "99c";
  noticeServedBy: ServiceMethod;
  failedAttempt1?: string | null;
  failedAttempt2?: string | null;

  /** Section 11(a) — unpaid rent. Fees are itemised separately by design. */
  pastDueRent?: string | null;
  lateFees?: string | null;
  missedDates?: string | null;
  dailyRent?: string | null;

  /** Section 13 — what is requested in total. */
  totalRequested?: string | null;

  /** Section 14 — must be checked against the DoD SCRA register, not assumed. */
  militaryService: boolean;

  explanation: string;

  signCity: string;
  signState: string;
  signDay: string;
  signMonth: string;
  signYear: string;
  signPrintName: string;
};

const NOTICE_OPTION: Record<Jdf101Data["noticeType"], number> = { "99a": 1, "99b": 2, "99c": 3 };

export async function fillJdf101(d: Jdf101Data): Promise<Uint8Array> {
  const doc = await PDFDocument.load(await blank("jeffco-eviction-packet.pdf"), {
    ignoreEncryption: true,
  });
  const form = doc.getForm();
  const touched = new Set<string>();
  const opt = (name: string, i: number) => {
    const f = form.getFieldMaybe(name);
    if (f instanceof PDFRadioGroup) {
      const o = f.getOptions();
      if (o[i] != null) { f.select(o[i]); touched.add(name); }
    }
  };
  // Pick by what the option SAYS, not by where it sits. The packet reuses the
  // group name "Group1.1" on several of its forms and lists District/County in
  // a different order on each, so position is not safe to rely on.
  const optLike = (name: string, re: RegExp) => {
    const f = form.getFieldMaybe(name);
    if (!(f instanceof PDFRadioGroup)) return;
    const hit = f.getOptions().find((o) => re.test(o));
    if (hit) { f.select(hit); touched.add(name); }
  };

  // Caption — the packet shares these names across its forms, so the summons,
  // answer and request for documents all take the same parties.
  set(form, touched, "π", d.plaintiff);
  set(form, touched, "∆", d.defendant);
  set(form, touched, "π_F3", d.plaintiff);
  set(form, touched, "∆_F4", d.defendant);

  set(form, touched, "Name_F5", d.filedByName);
  set(form, touched, "Street address_F6", d.filedByAddress);
  set(form, touched, "City_F7", d.filedByCity);
  set(form, touched, "State_F8", d.filedByState);
  set(form, touched, "Zip_F9", d.filedByZip);
  set(form, touched, "Phone_F10", d.filedByPhone);
  set(form, touched, "Email_F11", d.filedByEmail);
  optLike("Group1.1_F0", /County Court/i);
  opt("Group6.1", 0);    // no interpreter
  opt("Group6.3", 0);    // attend in person

  /* --- JDF 102, the Summons (packet pp 6-9) ------------------------------
   * Section C is the LANDLORD'S ATTORNEY block and stays empty: there is no
   * attorney, and a bar number cannot be invented. Section 2A (Return Date,
   * time and room) and the case number, division and courtroom are assigned
   * by the clerk at filing, so those stay empty as well. Page 9's certificate
   * of mailing swears to a mailing that has not happened, so it is left for
   * whoever mails the papers to complete and sign. */
  optLike("Group1.1", /County Court/i);
  optLike("Group8.1", /Court Clerk/i); // no attorney, so the clerk issues it
  set(form, touched, "8.4",
    `${d.filedByAddress}, ${d.filedByCity}, ${d.filedByState} ${d.filedByZip}`);
  set(form, touched, "8.5", d.filedByPhone);

  /* --- JDF 98, the Affidavit of Service (packet pp 25-27) ----------------
   * Caption and "Filed by" only. Every sworn fact about what was served, on
   * whom, where and when is left blank to be completed after service: the
   * server signs to those under oath, so they cannot be pre-filled. */
  optLike("Group1.1_F72", /County Court/i);
  set(form, touched, "π_F74", d.plaintiff);
  set(form, touched, "∆_F75", d.defendant);
  set(form, touched, "Name_F76", d.filedByName);
  set(form, touched, "Street address_F77", d.filedByAddress);
  set(form, touched, "City_F78", d.filedByCity);
  set(form, touched, "State_F79", d.filedByState);
  set(form, touched, "Zip_F80", d.filedByZip);
  set(form, touched, "Phone_F81", d.filedByPhone);
  set(form, touched, "Email_F82", d.filedByEmail);

  set(form, touched, "7.0", d.tenantsListed);
  set(form, touched, "7.1", d.streetAddress);
  set(form, touched, "7.2", d.city);
  set(form, touched, "7.3", d.county);
  set(form, touched, "7.4", d.zip);
  opt("Group7.8", d.federallyBackedMortgage ? 0 : 1);
  opt("Group8.1_F15", d.writtenLease ? 0 : 1);

  set(form, touched, "8.1", d.noticeServedDate);
  opt("Group8.2", NOTICE_OPTION[d.noticeType] - 1);
  opt("Group8.3", d.noticeServedBy === "personal" ? 0 : 1);
  set(form, touched, "8.4_F17", d.failedAttempt1);
  set(form, touched, "8.5_F18", d.failedAttempt2);

  if (d.pastDueRent) {
    tick(form, touched, "10A.1", true);
    set(form, touched, "10A.2", d.pastDueRent);
    set(form, touched, "10A.3", d.lateFees);   // the late-fee line, on its own
    set(form, touched, "10A.4", d.missedDates);
    set(form, touched, "10A.5", d.dailyRent);
  }

  set(form, touched, "12.4", d.totalRequested);
  opt("Group13.1", d.militaryService ? 0 : 1);
  set(form, touched, "11.0", d.explanation);

  // Mediation: the tenant did not say whether they qualified, in answer to the
  // written inquiry carried on the notice and companion letter.
  opt("Group15.1", 1);
  tick(form, touched, "15.4", true);

  set(form, touched, "Sig1_Date", d.signDay);
  set(form, touched, "Sig1_Month", d.signMonth);
  set(form, touched, "Sig1_Year", d.signYear);
  set(form, touched, "Sig1_City", d.signCity);
  set(form, touched, "Sig1_State", d.signState);
  set(form, touched, "Sig1_Name", d.signPrintName);
  // Sig1_Signature stays blank — that one is signed by hand, under oath.

  refresh(form, touched);
  // refresh() has already repainted what we filled; save()'s own blanket pass
  // would walk the untouched rich-text fields and throw.
  return await doc.save({ updateFieldAppearances: false });
}
