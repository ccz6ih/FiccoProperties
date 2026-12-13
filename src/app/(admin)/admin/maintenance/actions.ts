"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendNotification, notificationHtml } from "@/lib/email";
import { maintenanceRecipient } from "@/lib/maintenance-contact";
import { requireProfile, isStaff } from "@/lib/auth";
import { workOrderEmail } from "@/lib/workorder-email";
import type { SupabaseClient } from "@supabase/supabase-js";

const STATUSES = ["open", "in_progress", "on_hold", "completed", "cancelled"];
const PRIORITIES = ["low", "normal", "high", "emergency"];

export type NewRequestState = { ok: boolean; error?: string; home?: string };

export type MoveRequestState = { ok: boolean; error?: string; notice?: string };

/**
 * Move a request to a different home.
 *
 * Every property here has a "Unit 16" — all four do — so a request filed
 * against the right unit number under the wrong property is an easy mistake and
 * was an unfixable one: unit_id was written once at creation and never updated
 * anywhere, so the only remedies were deleting the request or editing the
 * database by hand.
 *
 * The move is recorded as an internal comment rather than done silently.
 * Otherwise a request's history reads as though it had always belonged to the
 * home it ended up on, and "why is this here?" has no answer six months later.
 */
export async function setMaintenanceUnit(
  _prev: MoveRequestState,
  form: FormData
): Promise<MoveRequestState> {
  const { profile } = await requireProfile("/admin/maintenance");
  if (!isStaff(profile)) return { ok: false, error: "Staff only." };

  const id = (form.get("id") as string)?.trim();
  const unitId = (form.get("unit_id") as string)?.trim();
  if (!id || !unitId) return { ok: false, error: "Which request, and which home?" };

  const supabase = await createClient();
  const db = supabase as unknown as SupabaseClient;

  const homeOf = async (uid: string | null) => {
    if (!uid) return null;
    const { data } = await db
      .from("units")
      .select("label, properties(name)")
      .eq("id", uid)
      .maybeSingle<{ label: string; properties: { name: string | null } | null }>();
    return data
      ? `${data.properties?.name ? `${data.properties.name} · ` : ""}${data.label}`
      : null;
  };

  const { data: req } = await db
    .from("maintenance_requests")
    .select("unit_id, work_order_sent_at")
    .eq("id", id)
    .maybeSingle<{ unit_id: string | null; work_order_sent_at: string | null }>();
  if (!req) return { ok: false, error: "That request no longer exists." };
  if (req.unit_id === unitId) return { ok: false, error: "It's already on that home." };

  const to = await homeOf(unitId);
  if (!to) return { ok: false, error: "That home doesn't exist." };
  const from = await homeOf(req.unit_id);

  const { error } = await db
    .from("maintenance_requests")
    .update({ unit_id: unitId, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) return { ok: false, error: "Could not move it. Please try again." };

  // Internal, so the resident never sees the filing correction.
  await db.from("maintenance_comments").insert({
    request_id: id,
    body: [
      `Moved from ${from ?? "no home"} to ${to}.`,
      req.work_order_sent_at
        ? "A work order had already been emailed for this request — it named the old home, so re-send it if the vendor is still going."
        : null,
    ]
      .filter(Boolean)
      .join(" "),
    internal: true,
    author_id: profile!.id,
  });

  revalidatePath(`/admin/maintenance/${id}`);
  revalidatePath("/admin/maintenance");
  revalidatePath("/admin");
  if (req.unit_id) revalidatePath(`/admin/units/${req.unit_id}`);
  revalidatePath(`/admin/units/${unitId}`);

  return { ok: true, notice: `Moved to ${to}.` };
}

/**
 * Staff-opened maintenance request (e.g. a tenant told you in person). Can
 * also log ALREADY-COMPLETED work for the record — verbal requests, fixed on
 * the spot — with a backdatable completion date. Never emails the tenant.
 */
export async function createAdminMaintenanceRequest(
  _prev: NewRequestState,
  form: FormData
): Promise<NewRequestState> {
  const { user, profile } = await requireProfile("/admin/maintenance");
  if (!isStaff(profile)) return { ok: false, error: "Staff only." };

  const title = (form.get("title") as string)?.trim();
  if (!title) return { ok: false, error: "Give the request a title." };

  const description = (form.get("description") as string)?.trim() || null;
  const category = (form.get("category") as string) || "general";
  const priority = PRIORITIES.includes(form.get("priority") as string)
    ? (form.get("priority") as string)
    : "normal";
  const unitId = (form.get("unit_id") as string) || null;

  // "Already done" mode: lands directly in Completed with the date it actually
  // happened (defaults to today), so records and the weekly digest stay honest.
  const alreadyDone = form.get("already_done") === "on";
  const completedOn = ((form.get("completed_on") as string) || "").trim();
  const completedAt = alreadyDone
    ? completedOn
      ? `${completedOn}T12:00:00Z`
      : new Date().toISOString()
    : null;

  const supabase = await createClient();
  const db = supabase as unknown as SupabaseClient;
  const { error } = await db.from("maintenance_requests").insert({
    title,
    description,
    category,
    priority,
    unit_id: unitId,
    created_by: user.id,
    status: alreadyDone ? "completed" : "open",
    completed_at: completedAt,
  });
  if (error) return { ok: false, error: "Could not create the request." };

  // Name the home back. Every property has a "Unit 16", so a confirmation that
  // only says "added" leaves the one mistake worth catching invisible — the
  // right unit number under the wrong property.
  let home: string | undefined;
  if (unitId) {
    const { data: u } = await db
      .from("units")
      .select("label, properties(name)")
      .eq("id", unitId)
      .maybeSingle<{ label: string; properties: { name: string | null } | null }>();
    if (u) home = `${u.properties?.name ? `${u.properties.name} · ` : ""}${u.label}`;
  }

  revalidatePath("/admin/maintenance");
  revalidatePath("/admin");
  if (unitId) revalidatePath(`/admin/units/${unitId}`);
  return { ok: true, home };
}

export async function setMaintenanceStatus(form: FormData) {
  const id = form.get("id") as string;
  const status = form.get("status") as string;
  if (!id || !STATUSES.includes(status)) return;

  const supabase = await createClient();
  const patch: { status: string; completed_at: string | null } = {
    status,
    completed_at: status === "completed" ? new Date().toISOString() : null,
  };
  await supabase.from("maintenance_requests").update(patch).eq("id", id);
  revalidatePath(`/admin/maintenance/${id}`);
  revalidatePath("/admin/maintenance");
  revalidatePath("/admin");
}

export async function setMaintenancePriority(form: FormData) {
  const id = form.get("id") as string;
  const priority = form.get("priority") as string;
  if (!id || !PRIORITIES.includes(priority)) return;

  const supabase = await createClient();
  await supabase.from("maintenance_requests").update({ priority }).eq("id", id);
  revalidatePath(`/admin/maintenance/${id}`);
  revalidatePath("/admin/maintenance");
}

export async function setMaintenanceAssignee(form: FormData) {
  const id = form.get("id") as string;
  const assignedTo = (form.get("assigned_to") as string) || "";
  if (!id) return;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  await supabase
    .from("maintenance_requests")
    .update({ assigned_to: assignedTo || null })
    .eq("id", id);

  // Notify the new assignee — but not if they just claimed it themselves.
  if (assignedTo && assignedTo !== user?.id) {
    const [{ data: req }, { data: assignee }] = await Promise.all([
      supabase.from("maintenance_requests").select("title").eq("id", id).maybeSingle(),
      supabase.from("profiles").select("email").eq("id", assignedTo).maybeSingle(),
    ]);
    if (assignee?.email) {
      await sendNotification({
        to: assignee.email,
        subject: `Assigned to you — ${req?.title ?? "maintenance request"}`,
        html: notificationHtml("A maintenance request was assigned to you", [
          ["Request", req?.title ?? "—"],
          ["Open", `https://38thaveproperties.com/admin/maintenance/${id}`],
        ]),
      });
    }
  }

  revalidatePath(`/admin/maintenance/${id}`);
  revalidatePath("/admin/maintenance");
}

export type WorkOrderState = { ok: boolean; error?: string; notice?: string };

/** Assign (or clear) a vendor on a maintenance request. Staff-only. */
export async function setMaintenanceVendor(form: FormData) {
  const { profile } = await requireProfile("/admin/maintenance");
  if (!isStaff(profile)) return;

  const id = form.get("id") as string;
  const vendorId = ((form.get("vendor_id") as string) || "").trim();
  if (!id) return;

  const db = createAdminClient() as unknown as SupabaseClient;
  await db
    .from("maintenance_requests")
    .update({ vendor_id: vendorId || null })
    .eq("id", id);
  revalidatePath(`/admin/maintenance/${id}`);
}

/** Email the assigned vendor a branded work order. Staff-only. */
export async function emailWorkOrder(
  _prev: WorkOrderState,
  form: FormData
): Promise<WorkOrderState> {
  const { user, profile } = await requireProfile("/admin/maintenance");
  if (!isStaff(profile)) return { ok: false, error: "Staff only." };

  const id = (form.get("id") as string)?.trim();
  if (!id) return { ok: false, error: "Missing request." };

  const db = createAdminClient() as unknown as SupabaseClient;
  const { data: req } = await db
    .from("maintenance_requests")
    .select(
      "id, title, description, priority, vendor_id, unit_id, units(label, properties(name, address_line1, city, state, postal_code))"
    )
    .eq("id", id)
    .maybeSingle<{
      id: string;
      title: string;
      description: string | null;
      priority: string;
      vendor_id: string | null;
      unit_id: string | null;
      units: {
        label: string;
        properties: {
          name: string | null;
          address_line1: string | null;
          city: string | null;
          state: string | null;
          postal_code: string | null;
        } | null;
      } | null;
    }>();
  if (!req) return { ok: false, error: "Request not found." };
  if (!req.vendor_id) return { ok: false, error: "Assign a vendor first." };

  const { data: vendor } = await db
    .from("vendors")
    .select("name, email, coi_expires_on")
    .eq("id", req.vendor_id)
    .maybeSingle<{ name: string; email: string | null; coi_expires_on: string | null }>();
  if (!vendor?.email) return { ok: false, error: "That vendor has no email on file — call them instead." };

  let tenantName: string | null = null;
  let tenantPhone: string | null = null;
  if (req.unit_id) {
    const { data: occ } = await db
      .from("unit_occupancy")
      .select("tenant_name, tenant_phone")
      .eq("unit_id", req.unit_id)
      .maybeSingle<{ tenant_name: string | null; tenant_phone: string | null }>();
    tenantName = occ?.tenant_name ?? null;
    tenantPhone = occ?.tenant_phone ?? null;
  }

  const prop = req.units?.properties;
  const address = [prop?.address_line1, prop?.city, prop?.state, prop?.postal_code]
    .filter(Boolean)
    .join(", ");
  const workOrderNo = `WO-${req.id.slice(0, 8).toUpperCase()}`;

  const { subject, html } = workOrderEmail({
    vendorName: vendor.name,
    workOrderNo,
    property: prop?.name ?? "38th Ave Properties",
    address: address || "Wheat Ridge, CO",
    unit: req.units?.label ?? "—",
    issue: req.title,
    description: req.description,
    priority: req.priority,
    tenantName,
    tenantPhone,
  });
  const res = await sendNotification({
    to: vendor.email,
    subject,
    html,
    meta: { kind: "work_order", refType: "maintenance", refId: req.id },
  });
  if (!res.sent) return { ok: false, error: "Could not send the work order." };

  await db
    .from("maintenance_requests")
    .update({ work_order_sent_at: new Date().toISOString() })
    .eq("id", req.id);
  await db.from("maintenance_comments").insert({
    request_id: req.id,
    author_id: user.id,
    body: `Work order ${workOrderNo} emailed to ${vendor.name} (${vendor.email}).`,
    internal: true,
  });

  revalidatePath(`/admin/maintenance/${req.id}`);
  return { ok: true, notice: `Work order sent to ${vendor.name}.` };
}

/** Record the completed job's cost into the unit's cost history. Staff-only. */
export async function recordMaintenanceCost(
  _prev: WorkOrderState,
  form: FormData
): Promise<WorkOrderState> {
  const { user, profile } = await requireProfile("/admin/maintenance");
  if (!isStaff(profile)) return { ok: false, error: "Staff only." };

  const id = (form.get("id") as string)?.trim();
  const amountRaw = ((form.get("amount") as string) || "").replace(/[$,\s]/g, "");
  const n = Number(amountRaw);
  if (!id) return { ok: false, error: "Missing request." };
  if (!Number.isFinite(n) || n <= 0) return { ok: false, error: "Enter the amount." };

  const db = createAdminClient() as unknown as SupabaseClient;
  const { data: req } = await db
    .from("maintenance_requests")
    .select("id, title, category, unit_id, vendor_id")
    .eq("id", id)
    .maybeSingle<{ id: string; title: string; category: string; unit_id: string | null; vendor_id: string | null }>();
  if (!req?.unit_id) return { ok: false, error: "This request isn't tied to a unit." };

  let vendorName: string | null = null;
  if (req.vendor_id) {
    const { data: v } = await db
      .from("vendors")
      .select("name")
      .eq("id", req.vendor_id)
      .maybeSingle<{ name: string }>();
    vendorName = v?.name ?? null;
  }

  const { error } = await db.from("unit_costs").insert({
    unit_id: req.unit_id,
    vendor: vendorName,
    trade: req.category,
    description: `Maintenance: ${req.title}`,
    amount_cents: Math.round(n * 100),
    incurred_on: ((form.get("incurred_on") as string) || "").trim() || new Date().toISOString().slice(0, 10),
    created_by: user.id,
  });
  if (error) return { ok: false, error: "Could not record the cost." };

  await db.from("maintenance_comments").insert({
    request_id: req.id,
    author_id: user.id,
    body: `Cost recorded: $${n.toFixed(2)}${vendorName ? ` (${vendorName})` : ""} — added to the unit's cost history.`,
    internal: true,
  });

  revalidatePath(`/admin/maintenance/${req.id}`);
  return { ok: true, notice: "Cost recorded to the unit." };
}

/** Schedule the visit (ETA) — saves date + window, tells the tenant. */
export async function scheduleMaintenanceVisit(
  _prev: WorkOrderState,
  form: FormData
): Promise<WorkOrderState> {
  const { user, profile } = await requireProfile("/admin/maintenance");
  if (!isStaff(profile)) return { ok: false, error: "Staff only." };

  const id = (form.get("id") as string)?.trim();
  const date = ((form.get("scheduled_for") as string) || "").trim();
  const window = ((form.get("scheduled_window") as string) || "").trim() || null;
  if (!id) return { ok: false, error: "Missing request." };
  if (!date) return { ok: false, error: "Pick the date." };

  const db = createAdminClient() as unknown as SupabaseClient;
  const { error } = await db
    .from("maintenance_requests")
    .update({ scheduled_for: date, scheduled_window: window })
    .eq("id", id);
  if (error) return { ok: false, error: "Could not save the schedule." };

  const [y, m, d] = date.split("-").map(Number);
  const dateLabel = new Date(y, m - 1, d).toLocaleDateString("en-US", {
    weekday: "long", month: "long", day: "numeric",
  });

  // How entry is handled — the tenant reads this, so it should match the job.
  const ENTRY: Record<string, string> = {
    knock:
      "We'll knock when we arrive. You don't need to be home — if you'd rather be there, just reply and we'll find another time.",
    key:
      "You don't need to be home. We'll knock first, and let ourselves in with our key if you're out.",
    present:
      "Please have someone 18 or older home for this visit so we can get in.",
    none: "",
  };
  const entryChoice = ((form.get("entry_note") as string) || "knock").trim();
  const entryCustom = ((form.get("entry_custom") as string) || "").trim();
  const entryLine = entryChoice === "custom" ? entryCustom : ENTRY[entryChoice] ?? ENTRY.knock;

  // Tell the tenant in their thread (shows on their timeline page too).
  await db.from("maintenance_comments").insert({
    request_id: id,
    author_id: user.id,
    body: `We're scheduled to come ${dateLabel}${window ? `, ${window}` : ""}.${entryLine ? ` ${entryLine}` : ""}`,
    internal: false,
  });

  // And by email, when they have one on file.
  const { data: req } = await db
    .from("maintenance_requests")
    .select("title, created_by, unit_id, units(label, properties(name))")
    .eq("id", id)
    .maybeSingle<{
      title: string;
      created_by: string | null;
      unit_id: string | null;
      units: { label: string; properties: { name: string | null } | null } | null;
    }>();
  const who = await maintenanceRecipient(db, req?.unit_id ?? null, req?.created_by ?? null);
  if (who) {
    const home = req?.units
      ? `${req.units.properties?.name ? `${req.units.properties.name} · ` : ""}${req.units.label}`
      : "your home";
    await sendNotification({
      to: who.email,
      subject: `Repair scheduled — ${dateLabel}${window ? `, ${window}` : ""}`,
      meta: { kind: "repair_scheduled", refType: "maintenance_request", refId: id },
      html: notificationHtml("Your repair is scheduled 🔧", [
        ["Request", req?.title ?? "Maintenance request"],
        ["Home", home],
        ["When", `${dateLabel}${window ? `, ${window}` : ""}`],
        ...(entryLine ? ([["Getting in", entryLine]] as [string, string][]) : []),
        ["Need to change it?", "Reply to this email or call (720) 527-2596"],
      ]),
    });
  }

  revalidatePath(`/admin/maintenance/${id}`);
  revalidatePath("/portal/maintenance");

  // Say who was told, not that "the tenant" was. The old wording claimed a
  // notification the resident had never received.
  const told = !who
    ? "nobody has an email on file, so nothing was sent"
    : who.isResident
      ? `${who.name ?? who.email} notified`
      : `no email for the resident — sent to ${who.email} instead`;
  return { ok: true, notice: `Scheduled for ${dateLabel} — ${told}.` };
}

export async function addMaintenanceComment(form: FormData) {
  const requestId = form.get("request_id") as string;
  const body = (form.get("body") as string)?.trim();
  const internal = form.get("internal") === "on";
  if (!requestId || !body) return;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;

  const db = supabase as unknown as SupabaseClient;
  await db.from("maintenance_comments").insert({
    request_id: requestId,
    author_id: user.id,
    body,
    internal,
  });

  // And send it, because writing to someone is not the same as them hearing.
  //
  // This note landed in the resident's portal and nowhere else. Staff wrote
  // "let me know when you're home" on The Villa Unit 3 on 3 November, heard
  // nothing, wrote the same thing again on the 12th, and heard nothing again —
  // because the tenant had no idea either message existed. A portal is
  // somewhere people go when they already know there is something to see.
  //
  // Internal notes are staff-only by definition and never sent.
  if (!internal) {
    const { data: req } = await db
      .from("maintenance_requests")
      .select("title, created_by, unit_id, units(label, properties(name))")
      .eq("id", requestId)
      .maybeSingle<{
        title: string;
        created_by: string | null;
        unit_id: string | null;
        units: { label: string; properties: { name: string | null } | null } | null;
      }>();

    const who = await maintenanceRecipient(db, req?.unit_id ?? null, req?.created_by ?? null);

    if (who) {
      const home = req?.units
        ? `${req.units.properties?.name ? `${req.units.properties.name} · ` : ""}${req.units.label}`
        : "your home";
      await sendNotification({
        to: who.email,
        subject: `About your repair — ${req?.title ?? "maintenance request"}`,
        meta: { kind: "maintenance_note", refType: "maintenance_request", refId: requestId },
        html: notificationHtml("A message about your repair 🔧", [
          ["Request", req?.title ?? "Maintenance request"],
          ["Home", home],
          ["Message", body],
          ["Replying", "Just reply to this email, or call (720) 527-2596."],
        ]),
      });
    }
  }

  revalidatePath(`/admin/maintenance/${requestId}`);
  revalidatePath("/portal/maintenance");
}
