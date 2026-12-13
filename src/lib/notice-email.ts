/**
 * Notice-to-vacate email to the owners.
 *
 * Sent the day a resident says they are leaving, not the day they go. The month
 * in between is the only stretch where anything can be done cheaply — the
 * make-ready planned, the listing up, the last month's rent decided — and it
 * was the one event the owners never heard about: recording a notice emailed
 * the office inbox only, so Lou and Tony first learned of a departure from the
 * move-out email, thirty days too late to act on it.
 *
 * It carries the two details that turn out to matter later and go missing
 * otherwise: the resident's own words, verbatim rather than paraphrased, and
 * the forwarding address the deposit has to be mailed to. Both are known the
 * day notice is given. Neither survives to February on memory alone.
 *
 * Big type and short lines, like the rest of the owner mail — Lou and Tony read
 * these on paper.
 */
import { sendNotification, esc } from "@/lib/email";
import { getOwnerOnlyRecipients, sendToEachOwner } from "@/lib/owners";
import { formatCents, formatDate } from "@/lib/format";
import { addDaysIso, daysBetweenIso, tenureBetween } from "@/lib/dates";

const PINE = "#2f5d50";
const INK = "#2c2622";
const FAINT = "#9b9286";
const TERRA = "#b4562f";
const LINE = "#e6dcc8";
const APP = "https://38thaveproperties.com";

/**
 * Colorado's floor for a tenant ending a month-to-month tenancy is 21 days
 * (C.R.S. 13-40-107(1)(c)). Shorter than that is worth a second look while
 * there is still time to talk about the date.
 */
export const MIN_NOTICE_DAYS = 21;

export type NoticeSummary = {
  unitId: string;
  home: string;
  tenantName: string;
  moveInDate: string | null;
  /** The day they told us. */
  givenOn: string;
  /** The day they say they will be out. */
  leavingOn: string;
  rentCents: number | null;
  depositCents: number | null;
  /** Their reason, in their own words. Shown verbatim. */
  reason: string | null;
  forwardingAddress: string | null;
  /** Who recorded it — the resident themselves, or the office. */
  source: "resident" | "office";
};

const row = (label: string, value: string, tone: "normal" | "warn" = "normal") =>
  `<tr><td style="padding:9px 0;border-bottom:1px solid ${LINE};color:${FAINT};font-size:14px;width:44%">${esc(
    label
  )}</td><td style="padding:9px 0;border-bottom:1px solid ${LINE};font-size:16px;font-weight:600;color:${
    tone === "warn" ? TERRA : INK
  }">${value}</td></tr>`;

/** Plain text into HTML that keeps its line breaks. */
const lines = (value: string) => esc(value).replace(/\r?\n/g, "<br>");

