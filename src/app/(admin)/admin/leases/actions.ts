"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendNotification } from "@/lib/email";
import { prorateFirstMonth } from "@/lib/prorate";
import { getLeaseSigners, ensurePrimarySigner } from "@/lib/lease-signers";
import type { EmailActionState } from "@/lib/action-state";

export type LeaseFormState = { ok: boolean; error?: string };

// The typed client doesn't yet know the new lease columns / lease_events table
// (database.ts is regenerated centrally). Use a loose handle for writes.
function loose(supabase: Awaited<ReturnType<typeof createClient>>): SupabaseClient {
  return supabase as unknown as SupabaseClient;
}

async function requireStaff(supabase: Awaited<ReturnType<typeof createClient>>) {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  if (!profile || !["owner", "admin"].includes(profile.role)) return null;
  return user;
}

export type LeaseTermsState = { ok: boolean; error?: string };

/** Save edited / regenerated terms onto a DRAFT lease. */
export async function updateLeaseTerms(
  _prev: LeaseTermsState,
  form: FormData
): Promise<LeaseTermsState> {
  const supabase = await createClient();
  if (!(await requireStaff(supabase))) return { ok: false, error: "Staff only." };

  const id = (form.get("id") as string)?.trim();
  const terms = (form.get("terms") as string) ?? "";
  if (!id) return { ok: false, error: "Missing lease." };

  const { error } = await loose(supabase)
    .from("leases")
    .update({ terms: terms.trim() || null })
    .eq("id", id)
    .eq("status", "draft");
  if (error) return { ok: false, error: "Could not save the terms." };

  revalidatePath(`/admin/leases/${id}`);
  return { ok: true };
}

/** Create a draft lease, optionally from an approved application. */
export async function createLease(
  _prev: LeaseFormState,
  form: FormData
): Promise<LeaseFormState> {
  const unit_id = (form.get("unit_id") as string)?.trim();
  const resident_id = (form.get("resident_id") as string)?.trim();
  const start_date = (form.get("start_date") as string)?.trim();
  const end_date = (form.get("end_date") as string)?.trim();
  const application_id = (form.get("application_id") as string)?.trim();
  const terms = (form.get("terms") as string)?.trim();
  const rentDollars = parseFloat((form.get("rent") as string) ?? "");
  const depositDollars = parseFloat((form.get("deposit") as string) ?? "");

  if (!unit_id) return { ok: false, error: "Please choose a unit." };
  if (!resident_id) return { ok: false, error: "Please choose a resident." };
  if (!start_date) return { ok: false, error: "Please set a start date." };
  if (Number.isNaN(rentDollars) || rentDollars < 0)
    return { ok: false, error: "Enter a valid monthly rent." };

  const supabase = await createClient();
  const user = await requireStaff(supabase);
  if (!user) return { ok: false, error: "Only staff may create leases." };

  const db = loose(supabase);
  const { data: lease, error } = await db
    .from("leases")
    .insert({
      unit_id,
      resident_id,
      start_date,
      end_date: end_date || null,
      rent_cents: Math.round(rentDollars * 100),
      deposit_cents: Number.isNaN(depositDollars) ? 0 : Math.round(depositDollars * 100),
      status: "draft",
      terms: terms || null,
      application_id: application_id || null,
    })
    .select("id")
    .single();

  if (error || !lease) return { ok: false, error: "Could not create the lease. Please try again." };

  await db.from("lease_events").insert({
    lease_id: lease.id,
    actor_id: user.id,
    type: "created",
    note: "Lease drafted",
  });

  revalidatePath("/admin/leases");
  revalidatePath("/admin");
  redirect(`/admin/leases/${lease.id}`);
}

type LeaseForSend = {
  status: string;
  resident_id: string;
  profiles: { full_name: string | null; email: string | null } | null;
  units: { label: string; properties: { name: string | null } | null } | null;
};

/**
 * Move a draft lease to pending_signature AND email the resident to sign.
 * Re-runnable as a "resend". If the resident has never logged in, it sets a
 * temporary password and includes their email + password sign-in details so
 * they can get in reliably (standard login sets the SSR cookie session).
 */
