"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { todayDenver } from "@/lib/dates";
import { sendNotification, notificationHtml, ownerReplyTo, esc } from "@/lib/email";
import { signedCopyEmail } from "@/lib/agreement-email";
import { RESIDENT_ATTESTATION, SIGN_TOKEN_RE, SITE_URL, signUrl } from "@/lib/agreements";
import type { AgreementState } from "@/app/(admin)/admin/agreements/actions";

/** A household, plus an owner who doesn't live there, with room for a retry. */
const MAX_LINK_SIGNATURES = 5;

function str(v: FormDataEntryValue | null): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s || null;
}

/**
 * A resident signs from the emailed link. No login: the link is the key, so it
 * only ever works on an open agreement, only adds a signature, and can't read
 * or change anything else.
 */
export async function signAgreementByLink(
  _prev: AgreementState,
  form: FormData
): Promise<AgreementState> {
  const token = str(form.get("token"));
  const name = str(form.get("signed_name"));
  const png = str(form.get("signature"));
  const role = str(form.get("role")) === "owner" ? "owner" : "resident";
  if (!token || !SIGN_TOKEN_RE.test(token)) return { ok: false, error: "This link isn't valid." };
  if (!name || name.split(/\s+/).length < 2) return { ok: false, error: "Print your first and last name." };
  if (!png || !png.startsWith("data:image/png;base64,") || png.length < 1500)
    return { ok: false, error: "Sign in the box with your finger." };
  if (png.length > 400_000) return { ok: false, error: "That signature is too large. Clear it and sign again." };
  if (str(form.get("attest")) !== "on") return { ok: false, error: "Tick the box to agree." };

  const db = createAdminClient() as unknown as SupabaseClient;
  const { data: a } = await db
    .from("agreements")
    .select("id, unit_id, title, emailed_to, outcome, cancelled_at, units:unit_id(label, properties(name))")
    .eq("sign_token", token)
    .maybeSingle<{
      id: string;
      unit_id: string;
      title: string;
      emailed_to: string | null;
      outcome: string | null;
      cancelled_at: string | null;
      units: { label: string; properties: { name: string | null } | null } | null;
    }>();
  if (!a) return { ok: false, error: "This link isn't valid." };
  if (a.cancelled_at || a.outcome) return { ok: false, error: "This agreement is closed and can't be signed now." };

  const { data: existing } = await db
    .from("agreement_signatures")
    .select("signed_name, method")
    .eq("agreement_id", a.id)
    .returns<{ signed_name: string; method: string }[]>();
  const signedName = name.replace(/\s+/g, " ").slice(0, 120);
  if ((existing ?? []).some((e) => e.signed_name.toLowerCase() === signedName.toLowerCase()))
    return { ok: false, error: `${signedName} has already signed. Thank you!` };
  if ((existing ?? []).filter((e) => e.method === "link").length >= MAX_LINK_SIGNATURES)
    return { ok: false, error: "This agreement already has all its signatures. Please call the office." };

  const h = await headers();
  const { error } = await db.from("agreement_signatures").insert({
    agreement_id: a.id,
    role,
    signed_name: signedName,
    method: "link",
    signed_on: todayDenver(),
    signed_at: new Date().toISOString(),
    signature_png: png,
    attestation: RESIDENT_ATTESTATION,
    ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null,
    ua: h.get("user-agent") || null,
  });
  if (error) return { ok: false, error: "Could not save your signature. Please try again." };

  const home = `${a.units?.properties?.name ?? ""} ${a.units?.label ?? ""}`.trim();

  // Tell the office, and give the household their confirmation.
  await sendNotification({
    subject: `Signed online: ${a.title} (${home})`,
    html: notificationHtml("Signed online from the emailed link", [
      ["Who", esc(signedName) + (role === "owner" ? " (vehicle owner)" : "")],
      ["Home", esc(home)],
      ["Agreement", `${SITE_URL}/admin/agreements/${a.id}`],
    ]),
    meta: { kind: "agreement_signed_staff", refType: "agreement", refId: a.id },
  });
  if (a.emailed_to) {
    const msg = signedCopyEmail({ title: a.title, home, signedName, url: signUrl(token) });
    await sendNotification({
      to: a.emailed_to,
      subject: msg.subject,
      html: msg.html,
      replyTo: ownerReplyTo(),
      meta: { kind: "agreement_signed_copy", refType: "agreement", refId: a.id },
    });
  }

  revalidatePath(`/sign/${token}`);
  revalidatePath(`/admin/agreements/${a.id}`);
  revalidatePath("/admin/agreements");
  return { ok: true };
}
