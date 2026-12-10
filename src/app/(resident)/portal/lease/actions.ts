"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendNotification, esc } from "@/lib/email";
import { formatCents } from "@/lib/format";
import {
  getLeaseSigners,
  allHaveSigned,
  outstandingSigners,
  signerNames,
  type LeaseSigner,
} from "@/lib/lease-signers";

export type SignState = { ok: boolean; error?: string; waitingOn?: number };

type LeaseDetail = {
  rent_cents: number;
  deposit_cents: number;
  start_date: string;
  end_date: string | null;
  terms: string | null;
  units: { label: string; properties: { name: string | null } | null } | null;
};

/**
 * Tell the other tenants (and the office) that one signature is in and the
 * lease is still waiting. Without this, the first person signs and nothing
 * happens visibly anywhere — the lease just sits in pending_signature.
 */
async function emailAwaitingOthers(
  leaseId: string,
  signers: LeaseSigner[],
  justSigned: string
) {
  const waiting = outstandingSigners(signers);
  const to = waiting
    .map((s) => s.profiles?.email)
    .filter((e): e is string => !!e)
    .join(",");

  if (to) {
    await sendNotification({
      to,
      subject: "One more signature needed on your lease",
      html: `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:620px;color:#2c2622"><div style="font-family:Georgia,serif;font-size:20px;color:#2f5d50">Your lease is waiting for you</div><p style="font-size:14px;line-height:1.6">${esc(
        justSigned
      )} has signed. The lease isn't in force until everyone named on it has signed, so yours is the last step.</p><p style="font-size:14px"><a href="https://38thaveproperties.com/portal/lease" style="color:#2f5d50;font-weight:600">Open and sign it →</a></p><p style="font-size:12px;color:#9b9286;margin-top:16px">38th Ave Properties · W 38th Ave, Wheat Ridge, CO</p></div>`,
      meta: { kind: "lease_awaiting", refType: "lease", refId: leaseId },
    });
  }

  const names = waiting
    .map((s) => s.profiles?.full_name || s.profiles?.email || "someone")
    .join(", ");
  await sendNotification({
    subject: `Lease part-signed — waiting on ${names}`,
    html: `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:620px;color:#2c2622"><p style="font-size:14px">${esc(
      justSigned
    )} has signed. Still waiting on <strong>${esc(names)}</strong>${
      to ? "" : " — and we have no email address for them, so nobody has been told"
    }.</p><p style="font-size:13px"><a href="https://38thaveproperties.com/admin/leases/${leaseId}" style="color:#2f5d50;font-weight:600">Open in admin →</a></p></div>`,
  });
}

/** Email signed-lease copies to every signer and the owners (you + Lou). */
async function emailLeaseCopies(
  supabase: Awaited<ReturnType<typeof createClient>>,
  leaseId: string,
  signers: LeaseSigner[],
  signatureName: string
) {
  const { data: ld } = await supabase
    .from("leases")
    .select(
      "rent_cents, deposit_cents, start_date, end_date, terms, units(label, properties(name))"
    )
    .eq("id", leaseId)
    .maybeSingle<LeaseDetail>();

  const home = ld?.units?.properties?.name
    ? `${ld.units.properties.name} — ${ld.units.label}`
    : "Your home";
  const signedOn = new Date().toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
  const row = (k: string, v: string) =>
    `<tr><td style="padding:3px 14px 3px 0;color:#6f655a;font-size:13px">${k}</td><td style="padding:3px 0;font-size:13px"><strong>${v}</strong></td></tr>`;
  const details = `<table style="border-collapse:collapse;margin:10px 0">${[
    row("Home", esc(home)),
    row("Monthly rent", ld ? esc(formatCents(ld.rent_cents)) : "—"),
    row("Deposit", ld ? esc(formatCents(ld.deposit_cents)) : "—"),
    row(
      "Term",
      `${esc(ld?.start_date ?? "—")}${ld?.end_date ? " – " + esc(ld.end_date) : ""}`
    ),
    row("Signed by", `${esc(signatureName)} on ${signedOn}`),
  ].join("")}</table>`;
  const termsBlock = ld?.terms
    ? `<pre style="white-space:pre-wrap;font-family:ui-monospace,monospace;font-size:12px;color:#2c2622;background:#faf7f1;border:1px solid #e6dcc8;border-radius:8px;padding:12px;margin-top:10px">${esc(ld.terms)}</pre>`
    : "";

  // Everyone who signed gets their own copy, not just whoever signed last.
  const residentEmail = signers
    .map((s) => s.profiles?.email)
    .filter((e): e is string => !!e)
    .join(",");

  if (residentEmail) {
    await sendNotification({
      to: residentEmail,
      subject: "Your signed lease — 38th Ave Properties",
      html: `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:620px;color:#2c2622"><div style="font-family:Georgia,serif;font-size:20px;color:#2f5d50">Your lease is signed ✓</div><p style="font-size:14px;line-height:1.6">Thank you, ${esc(
        signatureName
      )}. Here's your copy — you can also view it anytime in your resident portal.</p>${details}${termsBlock}<p style="font-size:12px;color:#9b9286;margin-top:16px">38th Ave Properties · W 38th Ave, Wheat Ridge, CO</p></div>`,
    });
  }

  // Read staff emails with the service-role client — the resident's own session
  // can't see other profiles under RLS (which is why no notice was sent before).
  const { data: owners } = await createAdminClient()
    .from("profiles")
    .select("email")
    .in("role", ["owner", "admin"]);
  const ownerEmails = [
    ...(owners ?? []).map((o) => o.email).filter((e): e is string => !!e),
    ...(process.env.NOTIFY_EMAIL ? [process.env.NOTIFY_EMAIL] : []),
  ];
  const staffTo = [...new Set(ownerEmails)].join(",");
  if (staffTo) {
    await sendNotification({
      to: staffTo,
      subject: `Lease signed — ${signatureName} (${home})`,
      html: `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:620px;color:#2c2622"><div style="font-family:Georgia,serif;font-size:20px;color:#2f5d50">Lease signed</div><p style="font-size:14px">A lease was just e-signed.</p>${details}<p style="font-size:13px"><a href="https://38thaveproperties.com/admin/leases/${leaseId}" style="color:#2f5d50;font-weight:600">Open in admin →</a></p>${termsBlock}</div>`,
    });
  }
}

