/**
 * The agreement as it appears on paper — one component for the admin page,
 * its printout, and the page residents open from their email, so all three
 * always show the same words and the same signatures.
 */
import {
  GIVEN_METHOD_LABEL,
  VEHICLE_LINES,
  longDate,
  outcomeLabel,
  type AgreementKind,
  type Outcome,
  type VehicleDetails,
} from "@/lib/agreements";

export type PaperAgreement = {
  kind: AgreementKind;
  title: string;
  intro: string | null;
  terms: string[];
  prepared_on: string;
  vehicle: VehicleDetails;
  landlord_signed_name: string | null;
  landlord_signed_at: string | null;
  given_on: string | null;
  given_method: string | null;
  outcome: Outcome | null;
  outcome_on: string | null;
  outcome_note: string | null;
  cancelled_at: string | null;
};

export type PaperSignature = {
  id: string;
  role: "resident" | "owner";
  signed_name: string;
  method: "device" | "paper" | "link";
  signed_on: string;
  signed_at: string | null;
  signature_png: string | null;
};

export const when = (at: string) =>
  new Date(at).toLocaleString("en-US", {
    timeZone: "America/Denver",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

export function AgreementPaper({
  a,
  sigs,
  home,
  unitLabel,
  letterhead,
  showOffice = true,
}: {
  a: PaperAgreement;
  sigs: PaperSignature[];
  /** "Villa Victoria Unit 8" */
  home: string;
  /** "Unit 8" */
  unitLabel: string;
  /** "Villa Victoria · 11250 W 38th Ave, Wheat Ridge, CO 80033" */
  letterhead: string;
  showOffice?: boolean;
}) {
  const residents = sigs.filter((s) => s.role === "resident");
  const owners = sigs.filter((s) => s.role === "owner");
  const closed = !!a.cancelled_at || !!a.outcome;
  const isPlates = a.kind === "vehicle_plates";
  const blankResidentRows = closed ? 0 : Math.max(0, 2 - residents.length);

  return (
    <article className="rounded-2xl border border-clay bg-white p-6 text-[15px] leading-relaxed text-ink sm:p-8 print:rounded-none print:border-0 print:p-0 print:text-[10.5pt] print:leading-snug">
      <header className="mb-4 flex flex-wrap items-end justify-between gap-x-4 border-b-2 border-pine pb-2 print:mb-2.5 print:pb-1.5">
        <div className="font-display text-lg font-semibold uppercase tracking-wider text-pine">38th Ave Properties</div>
        <div className="text-right text-sm text-ink-soft print:text-[9pt]">{letterhead}</div>
      </header>

      <h1 className="font-display text-2xl font-semibold text-pine print:text-[17pt]">{a.title}</h1>
      <p className="mt-1 text-sm text-ink-soft print:text-[9.5pt]">
        Between the residents of {home} who sign below and 38th Ave Properties · Prepared {longDate(a.prepared_on)}
      </p>

      {a.intro && <p className="mt-4 print:mt-2">{a.intro}</p>}

      {isPlates && (
        <>
          <h2 className="mt-4 font-display text-base font-semibold text-pine print:mt-2.5">The vehicle</h2>
          <div className="mt-1 grid grid-cols-1 gap-x-6 text-[0.95em] sm:grid-cols-2 print:grid-cols-2">
            {VEHICLE_LINES.map((l) => (
              <div key={l.key} className="flex items-end gap-2 py-1.5 print:py-1">
                <span className="w-28 shrink-0 text-sm font-medium text-ink-soft print:w-[6.5rem] print:text-[9.5pt]">{l.label}</span>
                <span className="min-w-0 flex-1 border-b border-ink-faint pb-0.5">
                  {a.vehicle?.[l.key] ? (
                    a.vehicle[l.key]
                  ) : l.hint ? (
                    <span className="text-[10px] text-ink-faint print:text-[7pt]">{l.hint}</span>
                  ) : (
                    "\u00a0"
                  )}
                </span>
              </div>
            ))}
          </div>
        </>
      )}

      <h2 className="mt-4 font-display text-base font-semibold text-pine print:mt-2.5">What we agree</h2>
      <ol className="mt-1 list-decimal space-y-1.5 pl-6 print:mt-0.5 print:space-y-0.5">
        {a.terms.map((t, i) => (
          <li key={i}>{t}</li>
        ))}
      </ol>

      <h2 className="mt-5 font-display text-base font-semibold text-pine print:mt-3">Signatures</h2>
      <table className="mt-1 w-full border-separate border-spacing-x-2 border-spacing-y-0 break-inside-avoid">
        <thead>
          <tr className="text-left text-[11px] uppercase tracking-wide text-ink-faint print:text-[8pt]">
            <th className="w-[24%] py-1 font-medium" />
            <th className="w-[34%] py-1 font-medium">Signature</th>
            <th className="w-[26%] py-1 font-medium">Print full name</th>
            <th className="w-[16%] py-1 font-medium">Date</th>
          </tr>
        </thead>
        <tbody>
          {residents.map((s) => (
            <SignedRow key={s.id} role={`Resident, ${unitLabel}`} sig={s} />
          ))}
          {Array.from({ length: blankResidentRows }).map((_, i) => (
            <BlankRow key={`r${i}`} role={`Resident, ${unitLabel}`} />
          ))}
          {owners.map((s) => (
            <SignedRow key={s.id} role="Owner, not a resident" sig={s} />
          ))}
          {isPlates && owners.length === 0 && !closed && <BlankRow role="Owner, if not a resident" />}
          {a.landlord_signed_at ? (
            <tr className="align-bottom">
              <td className="py-2 pr-2 text-sm font-medium print:py-1 print:text-[9.5pt]">38th Ave Properties</td>
              <td className="border-b border-ink py-2 pr-2">
                <span className="font-display text-xl italic text-[#1f2a44] print:text-[15pt]">{a.landlord_signed_name}</span>
                <span className="block text-[10px] text-pine print:text-[7pt]">Signed electronically {when(a.landlord_signed_at)}</span>
              </td>
              <td className="border-b border-ink py-2 pr-2">{a.landlord_signed_name}</td>
              <td className="border-b border-ink py-2">
                {new Date(a.landlord_signed_at).toLocaleDateString("en-US", { timeZone: "America/Denver" })}
              </td>
            </tr>
          ) : (
            <BlankRow role="38th Ave Properties" />
          )}
        </tbody>
      </table>

      {showOffice && (
        <div className="mt-5 break-inside-avoid rounded-lg border border-clay-deep bg-sand/40 px-4 py-3 text-sm text-ink-soft print:mt-3 print:py-2 print:text-[9pt]">
          <div className="mb-1 font-semibold uppercase tracking-wide text-ink print:text-[8.5pt]">
            Office use · Make two copies: one for the residents, one for the office
          </div>
          <p>
            Copy given to residents on{" "}
            {a.given_on ? <Filled>{longDate(a.given_on)}</Filled> : <Blank w="7rem" />} by{" "}
            {a.given_method ? (
              <Filled>{GIVEN_METHOD_LABEL[a.given_method]}</Filled>
            ) : (
              <>☐ hand &nbsp;☐ taped to door &nbsp;☐ other <Blank w="5rem" /></>
            )}
          </p>
          <p className="mt-1">
            Checked on {a.outcome_on ? <Filled>{longDate(a.outcome_on)}</Filled> : <Blank w="7rem" />}:{" "}
            {a.outcome ? (
              <Filled>
                {outcomeLabel(a.kind, a.outcome)}
                {a.outcome_note ? ` — ${a.outcome_note}` : ""}
              </Filled>
            ) : isPlates ? (
              <>
                ☐ Plates on: plate <Blank w="5rem" /> state <Blank w="2rem" /> expires <Blank w="4rem" /> &nbsp;☐ Removed &nbsp;☐ Not done
              </>
            ) : (
              <>☐ Done &nbsp;☐ Not done</>
            )}
          </p>
          {!a.outcome && (
            <p className="mt-1">
              If not done, next step <Blank w="16rem" />
            </p>
          )}
        </div>
      )}
    </article>
  );
}

const METHOD_NOTE: Record<PaperSignature["method"], string> = {
  device: "Signed in person on a device",
  link: "Signed online from emailed link",
  paper: "",
};

function SignedRow({ role, sig }: { role: string; sig: PaperSignature }) {
  return (
    <tr className="align-bottom">
      <td className="py-2 pr-2 text-sm font-medium print:py-1 print:text-[9.5pt]">{role}</td>
      <td className="border-b border-ink py-1 pr-2">
        {sig.signature_png ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={sig.signature_png} alt={`Signature of ${sig.signed_name}`} className="h-12 max-w-full object-contain print:h-10" />
        ) : (
          <span className="text-sm italic text-ink-soft">signed on paper</span>
        )}
        {sig.method !== "paper" && sig.signed_at && (
          <span className="block text-[10px] text-pine print:text-[7pt]">
            {METHOD_NOTE[sig.method]} {when(sig.signed_at)}
          </span>
        )}
      </td>
      <td className="border-b border-ink py-2 pr-2">{sig.signed_name}</td>
      <td className="border-b border-ink py-2">
        {new Date(`${sig.signed_on}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC" })}
      </td>
    </tr>
  );
}

function BlankRow({ role }: { role: string }) {
  return (
    <tr className="align-bottom">
      <td className="py-2 pr-2 text-sm font-medium print:py-1 print:text-[9.5pt]">{role}</td>
      <td className="h-11 border-b border-ink print:h-8" />
      <td className="border-b border-ink" />
      <td className="border-b border-ink" />
    </tr>
  );
}

function Blank({ w }: { w: string }) {
  return <span className="inline-block border-b border-ink-faint align-baseline" style={{ width: w }}>&nbsp;</span>;
}

function Filled({ children }: { children: React.ReactNode }) {
  return <span className="font-medium text-ink">{children}</span>;
}