export async function sendForSignature(
  _prev: EmailActionState,
  form: FormData
): Promise<EmailActionState> {
  const id = (form.get("id") as string)?.trim();
  if (!id) return { ok: false, error: "Missing lease." };

  const supabase = await createClient();
  const user = await requireStaff(supabase);
  if (!user) return { ok: false, error: "Staff only." };

  const db = loose(supabase);

  const { data: lease } = await db
    .from("leases")
    .select("status, resident_id, profiles(full_name, email), units(label, properties(name))")
    .eq("id", id)
    .maybeSingle<LeaseForSend>();

  const resend = lease?.status === "pending_signature";
  if (!resend) {
    await db.from("leases").update({ status: "pending_signature" }).eq("id", id);
  }
  await db.from("lease_events").insert({
    lease_id: id,
    actor_id: user.id,
    type: "sent",
    note: resend ? "Resent signature request" : "Sent for signature",
  });

  // Everyone named on the lease gets their own request. A two-tenant household
  // where only the primary is asked is how you end up with half a lease.
  if (lease?.resident_id) await ensurePrimarySigner(db, id, lease.resident_id);
  const signers = await getLeaseSigners(db, id);
  const home = lease?.units?.properties?.name
    ? `${lease.units.properties.name} — ${lease.units.label}`
    : "your home";

  const sentTo: string[] = [];
  const noEmail: string[] = [];

  for (const signer of signers) {
    if (signer.signed_at) continue; // already done, don't nag them
    const email = signer.profiles?.email?.trim();
    if (!email) {
      noEmail.push(signer.profiles?.full_name ?? "a tenant");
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
      meta: { kind: "lease_sign_request", refType: "lease", refId: id },
    });
    sentTo.push(email);
  }

  revalidatePath(`/admin/leases/${id}`);
  revalidatePath("/admin/leases");
  revalidatePath("/portal/lease");

  if (sentTo.length === 0) {
    return { ok: true, error: "Nobody on this lease has an email address, so nothing was sent." };
  }
  return {
    ok: true,
    sentTo: sentTo.join(", "),
    error:
      noEmail.length > 0
        ? `No email on file for ${noEmail.join(", ")} — they'll have to sign on paper.`
        : undefined,
  };
}

export type SignerState = { ok: boolean; error?: string; notice?: string };

/**
 * Add another person who must sign this lease.
 *
 * Creates their portal account if they haven't got one, because a co-signer
 * with no login cannot sign. The lease is not in force until everyone added
 * here has signed.
 */
export async function addLeaseSigner(
  _prev: SignerState,
  form: FormData
): Promise<SignerState> {
  const leaseId = (form.get("lease_id") as string)?.trim();
  const email = (form.get("email") as string)?.trim().toLowerCase();
  const name = (form.get("full_name") as string)?.trim() || null;
  if (!leaseId) return { ok: false, error: "Missing lease." };
  if (!email) return { ok: false, error: "Enter their email address." };

  const supabase = await createClient();
  const staff = await requireStaff(supabase);
  if (!staff) return { ok: false, error: "Staff only." };

  const admin = createAdminClient();
  const db = admin as unknown as SupabaseClient;

  let { data: account } = await db
    .from("profiles")
    .select("id, full_name, email")
    .ilike("email", email)
    .maybeSingle<{ id: string; full_name: string | null; email: string | null }>();

  if (!account) {
    const tempPassword = `38thAve-${crypto.randomUUID().slice(0, 8)}`;
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email,
      password: tempPassword,
      email_confirm: true,
      user_metadata: { full_name: name ?? email },
    });
    if (createErr || !created?.user) {
      return { ok: false, error: "Could not create their account. Check the email address." };
    }
    if (name) await db.from("profiles").update({ full_name: name }).eq("id", created.user.id);
    account = { id: created.user.id, full_name: name, email };
  } else if (name && !account.full_name) {
    await db.from("profiles").update({ full_name: name }).eq("id", account.id);
  }

  const { error } = await db
    .from("lease_signers")
    .upsert({ lease_id: leaseId, profile_id: account.id }, { onConflict: "lease_id,profile_id" });
  if (error) return { ok: false, error: "Could not add them to the lease." };

  // Put them on the home too, so the portal, messages and maintenance work.
  const { data: lease } = await db
    .from("leases")
    .select("unit_id")
    .eq("id", leaseId)
    .maybeSingle<{ unit_id: string }>();
  if (lease?.unit_id) {
    await db
      .from("unit_occupants")
      .upsert(
        { unit_id: lease.unit_id, profile_id: account.id, is_primary: false },
        { onConflict: "unit_id,profile_id" }
      );
  }

  await db.from("lease_events").insert({
    lease_id: leaseId,
    actor_id: staff.id,
    type: "note",
    note: `Added ${account.full_name ?? email} as a signer`,
  });

  revalidatePath(`/admin/leases/${leaseId}`);
  revalidatePath("/portal/lease");
  return {
    ok: true,
    notice: `${account.full_name ?? email} added. Send the lease for signature to email them a link.`,
  };
}

/** Remove a co-signer. The primary tenant can't be removed. */
export async function removeLeaseSigner(form: FormData): Promise<void> {
  const leaseId = (form.get("lease_id") as string)?.trim();
  const signerId = (form.get("signer_id") as string)?.trim();
  if (!leaseId || !signerId) return;

  const supabase = await createClient();
  const staff = await requireStaff(supabase);
  if (!staff) return;

  const db = loose(supabase);
  const { data: lease } = await db
    .from("leases")
    .select("resident_id")
    .eq("id", leaseId)
    .maybeSingle<{ resident_id: string }>();
  const { data: row } = await db
    .from("lease_signers")
    .select("profile_id, signed_at")
    .eq("id", signerId)
    .maybeSingle<{ profile_id: string; signed_at: string | null }>();

  // Never drop the primary tenant, and never quietly erase a signature.
  if (!row || row.profile_id === lease?.resident_id || row.signed_at) return;

  await db.from("lease_signers").delete().eq("id", signerId);
  revalidatePath(`/admin/leases/${leaseId}`);
}

