/**
 * The two emails a household gets about a written agreement: "please read and
 * sign", and "here's your signed copy". Plain words, one button, the same
 * pine card as every other resident email.
 */
import { esc } from "@/lib/email";
import { RENT_DROPBOX } from "@/lib/rent-dropbox";
import { longDate, vehicleSummary, type AgreementKind, type VehicleDetails } from "@/lib/agreements";

const PINE = "#2f5d50", INK = "#2c2622", FAINT = "#9b9286", LINE = "#e6dcc8";

function shell(eyebrow: string, inner: string): string {
  return `<div style="background:#f2ece0;margin:0;padding:24px 12px;font-family:system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif"><table role="presentation" width="100%" style="border-collapse:collapse"><tr><td align="center"><table role="presentation" width="560" style="width:560px;max-width:560px;background:#fff;border:1px solid ${LINE};border-radius:16px;overflow:hidden">
    <tr><td style="background:${PINE};padding:20px 26px"><div style="font-family:Georgia,serif;font-size:19px;font-weight:600;color:#f7f3ea">38th Ave Properties</div><div style="font-size:11px;color:#bcd2c8;letter-spacing:.08em;text-transform:uppercase;margin-top:3px">${eyebrow}</div></td></tr>
    <tr><td style="padding:24px 26px 8px">${inner}</td></tr>
    <tr><td style="padding:8px 26px 24px"><div style="border-top:1px solid #f0e9db;padding-top:12px"><p style="margin:0;font-size:12px;color:${FAINT};line-height:1.6">Questions? Reply to this email or call ${RENT_DROPBOX.phone}.</p></div></td></tr>
  </table></td></tr></table></div>`;
}

const p = (html: string) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:${INK}">${html}</p>`;
const button = (href: string, label: string) =>
  `<a href="${href}" style="display:inline-block;background:${PINE};color:#fff;text-decoration:none;font-size:15px;font-weight:600;padding:12px 24px;border-radius:8px;margin:4px 0 16px">${label}</a>`;

/** What the agreement is about, in one line, for the email body. */
function gist(kind: AgreementKind, title: string, deadline: string | null, vehicle: VehicleDetails): string {
  if (kind === "vehicle_plates" && deadline) {
    return `the plates (or an in-date temporary tag) will be on the ${esc(vehicleSummary(vehicle))} by the end of the day on <strong>${longDate(deadline, true)}</strong>`;
  }
  return esc(title);
}

export function signRequestEmail(opts: {
  kind: AgreementKind;
  title: string;
  home: string;
  deadline: string | null;
  vehicle: VehicleDetails;
  url: string;
}): { subject: string; html: string } {
  const isPlates = opts.kind === "vehicle_plates";
  const subject = isPlates
    ? `Please sign: plates agreement for ${opts.home}`
    : `Please sign: ${opts.title}`;
  const html = shell(
    "Please read and sign",
    `<div style="font-family:Georgia,serif;font-size:21px;color:${INK};margin-bottom:12px">Your written agreement</div>
     ${p(`Hi,`)}
     ${p(`As we agreed, here is the written version of our agreement for <strong>${esc(opts.home)}</strong>: ${gist(opts.kind, opts.title, opts.deadline, opts.vehicle)}.`)}
     ${p(`Please read it and sign it online. It takes about a minute on your phone.`)}
     ${button(opts.url, "Read and sign →")}
     ${p(`<span style="font-size:13px;color:${FAINT}">Everyone on the lease can sign from this same link.${isPlates ? " If the vehicle's registered owner doesn't live with you, they can sign there too." : ""} The link is just for your household, so please don't share it.</span>`)}`
  );
  return { subject, html };
}

export function signedCopyEmail(opts: {
  title: string;
  home: string;
  signedName: string;
  url: string;
}): { subject: string; html: string } {
  return {
    subject: `Signed: ${opts.title}`,
    html: shell(
      "Signed",
      `<div style="font-family:Georgia,serif;font-size:21px;color:${INK};margin-bottom:12px">Thank you, it's signed</div>
       ${p(`${esc(opts.signedName)} signed the written agreement for <strong>${esc(opts.home)}</strong>. You can see or print your copy any time here:`)}
       ${button(opts.url, "See the agreement →")}`
    ),
  };
}
