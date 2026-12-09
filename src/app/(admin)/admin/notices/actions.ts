"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireProfile, isStaff } from "@/lib/auth";
import { sendNotification, esc } from "@/lib/email";
import { getUnitRecipients } from "@/lib/unit-recipients";
import { cureDaysFor, isStatutoryService } from "@/lib/notice-rules";
import { todayDenver, addDaysIso, daysBetweenIso } from "@/lib/dates";
import { formatDate } from "@/lib/format";

const NOTICE_TYPES = [
  "late_rent",
  "pay_or_quit",
  "lease_violation",
  "entry",
  "general",
];
const SERVED_METHODS = ["posted", "mailed", "hand", "email", "portal"];
const NOTICE_STATUSES = ["draft", "served", "cured", "expired", "withdrawn"];

// database.ts is regenerated centrally and may not yet know the notices table.
// Use a loose handle for writes to avoid build breaks.
function loose(supabase: Awaited<ReturnType<typeof createClient>>): SupabaseClient {
  return supabase as unknown as SupabaseClient;
}

/** Create a draft notice. Staff only. Redirects to the new notice. */
export async function createNotice(form: FormData) {
  const { profile } = await requireProfile("/admin/notices/new");
  if (!isStaff(profile)) return;

  const resident_id = (form.get("resident_id") as string)?.trim();
  const type = (form.get("type") as string)?.trim();
  const title = (form.get("title") as string)?.trim();
  const body = (form.get("body") as string)?.trim();
  const amountRaw = (form.get("amount") as string)?.trim();
  const cure_by = (form.get("cure_by") as string)?.trim();

  if (!resident_id || !type || !NOTICE_TYPES.includes(type)) return;
  if (!title || !body) return;

  const supabase = await createClient();

  // Pull the resident's current unit from their occupancy, if any.
  const { data: occupancy } = await supabase
    .from("unit_occupancy")
    .select("unit_id")
    .eq("occupant_profile_id", resident_id)
    .maybeSingle<{ unit_id: string | null }>();

  const amountDollars = amountRaw ? parseFloat(amountRaw) : NaN;
  const amount_cents =
    !Number.isNaN(amountDollars) && amountDollars >= 0
      ? Math.round(amountDollars * 100)
      : null;

  const db = loose(supabase);
  const { data: notice, error } = await db
    .from("notices")
    .insert({
      resident_id,
      unit_id: occupancy?.unit_id ?? null,
      type,
      title,
      body,
      amount_cents,
      cure_by: cure_by || null,
      status: "draft",
      created_by: profile!.id,
    })
    .select("id")
    .single();

  if (error || !notice) return;

  revalidatePath("/admin/notices");
  redirect(`/admin/notices/${notice.id}`);
}

export type ServeState = { ok: boolean; error?: string; notice?: string };

/**
 * Record service: stamps served_at + served_method and sets status 'served'.
 *
 * Refuses a notice whose printed deadline falls short of the statutory period
 * counted from the day of service. That combination — a draft dated weeks ago,
 * served today — was the easiest way to lose a case here: the tenant's answer
 * form carries a pre-printed box for "I was not given the correct cure period",
 * and the paper itself is the evidence. Better to be stopped at the desk than
 * at the hearing.
 */
export async function setNoticeServed(
  _prev: ServeState,
  form: FormData
): Promise<ServeState> {
  const { profile } = await requireProfile("/admin/notices");
  if (!isStaff(profile)) return { ok: false, error: "Staff only." };

  const id = (form.get("id") as string)?.trim();
  const served_at = (form.get("served_at") as string)?.trim();
  const served_method = (form.get("served_method") as string)?.trim();
  if (!id) return { ok: false, error: "Missing notice." };
  if (!served_at || !/^\d{4}-\d{2}-\d{2}$/.test(served_at)) {
    return { ok: false, error: "When was it served?" };
  }
  if (!served_method || !SERVED_METHODS.includes(served_method)) {
    return { ok: false, error: "How was it served?" };
  }
  if (served_at > todayDenver()) {
    return { ok: false, error: "That date is in the future." };
  }

  const supabase = await createClient();
  const db = loose(supabase);

  const { data: current } = await db
    .from("notices")
    .select("type, cure_by, cure_days")
    .eq("id", id)
    .maybeSingle<{ type: string; cure_by: string | null; cure_days: number | null }>();
  if (!current) return { ok: false, error: "Notice not found." };

  const days = cureDaysFor(current.type, current.cure_days);
  if (days != null) {
    if (!current.cure_by) {
      return {
        ok: false,
        error: "This notice has no deadline on it. Rebuild it before serving.",
      };
    }
    const earliest = addDaysIso(served_at, days);
    if (current.cure_by < earliest) {
      const gave = daysBetweenIso(served_at, current.cure_by);
      return {
        ok: false,
        error:
          `The paper says ${formatDate(current.cure_by)}, which is only ${gave} day` +
          `${gave === 1 ? "" : "s"} from ${formatDate(served_at)} — it has to be ${days}. ` +
          `Print a fresh copy (its deadline will be ${formatDate(earliest)}) and serve that one.`,
      };
    }
  }

  await db
    .from("notices")
    .update({ served_at, served_method, status: "served" })
    .eq("id", id);

  // Email a copy to the resident (or the tenancy email on the unit) if we have
  // one, and record the address it went to so staff can confirm delivery.
  let emailedTo: string | null = null;
  try {
    const admin = createAdminClient() as unknown as SupabaseClient;
    const { data: n } = await admin
      .from("notices")
      .select("title, body, resident_id, unit_id")
      .eq("id", id)
      .maybeSingle<{ title: string; body: string; resident_id: string | null; unit_id: string | null }>();

    let email: string | null = null;
    if (n?.resident_id) {
      const { data: p } = await admin
        .from("profiles")
        .select("email")
        .eq("id", n.resident_id)
        .maybeSingle<{ email: string | null }>();
      email = p?.email ?? null;
    }
    // Prefer every address on the home so co-tenants each get served a copy.
    if (n?.unit_id) {
      const recips = await getUnitRecipients(n.unit_id);
      if (recips.to) email = recips.to;
    }
    if (!email && n?.unit_id) {
      const { data: o } = await admin
        .from("unit_occupancy")
        .select("tenant_email")
        .eq("unit_id", n.unit_id)
        .maybeSingle<{ tenant_email: string | null }>();
      email = o?.tenant_email ?? null;
    }
    if (email && n) {
      const { sent } = await sendNotification({
        to: email,
        // Replies to a served notice go to the owner's inbox.
        subject: n.title,
        meta: { kind: "notice", refType: "notice", refId: id },
        html: `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:640px;color:#2c2622"><div style="font-family:Georgia,serif;font-size:18px;color:#2f5d50;margin-bottom:6px">38th Ave Properties</div><pre style="white-space:pre-wrap;font-family:ui-monospace,monospace;font-size:13px;line-height:1.6;color:#2c2622;background:#faf7f1;border:1px solid #e6dcc8;border-radius:8px;padding:14px">${esc(n.body)}</pre><p style="font-size:12px;color:#9b9286;margin-top:12px">This notice is also available in your resident portal.</p></div>`,
      });
      if (sent) emailedTo = email;
    }
  } catch {
    // emailing is best-effort; serving still succeeds
  }

  await db.from("notices").update({ served_email: emailedTo }).eq("id", id);

  revalidatePath("/admin/notices");
  revalidatePath(`/admin/notices/${id}`);
  revalidatePath("/portal/notices");
  revalidatePath("/admin");

  const how = isStatutoryService(served_method)
    ? ""
    : " Note: that method isn't service on its own in Colorado — post it on the door or hand it over too.";
  return {
    ok: true,
    notice:
      `Served ${formatDate(served_at)}.` +
      (emailedTo ? ` A copy went to ${emailedTo}.` : "") +
      how,
  };
}