/** End an active lease (normal expiry/move-out). */
export async function endLease(form: FormData) {
  const id = (form.get("id") as string)?.trim();
  if (!id) return;

  const supabase = await createClient();
  const user = await requireStaff(supabase);
  if (!user) return;

  const db = loose(supabase);
  await db
    .from("leases")
    .update({ status: "ended", end_date: new Date().toISOString().slice(0, 10) })
    .eq("id", id);
  await db.from("lease_events").insert({
    lease_id: id,
    actor_id: user.id,
    type: "ended",
    note: "Lease ended",
  });

  revalidatePath(`/admin/leases/${id}`);
  revalidatePath("/admin/leases");
  revalidatePath("/portal/lease");
}

/**
 * Record the move-in and set up the operational tenancy: link the unit to the
 * resident's account (so their portal/statements/maintenance connect), copy the
 * lease dates + rent into unit_occupancy, and mark the unit occupied.
 */
export async function setupTenancy(form: FormData) {
  const id = (form.get("id") as string)?.trim();
  const moveIn = (form.get("move_in_date") as string)?.trim() || null;
  if (!id) return;

  const supabase = await createClient();
  const user = await requireStaff(supabase);
  if (!user) return;

  const { data: lease } = await supabase
    .from("leases")
    .select("unit_id, resident_id, rent_cents, start_date, end_date, signed_at")
    .eq("id", id)
    .maybeSingle();
  if (!lease) return;

  await supabase.from("unit_occupancy").upsert(
    {
      unit_id: lease.unit_id,
      occupant_profile_id: lease.resident_id,
      rent_cents: lease.rent_cents,
      lease_start_date: lease.start_date,
      lease_signed_date: lease.signed_at ? lease.signed_at.slice(0, 10) : null,
      lease_end_date: lease.end_date,
      move_in_date: moveIn,
    },
    { onConflict: "unit_id" }
  );
  await supabase.from("units").update({ status: "occupied" }).eq("id", lease.unit_id);

  await loose(supabase).from("lease_events").insert({
    lease_id: id,
    actor_id: user.id,
    type: "note",
    note: `Move-in ${moveIn ?? "recorded"} — tenancy set up`,
  });

  revalidatePath(`/admin/leases/${id}`);
  revalidatePath("/admin/properties");
  revalidatePath("/admin/properties/[slug]", "page");
  revalidatePath("/admin");
}

/**
 * Create a prorated first-month rent charge: charges only the days from the
 * move-in date through the end of that month, based on the monthly rent.
 */
export async function createProratedCharge(form: FormData) {
  const id = (form.get("id") as string)?.trim();
  const moveIn = (form.get("move_in_date") as string)?.trim();
  if (!id || !moveIn) return;

  const supabase = await createClient();
  const user = await requireStaff(supabase);
  if (!user) return;

  const { data: lease } = await supabase
    .from("leases")
    .select("resident_id, rent_cents, unit_id")
    .eq("id", id)
    .maybeSingle<{ resident_id: string; rent_cents: number; unit_id: string | null }>();
  if (!lease) return;

  // Shared with the resident's welcome page, so the figure they were quoted
  // when they picked their move-in day is the figure they get billed.
  const p = prorateFirstMonth(moveIn, lease.rent_cents);
  if (!p) return;
  const { amountCents: amount, period } = p;

  // Loose handle: unit_id isn't in the generated charge/ledger types yet.
  const db = supabase as unknown as SupabaseClient;

  const { data: charge, error } = await db
    .from("charges")
    .insert({
      lease_id: id,
      resident_id: lease.resident_id,
      unit_id: lease.unit_id,
      amount_cents: amount,
      description: p.description,
      due_date: moveIn,
      status: "open",
      period,
    })
    .select("id")
    .maybeSingle<{ id: string }>();
  if (error || !charge) return;

  await db.from("ledger_entries").insert({
    resident_id: lease.resident_id,
    lease_id: id,
    unit_id: lease.unit_id,
    kind: "charge",
    amount_cents: amount,
    ref_id: charge.id,
    memo: `Prorated rent ${period}`,
  });

  revalidatePath("/admin/payments");
  revalidatePath(`/admin/leases/${id}`);
  revalidatePath("/admin");
}

/** Terminate a lease early. */
export async function terminateLease(form: FormData) {
  const id = (form.get("id") as string)?.trim();
  const note = (form.get("note") as string)?.trim();
  if (!id) return;

  const supabase = await createClient();
  const user = await requireStaff(supabase);
  if (!user) return;

  const db = loose(supabase);
  await db
    .from("leases")
    .update({ status: "terminated", end_date: new Date().toISOString().slice(0, 10) })
    .eq("id", id);
  await db.from("lease_events").insert({
    lease_id: id,
    actor_id: user.id,
    type: "terminated",
    note: note || "Lease terminated",
  });

  revalidatePath(`/admin/leases/${id}`);
  revalidatePath("/admin/leases");
  revalidatePath("/portal/lease");
}
