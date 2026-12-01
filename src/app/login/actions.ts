"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { sendPasswordReset } from "@/lib/password-reset";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Handle a "forgot password" request from the sign-in page.
 *
 * Deliberately returns nothing: the page shows the same message whether or not
 * the address has an account, so this can't be used to enumerate residents.
 * Everything that could fail is swallowed inside sendPasswordReset for the same
 * reason — and because a reset that quietly didn't send is still better than an
 * error message a resident can do nothing about.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  await sendPasswordReset(email);
}

export type SignUpResult = { ok: boolean; message?: string };

/**
 * Create a resident's portal account without involving Supabase's own mailer.
 *
 * `supabase.auth.signUp` sends Supabase's "Confirm your email address" message
 * through a mail configuration separate from the rest of the app. When that
 * link is broken — as it was on 1 Dec, which is how Therese Hamburg ended up
 * locked out — the resident gets an email they cannot act on and no way to say
 * so. Password resets were moved off that path for exactly this reason; this
 * is the same move for sign-up.
 *
 * The address must already be one we know: a tenant we have on a home, or an
 * existing profile. A resident portal is not something to let strangers open
 * accounts on, and every genuine resident is already on a home. Creating the
 * account with the address pre-confirmed is what removes the dependency — we
 * know the address because it came off their tenancy, not because they clicked
 * a link we sent.
 *
 * Failure always returns the same words, so this can't be used to find out
 * which addresses belong to residents.
 */
const STUCK =
  "We couldn't set that up automatically. If you already have an account, use " +
  "“Forgot password”. Otherwise call the office on (720) 527-2596 and we'll get you in.";

export async function signUpResident(
  email: string,
  password: string,
  fullName: string | null
): Promise<SignUpResult> {
  const address = email.trim().toLowerCase();
  if (!address || password.length < 6) return { ok: false, message: STUCK };

  try {
    const admin = createAdminClient();
    const db = admin as unknown as SupabaseClient;

    // Already has a login? Send them to the reset flow rather than making a
    // second account against the same address.
    const { data: existing } = await db
      .from("profiles")
      .select("id")
      .ilike("email", address)
      .maybeSingle<{ id: string }>();
    if (existing) return { ok: false, message: STUCK };

    // Do we know this address from a tenancy?
    const { data: occ } = await db
      .from("unit_occupancy")
      .select("unit_id, tenant_name")
      .ilike("tenant_email", address)
      .maybeSingle<{ unit_id: string; tenant_name: string | null }>();
    if (!occ) return { ok: false, message: STUCK };

    const name = fullName?.trim() || occ.tenant_name || null;
    const { data: created, error } = await admin.auth.admin.createUser({
      email: address,
      password,
      email_confirm: true, // we know the address from their tenancy
      user_metadata: { full_name: name ?? address },
    });
    if (error || !created?.user) return { ok: false, message: STUCK };

    if (name) await db.from("profiles").update({ full_name: name }).eq("id", created.user.id);

    // Put them on their home so the portal has something to show them.
    await db
      .from("unit_occupants")
      .upsert(
        { unit_id: occ.unit_id, profile_id: created.user.id, is_primary: false },
        { onConflict: "unit_id,profile_id" }
      );

    return { ok: true };
  } catch {
    return { ok: false, message: STUCK };
  }
}