export type EmailNoticeState = { ok: boolean; error?: string; notice?: string };

/** Email a copy of a notice to the tenant, on its own (without marking served). */
export async function emailNotice(
  _prev: EmailNoticeState,
  form: FormData
): Promise<EmailNoticeState> {
  const { profile } = await requireProfile("/admin/notices");
  if (!isStaff(profile)) return { ok: false, error: "Staff only." };

  const id = (form.get("id") as string)?.trim();
  if (!id) return { ok: false, error: "Missing notice." };

  const admin = createAdminClient() as unknown as SupabaseClient;
  const { data: n } = await admin
    .from("notices")
    .select("title, body, resident_id, unit_id")
    .eq("id", id)
    .maybeSingle<{ title: string; body: string; resident_id: string | null; unit_id: string | null }>();
  if (!n) return { ok: false, error: "Notice not found." };

  let email: string | null = null;
  if (n.resident_id) {
    const { data: p } = await admin
      .from("profiles")
      .select("email")
      .eq("id", n.resident_id)
      .maybeSingle<{ email: string | null }>();
    email = p?.email ?? null;
  }
  if (!email && n.unit_id) {
    const { data: o } = await admin
      .from("unit_occupancy")
      .select("tenant_email")
      .eq("unit_id", n.unit_id)
      .maybeSingle<{ tenant_email: string | null }>();
    email = o?.tenant_email ?? null;
  }
  if (!email) return { ok: false, error: "No email on file for this tenant." };

  const { sent } = await sendNotification({
    to: email,
    subject: n.title,
    html: `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:640px;color:#2c2622"><div style="font-family:Georgia,serif;font-size:18px;color:#2f5d50;margin-bottom:6px">38th Ave Properties</div><pre style="white-space:pre-wrap;font-family:ui-monospace,monospace;font-size:13px;line-height:1.6;color:#2c2622;background:#faf7f1;border:1px solid #e6dcc8;border-radius:8px;padding:14px">${esc(n.body)}</pre><p style="font-size:12px;color:#9b9286;margin-top:12px">This notice is also available in your resident portal.</p></div>`,
    meta: { kind: "notice", refType: "notice", refId: id },
  });
  if (!sent) return { ok: false, error: "Could not send. Please try again." };

  // A courtesy copy is NOT service. It gets its own fields — writing it to
  // served_email was why a draft could look served when nothing had been.
  await admin
    .from("notices")
    .update({ copy_emailed_to: email, copy_emailed_at: new Date().toISOString() })
    .eq("id", id);
  revalidatePath("/admin/notices");
  revalidatePath(`/admin/notices/${id}`);
  return {
    ok: true,
    notice: `Copy emailed to ${email}. This is not service — post or hand it over, then record that below.`,
  };
}

/** Update a notice's status (cured / expired / withdrawn / etc.). */
export async function setNoticeStatus(form: FormData) {
  const { profile } = await requireProfile("/admin/notices");
  if (!isStaff(profile)) return;

  const id = (form.get("id") as string)?.trim();
  const status = (form.get("status") as string)?.trim();
  if (!id || !status || !NOTICE_STATUSES.includes(status)) return;

  const supabase = await createClient();
  await loose(supabase).from("notices").update({ status }).eq("id", id);

  revalidatePath("/admin/notices");
  revalidatePath(`/admin/notices/${id}`);
  revalidatePath("/portal/notices");
}