/** Resident e-signs their own pending lease, flipping it to active. */
export async function signLease(
  _prev: SignState,
  form: FormData
): Promise<SignState> {
  const lease_id = (form.get("lease_id") as string)?.trim();
  const signature_name = (form.get("signature_name") as string)?.trim();
  const consent = form.get("consent");

  const ackLabels = form.getAll("ack_label").map((s) => String(s));
  const ackInits = form.getAll("ack_initials").map((s) => String(s).trim());

  if (!lease_id) return { ok: false, error: "Missing lease reference." };
  if (!signature_name) return { ok: false, error: "Please type your full legal name." };
  if (ackLabels.length === 0 || ackInits.length !== ackLabels.length || ackInits.some((x) => !x))
    return { ok: false, error: "Please initial each acknowledgement." };
  if (!consent) return { ok: false, error: "Please check the consent box to sign." };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Your session expired. Please sign in again." };

  const db = supabase as unknown as SupabaseClient;

  const { data: lease } = await db
    .from("leases")
    .select("id, status, resident_id")
    .eq("id", lease_id)
    .maybeSingle<{ id: string; status: string; resident_id: string }>();
  if (!lease) return { ok: false, error: "Lease not found." };
  if (lease.status !== "pending_signature")
    return { ok: false, error: "This lease is not awaiting your signature." };

  // This person's own line on the lease. A lease can name two or three people
  // and each signs for themselves, so the question is not "is this the tenant"
  // but "is this person one of the signatories".
  const { data: mine } = await db
    .from("lease_signers")
    .select("id, signed_at")
    .eq("lease_id", lease_id)
    .eq("profile_id", user.id)
    .maybeSingle<{ id: string; signed_at: string | null }>();

  if (!mine) return { ok: false, error: "This lease isn't awaiting your signature." };
  if (mine.signed_at) return { ok: false, error: "You've already signed this lease." };

  const hdrs = await headers();
  const ip =
    hdrs.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    hdrs.get("x-real-ip") ||
    null;

  const now = new Date().toISOString();

  const { error: signErr } = await db
    .from("lease_signers")
    .update({ signed_at: now, signature_name, signature_ip: ip })
    .eq("id", mine.id);
  if (signErr)
    return { ok: false, error: "Could not record your signature. Please try again." };

  // The acknowledgement initials go in their own rows. Checked rather than
  // ignored: these were silently rejected for months, taking the signature
  // event down with them, so a failure here needs to be visible.
  const { error: evErr } = await db.from("lease_events").insert([
    {
      lease_id,
      actor_id: user.id,
      type: "signed",
      note: `Signed electronically by ${signature_name}`,
    },
    ...ackLabels.map((label, i) => ({
      lease_id,
      actor_id: user.id,
      type: "initial",
      note: `Initialed (${ackInits[i]}): ${label}`,
    })),
  ]);
  if (evErr) console.error("lease_events insert failed", evErr);

  // Active only once everybody named on it has signed.
  const signers = await getLeaseSigners(db, lease_id);
  const complete = allHaveSigned(signers);

  if (complete) {
    const { error } = await db
      .from("leases")
      .update({
        status: "active",
        signature_name: signerNames(signers),
        signature_ip: ip,
        signed_at: now,
      })
      .eq("id", lease_id);
    if (error) return { ok: false, error: "Signed, but the lease could not be activated." };

    await emailLeaseCopies(supabase, lease_id, signers, signerNames(signers));
  } else {
    await emailAwaitingOthers(lease_id, signers, signature_name);
  }

  revalidatePath("/portal/lease");
  revalidatePath("/portal");
  revalidatePath(`/admin/leases/${lease_id}`);
  return { ok: true, waitingOn: outstandingSigners(signers).length };
}
