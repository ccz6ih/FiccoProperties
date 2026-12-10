/**
 * Email everyone who still has to sign a lease.
 *
 * This lives outside the server action on purpose. The action needs a request
 * (it checks who you're signed in as), but the sending itself doesn't, and a
 * lease sometimes has to be chased from a script or a scheduled job. Keeping
 * one copy means the email a tenant gets is the same however it was triggered —
 * two copies drift, and the one nobody looks at is the one that goes wrong.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendNotification } from "@/lib/email";
import { getLeaseSigners } from "@/lib/lease-signers";

type LeaseForSend = {
  units: { label: string; properties: { name: string | null } | null } | null;
};

export type SignRequestResult = {
  /** Addresses a sign link actually went to. */
  sentTo: string[];
  /** People on the lease with no email, who can only sign on paper. */
  noEmail: string[];
  /** People who had already signed and were deliberately not nagged. */
  alreadySigned: string[];
};

/**
 * Send each outstanding signer their own link. Safe to run again: anyone who
 * has already signed is skipped rather than chased a second time.
 */
export async function emailSignatureRequests(
  db: SupabaseClient,
  leaseId: string
): Promise<SignRequestResult> {
  const { data: lease } = await db
    .from("leases")
    .select("units(label, properties(name))")
    .eq("id", leaseId)
    .maybeSingle<LeaseForSend>();

  const signers = await getLeaseSigners(db, leaseId);
  const home = lease?.units?.properties?.name
    ? `${lease.units.properties.name} — ${lease.units.label}`
    : "your home";

  const sentTo: string[] = [];
  const noEmail: string[] = [];
  const alreadySigned: string[] = [];

  for (const signer of signers) {
    const who = signer.profiles?.full_name ?? signer.profiles?.email ?? "a tenant";
    if (signer.signed_at) {
      alreadySigned.push(who);
      continue;
    }
    const email = signer.profiles?.email?.trim();
    if (!email) {
      noEmail.push(who);
      continue;
    }
    const greeting = signer.profiles?.full_name?.split(" ")[0] ?? "there";

    // If they've never signed in, set a temp password so they can get in.
    let howTo = `<p style="font-size:14px">Sign in to your resident portal at <a href="https://38thaveproperties.com/login" style="color:#2f5d50;font-weight:600">38thaveproperties.com/login</a> (use “Forgot password?” if you need to), then open the <strong>Lease</strong> page to review and e-sign.</p>`;
    try {
      const admin = createAdminClient();
      const { data: u } = await admin.auth.admin.getUserById(signer.profile_id);
      if (u?.user && !u.user.last_sign_in_at) {
        const tempPassword = `38thAve-${crypto.randomUUID().slice(0, 8)}`;
        await admin.auth.admin.updateUserById(signer.profile_id, {
          password: tempPassword,
          email_confirm: true,
        });
        howTo = `<div style="background:#faf7f1;border:1px solid #e6dcc8;border-radius:12px;padding:16px;margin:14px 0"><p style="margin:0 0 8px;font-weight:600">How to review &amp; sign:</p><ol style="margin:0;padding-left:20px"><li style="margin-bottom:6px">Go to <a href="https://38thaveproperties.com/login" style="color:#2f5d50;font-weight:600">38thaveproperties.com/login</a></li><li style="margin-bottom:6px">Email: <strong>${email}</strong></li><li style="margin-bottom:6px">Temporary password: <strong>${tempPassword}</strong></li><li>Open the <strong>Lease</strong> page and e-sign</li></ol></div>`;
      }
    } catch {
      // keep the generic sign-in instructions
    }

    const others = signers.filter((s) => s.profile_id !== signer.profile_id);
    const bothNote =
      others.length > 0
        ? `<p style="font-size:14px">This lease names ${others
            .map((o) => `<strong>${o.profiles?.full_name ?? "another tenant"}</strong>`)
            .join(" and ")} as well. Each of you signs separately from your own login, and the lease takes effect once everyone has signed.</p>`
        : "";

    await sendNotification({
      to: email,
      subject: `Action needed: sign your lease for ${home}`,
      html: `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:560px;color:#2c2622;font-size:15px;line-height:1.7"><div style="font-family:Georgia,serif;font-size:22px;font-weight:600;color:#2f5d50;margin-bottom:12px">Your lease is ready to sign, ${greeting}</div><p>Your lease for <strong>${home}</strong> is ready for your review and electronic signature.</p>${bothNote}${howTo}<p style="margin-top:18px;color:#6f655a;font-size:14px">— The 38th Ave Properties team</p></div>`,
      meta: { kind: "lease_sign_request", refType: "lease", refId: leaseId },
    });
    sentTo.push(email);
  }

  return { sentTo, noEmail, alreadySigned };
}