export function noticeEmail(s: NoticeSummary): { subject: string; html: string } {
  const days = daysBetweenIso(s.givenOn, s.leavingOn);
  const short = days < MIN_NOTICE_DAYS;
  const stay = s.moveInDate ? tenureBetween(s.moveInDate, s.leavingOn) : "";

  // The deposit clock starts when possession comes back, not today — but it is
  // already knowable, and knowing it a month early is the whole point.
  const depositDueBy = addDaysIso(s.leavingOn, 30);

  const subject = `Notice to vacate — ${s.home} · out ${formatDate(s.leavingOn)}`;

  const html = `<div style="background:#f2ece0;margin:0;padding:24px 12px;font-family:system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
  <table role="presentation" width="100%" style="border-collapse:collapse"><tr><td align="center">
  <table role="presentation" width="620" style="width:620px;max-width:620px;background:#fff;border:1px solid ${LINE};border-radius:16px;overflow:hidden">
    <tr><td style="background:${PINE};padding:22px 28px">
      <div style="font-family:Georgia,serif;font-size:21px;font-weight:600;color:#f7f3ea">38th Ave Properties</div>
      <div style="font-size:12px;color:#bcd2c8;letter-spacing:.08em;text-transform:uppercase;margin-top:3px">Notice to vacate</div>
    </td></tr>

    <tr><td style="padding:26px 28px 6px">
      <div style="font-family:Georgia,serif;font-size:24px;color:${INK};line-height:1.35;margin-bottom:6px">
        ${esc(s.tenantName)} is leaving ${esc(s.home)}
      </div>
      <p style="margin:0 0 20px;font-size:16px;line-height:1.6;color:${INK}">
        Out on ${esc(formatDate(s.leavingOn))} — ${days} day${days === 1 ? "" : "s"}' notice${
          stay ? `, after ${esc(stay)} here` : ""
        }.
        ${
          s.source === "resident"
            ? "They gave this notice themselves in the resident portal."
            : "Recorded by the office."
        }
      </p>

      ${
        short
          ? `<div style="background:#fdf2ee;border:2px solid rgba(180,86,47,.45);border-radius:12px;padding:16px 18px;margin-bottom:22px">
        <div style="font-size:12px;color:${TERRA};text-transform:uppercase;letter-spacing:.06em;margin-bottom:6px">Worth a look</div>
        <div style="font-size:15px;line-height:1.6;color:${INK}">
          That is <strong>${days} day${days === 1 ? "" : "s"}</strong>, less than the ${MIN_NOTICE_DAYS} days
          Colorado asks for on a month-to-month tenancy. Worth a conversation about the date before it is
          accepted — and the lease may ask for more.
        </div>
      </div>`
          : ""
      }

      <!-- Their words. The thing nobody can reconstruct in February. -->
      ${
        s.reason
          ? `<div style="background:#faf7f1;border-left:3px solid ${PINE};border-radius:0 10px 10px 0;padding:14px 18px;margin-bottom:22px">
        <div style="font-size:12px;color:${FAINT};text-transform:uppercase;letter-spacing:.06em;margin-bottom:6px">In their own words</div>
        <div style="font-size:16px;line-height:1.6;color:${INK};font-style:italic">${lines(s.reason)}</div>
      </div>`
          : ""
      }

      <!-- Where the deposit goes. Known today; needed in two months. -->
      <div style="background:${s.forwardingAddress ? "#faf7f1" : "#fdf2ee"};border:2px solid ${
        s.forwardingAddress ? LINE : "rgba(180,86,47,.45)"
      };border-radius:12px;padding:16px 18px;margin-bottom:22px">
        <div style="font-size:12px;color:${FAINT};text-transform:uppercase;letter-spacing:.06em;margin-bottom:6px">Deposit — due back by ${esc(
          formatDate(depositDueBy)
        )}</div>
        <div style="font-size:19px;font-weight:700;color:${INK};margin-bottom:8px">
          ${s.depositCents ? formatCents(s.depositCents) : "No deposit on file"} held
        </div>
        <div style="font-size:15px;line-height:1.6;color:${INK}">
          ${
            s.forwardingAddress
              ? `Mail it to:<br><strong style="font-size:16px">${lines(s.forwardingAddress)}</strong>`
              : `<strong style="color:${TERRA}">No forwarding address yet.</strong> Ask for one before they go — once they have moved it is much harder to get, and the 30 days runs either way.`
          }
        </div>
      </div>

      <table role="presentation" width="100%" style="border-collapse:collapse;margin-bottom:22px">
        ${row("Home", esc(s.home))}
        ${row("Resident", esc(s.tenantName))}
        ${s.moveInDate ? row("Moved in", esc(formatDate(s.moveInDate))) : ""}
        ${row("Told us", esc(formatDate(s.givenOn)))}
        ${row("Leaving", esc(formatDate(s.leavingOn)))}
        ${row("Notice given", `${days} day${days === 1 ? "" : "s"}`, short ? "warn" : "normal")}
        ${s.rentCents ? row("Rent", `${formatCents(s.rentCents)}/mo`) : ""}
      </table>

      <div style="background:#faf7f1;border:1px solid ${LINE};border-radius:10px;padding:14px 18px">
        <a href="${APP}/admin/units/${s.unitId}" style="color:${PINE};font-weight:700;text-decoration:none;font-size:16px">Open the home →</a>
        <div style="font-size:14px;color:${FAINT};margin-top:4px">
          There is a month to plan the make-ready and get the listing up before it stands empty.
          ${s.rentCents ? `Worth checking the rent against the market while the home is turning.` : ""}
        </div>
      </div>
    </td></tr>

    <tr><td style="padding:8px 28px 26px">
      <p style="margin:0;font-size:13px;color:${FAINT};line-height:1.6;border-top:1px solid #f0e9db;padding-top:12px">
        Sent to the owners of 38th Ave Properties whenever a resident gives notice. Reply to reach the office.
      </p>
    </td></tr>
  </table></td></tr></table></div>`;

  return { subject, html };
}

/**
 * Email the owners that someone has given notice. Best-effort — the notice is
 * already recorded by the time this runs, and a mail failure must not undo it.
 *
 * Owners only, like the move-out email: this is a money-and-timing notice for
 * the people who decide the rent and sign the deposit check.
 */
export async function notifyOwnersOfNotice(s: NoticeSummary): Promise<void> {
  const { subject, html } = noticeEmail(s);
  const meta = { kind: "notice_to_vacate", refType: "unit", refId: s.unitId } as const;
  const recipients = await getOwnerOnlyRecipients();
  if (recipients.length === 0) {
    await sendNotification({ subject, html, meta });
    return;
  }
  await sendToEachOwner(recipients, { subject, html, meta });
}
