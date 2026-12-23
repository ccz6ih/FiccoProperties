"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireProfile, isStaff } from "@/lib/auth";
import { todayDenver } from "@/lib/dates";
import { sendNotification, ownerReplyTo } from "@/lib/email";
import {
  agreementOutcomeEmail,
  outcomeIsWorthEmailing,
  signRequestEmail,
} from "@/lib/agreement-email";
import { getUnitRecipients } from "@/lib/unit-recipients";
import type { EmailActionState } from "@/lib/action-state";
import {
  LANDLORD_ATTESTATION,
  RESIDENT_ATTESTATION,
  VEHICLE_LINES,
  outcomeLabel,
  parseTerms,
  signUrl,
  vehiclePlatesTemplate,
  vehicleSummary,
  wordingLocked,
  type AgreementKind,
  type Outcome,
  type VehicleDetails,
} from "@/lib/agreements";

export type AgreementState = { ok: boolean; error?: string };

const LEASE_BUCKET = "lease-docs";
const DOC_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);

function str(v: FormDataEntryValue | null): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s || null;
}
const isDate = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

async function staffDb() {
  const { user, profile } = await requireProfile("/admin/agreements");
  if (!isStaff(profile)) return null;
  const supabase = await createClient();
  return { user, profile: profile!, db: supabase as unknown as SupabaseClient };
}

type Core = {
  id: string;
  unit_id: string;
  kind: AgreementKind;
  title: string;
  vehicle_id: string | null;
  vehicle: VehicleDetails;
  task_id: string | null;
  landlord_signed_at: string | null;
  given_on: string | null;
  outcome: string | null;
  cancelled_at: string | null;
  emailed_at: string | null;
};

async function loadCore(db: SupabaseClient, id: string) {
  const [{ data: a }, { count }] = await Promise.all([
    db
      .from("agreements")
      .select("id, unit_id, kind, title, vehicle_id, vehicle, task_id, landlord_signed_at, given_on, outcome, cancelled_at, emailed_at")
      .eq("id", id)
      .maybeSingle<Core>(),
    db.from("agreement_signatures").select("id", { count: "exact", head: true }).eq("agreement_id", id),
  ]);
  return a ? { ...a, signatureCount: count ?? 0 } : null;
}

const done = (id: string) => {
  revalidatePath(`/admin/agreements/${id}`);
  revalidatePath("/admin/agreements");
};

/** Start an agreement for a home, with a task to check on it on the day. */
export async function createAgreement(form: FormData) {
  const s = await staffDb();
  if (!s) return;
  const { db, user, profile } = s;

  const unitId = str(form.get("unit_id"));
  const kind: AgreementKind = str(form.get("kind")) === "general" ? "general" : "vehicle_plates";
  const deadline = str(form.get("deadline"));
  if (!unitId) return;
  if (kind === "vehicle_plates" && !isDate(deadline)) return;

  const { data: unit } = await db
    .from("units")
    .select("id, label, property_id, properties(name, city)")
    .eq("id", unitId)
    .maybeSingle<{
      id: string;
      label: string;
      property_id: string | null;
      properties: { name: string | null; city: string | null } | null;
    }>();
  if (!unit) return;

  let title: string;
  let intro: string | null;
  let terms: string[];
  let vehicleId: string | null = null;
  let vehicle: VehicleDetails = {};

  if (kind === "vehicle_plates") {
    const t = vehiclePlatesTemplate({
      propertyId: unit.property_id,
      propertyName: unit.properties?.name ?? null,
      city: unit.properties?.city ?? null,
      deadline: deadline!,
      verbal: str(form.get("verbal")) === "on",
    });
    ({ title, intro, terms } = t);

    // The car: one already on the home's record, or a new one put there now, so
    // it shows up wherever this home's vehicles are listed.
    const picked = str(form.get("vehicle_id"));
    if (picked && picked !== "new") {
      const { data: v } = await db
        .from("vehicles")
        .select("id, make, model, year, color, plate")
        .eq("id", picked)
        .eq("unit_id", unitId)
        .maybeSingle<{ id: string; make: string | null; model: string | null; year: number | null; color: string | null; plate: string | null }>();
      if (v) {
        vehicleId = v.id;
        vehicle = {
          make: v.make ?? undefined,
          model: v.model ?? undefined,
          year: v.year ? String(v.year) : undefined,
          color: v.color ?? undefined,
          plate: v.plate ?? undefined,
        };
      }
    }
    if (!vehicleId) {
      const make = str(form.get("vehicle_make"));
      if (!make) return;
      vehicle = { make };
      const { data: nv } = await db
        .from("vehicles")
        .insert({
          unit_id: unitId,
          make,
          notes: `No current plates as of ${todayDenver()}. Written agreement: plates on by ${deadline}.`,
          added_by: user.id,
        })
        .select("id")
        .maybeSingle<{ id: string }>();
      vehicleId = nv?.id ?? null;
    }
  } else {
    title = str(form.get("title")) ?? "";
    intro = str(form.get("intro"));
    terms = parseTerms(form.get("terms") as string | null);
    if (!title || terms.length === 0) return;
  }

  const { data: created, error } = await db
    .from("agreements")
    .insert({
      unit_id: unitId,
      kind,
      title,
      intro,
      terms,
      deadline: isDate(deadline) ? deadline : null,
      prepared_on: todayDenver(),
      vehicle_id: vehicleId,
      vehicle,
      created_by: user.id,
    })
    .select("id")
    .maybeSingle<{ id: string }>();
  if (error || !created) return;

  // The task is what brings it back on the day — the whole reason to write it down.
  if (isDate(deadline)) {
    const home = `${unit.properties?.name ?? ""} ${unit.label}`.trim();
    const { data: task } = await db
      .from("tasks")
      .insert({
        title:
          kind === "vehicle_plates"
            ? `${home}: check the ${vehicleSummary(vehicle)} has plates`
            : `${home}: check the written agreement was kept`,
        details: `Written agreement: ${title}.\nRecord what happened here: /admin/agreements/${created.id}`,
        category: kind === "vehicle_plates" ? "inspection" : "admin",
        status: "todo",
        priority: "high",
        assignee_id: profile.id,
        property_id: unit.property_id,
        unit_id: unitId,
        due_date: deadline,
        created_by: user.id,
      })
      .select("id")
      .maybeSingle<{ id: string }>();
    if (task) await db.from("agreements").update({ task_id: task.id }).eq("id", created.id);
  }

  revalidatePath("/admin/agreements");
  revalidatePath(`/admin/units/${unitId}`);
  redirect(`/admin/agreements/${created.id}`);
}

/** Change the wording — only until someone has signed it. */
export async function updateAgreementWording(form: FormData) {
  const s = await staffDb();
  if (!s) return;
  const id = str(form.get("id"));
  if (!id) return;
  const a = await loadCore(s.db, id);
  if (!a || a.cancelled_at || wordingLocked(a)) return;

  const title = str(form.get("title"));
  const terms = parseTerms(form.get("terms") as string | null);
  if (!title || terms.length === 0) return;
  const deadline = str(form.get("deadline"));

  await s.db
    .from("agreements")
    .update({
      title,
      intro: str(form.get("intro")),
      terms,
      ...(isDate(deadline) ? { deadline } : {}),
    })
    .eq("id", id);
  done(id);
}

/**
 * Fill in the vehicle blanks. Allowed until a resident signs — after that the
 * paper they signed is what counts. Copies what it can onto the home's vehicle.
 */
export async function updateAgreementVehicle(form: FormData) {
  const s = await staffDb();
  if (!s) return;
  const id = str(form.get("id"));
  if (!id) return;
  const a = await loadCore(s.db, id);
  if (!a || a.cancelled_at || a.outcome || a.signatureCount > 0) return;

  const vehicle: VehicleDetails = {};
  for (const { key } of VEHICLE_LINES) {
    const v = str(form.get(`v_${key}`));
    if (v) vehicle[key] = v.slice(0, 80);
  }
  await s.db.from("agreements").update({ vehicle }).eq("id", id);

  if (a.vehicle_id) {
    const year = Number(vehicle.year);
    await s.db
      .from("vehicles")
      .update({
        ...(vehicle.make ? { make: vehicle.make } : {}),
        ...(vehicle.model ? { model: vehicle.model } : {}),
        ...(vehicle.color ? { color: vehicle.color } : {}),
        ...(Number.isInteger(year) && year > 1900 && year < 2100 ? { year } : {}),
        ...(vehicle.plate ? { plate: vehicle.plate.toUpperCase() } : {}),
      })
      .eq("id", a.vehicle_id);
  }
  done(id);
}

/** Sign for 38th Ave Properties: typed name + the box, timestamped. */
export async function signAgreementAsLandlord(
  _prev: AgreementState,
  form: FormData
): Promise<AgreementState> {
  const s = await staffDb();
  if (!s) return { ok: false, error: "Staff only." };
  const id = str(form.get("id"));
  const name = str(form.get("signed_name"));
  if (!id) return { ok: false, error: "Missing agreement." };
  if (!name) return { ok: false, error: "Type your full name to sign." };
  if (str(form.get("attest")) !== "on") return { ok: false, error: "Tick the box to sign." };

  const a = await loadCore(s.db, id);
  if (!a) return { ok: false, error: "Agreement not found." };
  if (a.cancelled_at) return { ok: false, error: "This agreement is cancelled." };
  if (a.landlord_signed_at) return { ok: false, error: "Already signed." };

  const { error } = await s.db
    .from("agreements")
    .update({
      landlord_signed_name: name,
      landlord_signed_at: new Date().toISOString(),
      landlord_signed_by: s.user.id,
      landlord_attestation: LANDLORD_ATTESTATION,
    })
    .eq("id", id)
    .is("landlord_signed_at", null);
  if (error) return { ok: false, error: "Could not record the signature." };
  done(id);
  return { ok: true };
}

/** Undo our signature to fix the wording — only before it has left the office. */
export async function withdrawLandlordSignature(form: FormData) {
  const s = await staffDb();
  if (!s) return;
  const id = str(form.get("id"));
  if (!id) return;
  const a = await loadCore(s.db, id);
  if (!a || a.given_on || a.signatureCount > 0 || a.outcome) return;
  await s.db
    .from("agreements")
    .update({ landlord_signed_name: null, landlord_signed_at: null, landlord_signed_by: null, landlord_attestation: null })
    .eq("id", id);
  done(id);
}

/** Their copy reached them: the day it actually happened, and how. */
export async function recordAgreementGiven(form: FormData) {
  const s = await staffDb();
  if (!s) return;
  const id = str(form.get("id"));
  const on = str(form.get("given_on"));
  const method = str(form.get("given_method"));
  if (!id || !isDate(on) || !method || !["hand", "door", "mail", "other"].includes(method)) return;
  const a = await loadCore(s.db, id);
  if (!a || a.cancelled_at) return;
  await s.db
    .from("agreements")
    .update({ given_on: on, given_method: method, given_note: str(form.get("given_note")), given_by: s.user.id })
    .eq("id", id);
  done(id);
}

export async function clearAgreementGiven(form: FormData) {
  const s = await staffDb();
  if (!s) return;
  const id = str(form.get("id"));
  if (!id) return;
  await s.db
    .from("agreements")
    .update({ given_on: null, given_method: null, given_note: null, given_by: null })
    .eq("id", id)
    .is("outcome", null);
  done(id);
}

/**
 * A resident signs in person on staff's phone or tablet: full name, drawn
 * signature, and the box. IP and device are kept with it, like the portal.
 */
export async function signAgreementOnDevice(
  _prev: AgreementState,
  form: FormData
): Promise<AgreementState> {
  const s = await staffDb();
  if (!s) return { ok: false, error: "Staff only." };
  const id = str(form.get("id"));
  const name = str(form.get("signed_name"));
  const png = str(form.get("signature"));
  const role = str(form.get("role")) === "owner" ? "owner" : "resident";
  if (!id) return { ok: false, error: "Missing agreement." };
  if (!name || name.split(/\s+/).length < 2) return { ok: false, error: "Print your first and last name." };
  if (!png || !png.startsWith("data:image/png;base64,") || png.length < 1500)
    return { ok: false, error: "Sign in the box with your finger." };
  if (png.length > 400_000) return { ok: false, error: "That signature is too large. Clear it and sign again." };
  if (str(form.get("attest")) !== "on") return { ok: false, error: "Tick the box to agree." };

  const a = await loadCore(s.db, id);
  if (!a) return { ok: false, error: "Agreement not found." };
  if (a.cancelled_at || a.outcome) return { ok: false, error: "This agreement is closed." };

  const h = await headers();
  const { error } = await s.db.from("agreement_signatures").insert({
    agreement_id: id,
    role,
    signed_name: name.slice(0, 120),
    method: "device",
    signed_on: todayDenver(),
    signed_at: new Date().toISOString(),
    signature_png: png,
    attestation: RESIDENT_ATTESTATION,
    ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null,
    ua: h.get("user-agent") || null,
    recorded_by: s.user.id,
  });
  if (error) return { ok: false, error: "Could not save the signature. Please try again." };
  done(id);
  return { ok: true };
}

/**
 * They signed the printed copy. Record who and when, and keep a photo or scan
 * of the signed page with the home's documents.
 */
export async function recordPaperSignature(
  _prev: AgreementState,
  form: FormData
): Promise<AgreementState> {
  const s = await staffDb();
  if (!s) return { ok: false, error: "Staff only." };
  const id = str(form.get("id"));
  const on = str(form.get("signed_on"));
  const names = [str(form.get("name_1")), str(form.get("name_2"))].filter((n): n is string => !!n);
  const ownerName = str(form.get("owner_name"));
  const file = form.get("file");
  if (!id) return { ok: false, error: "Missing agreement." };
  if (!isDate(on)) return { ok: false, error: "Enter the date they signed." };
  if (names.length === 0 && !ownerName) return { ok: false, error: "Enter the name of at least one person who signed." };

  const a = await loadCore(s.db, id);
  if (!a) return { ok: false, error: "Agreement not found." };
  if (a.cancelled_at || a.outcome) return { ok: false, error: "This agreement is closed." };

  let docId: string | null = null;
  if (file instanceof File && file.size > 0) {
    if (!DOC_TYPES.has(file.type)) return { ok: false, error: "Upload a photo or a PDF." };
    const admin = createAdminClient();
    const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
    const path = `${a.unit_id}/${crypto.randomUUID()}.${ext}`;
    const { error: upErr } = await admin.storage
      .from(LEASE_BUCKET)
      .upload(path, file, { contentType: file.type, upsert: false });
    if (upErr) return { ok: false, error: "Upload failed. Please try again." };
    const { data: doc } = await s.db
      .from("lease_documents")
      .insert({
        unit_id: a.unit_id,
        label: `Signed: ${a.title}`,
        path,
        uploaded_by: s.user.id,
        shared_with_resident: false,
        category: "other",
      })
      .select("id")
      .maybeSingle<{ id: string }>();
    docId = doc?.id ?? null;
  }

  const rows = [
    ...names.map((n) => ({ name: n, role: "resident" as const })),
    ...(ownerName ? [{ name: ownerName, role: "owner" as const }] : []),
  ].map((r) => ({
    agreement_id: id,
    role: r.role,
    signed_name: r.name.slice(0, 120),
    method: "paper",
    signed_on: on,
    recorded_by: s.user.id,
  }));
  const { error } = await s.db.from("agreement_signatures").insert(rows);
  if (error) return { ok: false, error: "Could not record it. Please try again." };
  if (docId) await s.db.from("agreements").update({ signed_doc_id: docId }).eq("id", id);

  revalidatePath(`/admin/units/${a.unit_id}`);
  done(id);
  return { ok: true };
}

/** Remove a paper signature entered by mistake. Drawn ones stay — they're evidence. */
export async function removePaperSignature(form: FormData) {
  const s = await staffDb();
  if (!s) return;
  const id = str(form.get("id"));
  const sigId = str(form.get("signature_id"));
  if (!id || !sigId) return;
  const a = await loadCore(s.db, id);
  if (!a || a.outcome) return;
  await s.db.from("agreement_signatures").delete().eq("id", sigId).eq("agreement_id", id).eq("method", "paper");
  done(id);
}

/**
 * What happened on the day. Plates on: the plate goes onto the home's vehicle.
 * Either way the task closes and the home's history gets a line.
 */
export async function recordAgreementOutcome(form: FormData) {
  const s = await staffDb();
  if (!s) return;
  const id = str(form.get("id"));
  const outcome = str(form.get("outcome"));
  const on = str(form.get("outcome_on"));
  if (!id || !outcome || !["complied", "removed", "not_done"].includes(outcome) || !isDate(on)) return;
  const a = await loadCore(s.db, id);
  if (!a || a.cancelled_at) return;

  const plate = str(form.get("plate"))?.toUpperCase().replace(/\s+/g, "") ?? null;
  const state = str(form.get("plate_state"))?.toUpperCase().slice(0, 2) ?? null;
  const expires = str(form.get("plate_expires")); // YYYY-MM from <input type=month>
  let note = str(form.get("outcome_note"));

  if (a.kind === "vehicle_plates" && outcome === "complied" && plate) {
    const plateLine = [plate, state, expires ? `expires ${expires}` : null].filter(Boolean).join(" · ");
    note = note ? `${plateLine}. ${note}` : plateLine;
    if (a.vehicle_id) {
      await s.db
        .from("vehicles")
        .update({
          plate,
          ...(state ? { state } : {}),
          ...(expires && /^\d{4}-\d{2}$/.test(expires) ? { plate_expires: `${expires}-01` } : {}),
        })
        .eq("id", a.vehicle_id);
    }
    await s.db
      .from("agreements")
      .update({ vehicle: { ...a.vehicle, plate } })
      .eq("id", id);
  }

  await s.db
    .from("agreements")
    .update({ outcome, outcome_on: on, outcome_note: note, outcome_by: s.user.id })
    .eq("id", id);

  if (a.task_id) {
    await s.db
      .from("tasks")
      .update({ status: "done", completed_at: new Date(`${on}T12:00:00-07:00`).toISOString() })
      .eq("id", a.task_id)
      .in("status", ["todo", "in_progress"]);
  }

  const { data: occ } = await s.db
    .from("unit_occupancy")
    .select("occupant_profile_id")
    .eq("unit_id", a.unit_id)
    .maybeSingle<{ occupant_profile_id: string | null }>();
  await s.db.from("unit_log_entries").insert({
    unit_id: a.unit_id,
    resident_id: occ?.occupant_profile_id ?? null,
    kind: "note",
    body: `${a.title}: ${outcomeLabel(a.kind, outcome as "complied")}.${note ? ` ${note}` : ""}`,
    performed_on: on,
    author_id: s.user.id,
  });

  await tellHouseholdTheOutcome({
    db: s.db,
    id,
    unitId: a.unit_id,
    kind: a.kind,
    outcome: outcome as Outcome,
    vehicle: a.vehicle ?? {},
    plate,
  });

  revalidatePath(`/admin/units/${a.unit_id}`);
  revalidatePath("/admin/tasks");
  done(id);
}

/**
 * Tell the household it's over, when it ended well.
 *
 * Best-effort in every direction: the outcome is already recorded by the time
 * this runs, and a household that can't be emailed, or an email that fails,
 * must not undo that. See outcomeIsWorthEmailing for why "not done" sends
 * nothing.
 */
async function tellHouseholdTheOutcome(args: {
  db: SupabaseClient;
  id: string;
  unitId: string;
  kind: AgreementKind;
  outcome: Outcome;
  vehicle: VehicleDetails;
  plate: string | null;
}): Promise<void> {
  if (!outcomeIsWorthEmailing(args.outcome)) return;
  try {
    const recips = await getUnitRecipients(args.unitId);
    if (!recips.to) return;

    const { data: u } = await args.db
      .from("units")
      .select("label, properties(name)")
      .eq("id", args.unitId)
      .maybeSingle<{ label: string; properties: { name: string | null } | null }>();
    const { data: ag } = await args.db
      .from("agreements")
      .select("sign_token")
      .eq("id", args.id)
      .maybeSingle<{ sign_token: string | null }>();

    const msg = agreementOutcomeEmail({
      kind: args.kind,
      outcome: args.outcome,
      home: `${u?.properties?.name ?? ""} ${u?.label ?? ""}`.trim(),
      vehicle: args.vehicle,
      plate: args.plate,
      url: ag?.sign_token ? signUrl(ag.sign_token) : null,
    });

    await sendNotification({
      to: recips.to,
      subject: msg.subject,
      html: msg.html,
      replyTo: ownerReplyTo(),
      meta: { kind: "agreement_outcome", refType: "agreement", refId: args.id },
    });
  } catch {
    /* the outcome is recorded either way */
  }
}

/** Reopen a recorded outcome (entered by mistake). The history line stays. */
export async function clearAgreementOutcome(form: FormData) {
  const s = await staffDb();
  if (!s) return;
  const id = str(form.get("id"));
  if (!id) return;
  const a = await loadCore(s.db, id);
  if (!a) return;
  await s.db
    .from("agreements")
    .update({ outcome: null, outcome_on: null, outcome_note: null, outcome_by: null })
    .eq("id", id);
  if (a.task_id) {
    await s.db.from("tasks").update({ status: "todo", completed_at: null }).eq("id", a.task_id).eq("status", "done");
  }
  revalidatePath("/admin/tasks");
  done(id);
}

export async function setAgreementCancelled(form: FormData) {
  const s = await staffDb();
  if (!s) return;
  const id = str(form.get("id"));
  const cancel = str(form.get("cancel")) === "1";
  if (!id) return;
  const a = await loadCore(s.db, id);
  if (!a) return;
  await s.db
    .from("agreements")
    .update({ cancelled_at: cancel ? new Date().toISOString() : null })
    .eq("id", id);
  if (a.task_id) {
    await s.db
      .from("tasks")
      .update({ status: cancel ? "cancelled" : "todo" })
      .eq("id", a.task_id)
      .in("status", cancel ? ["todo", "in_progress"] : ["cancelled"]);
  }
  revalidatePath("/admin/tasks");
  done(id);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Email the household a private link to read and sign. "Test" sends the same
 * email to you first; only a real send is recorded as their copy being given.
 * Once emailed, the wording is locked — what they open is what they sign.
 */
export async function emailAgreementForSigning(
  _prev: EmailActionState,
  form: FormData
): Promise<EmailActionState> {
  const s = await staffDb();
  if (!s) return { ok: false, error: "Staff only." };
  const id = str(form.get("id"));
  const email = str(form.get("email"))?.toLowerCase() ?? null;
  const test = str(form.get("mode")) === "test";
  if (!id) return { ok: false, error: "Missing agreement." };
  if (!email || !EMAIL_RE.test(email)) return { ok: false, error: "Enter their email address." };

  const { data: a } = await s.db
    .from("agreements")
    .select("id, kind, title, deadline, vehicle, given_on, outcome, cancelled_at, sign_token, units:unit_id(label, properties(name))")
    .eq("id", id)
    .maybeSingle<{
      id: string;
      kind: AgreementKind;
      title: string;
      deadline: string | null;
      vehicle: VehicleDetails;
      given_on: string | null;
      outcome: string | null;
      cancelled_at: string | null;
      sign_token: string | null;
      units: { label: string; properties: { name: string | null } | null } | null;
    }>();
  if (!a) return { ok: false, error: "Agreement not found." };
  if (a.cancelled_at || a.outcome) return { ok: false, error: "This agreement is closed." };

  let token = a.sign_token;
  if (!token) {
    token = randomBytes(32).toString("base64url");
    const { error } = await s.db.from("agreements").update({ sign_token: token }).eq("id", id).is("sign_token", null);
    if (error) return { ok: false, error: "Could not create the link. Please try again." };
  }

  const to = test ? s.user.email : email;
  if (!to) return { ok: false, error: "Your account has no email to test with." };
  const home = `${a.units?.properties?.name ?? ""} ${a.units?.label ?? ""}`.trim();
  const msg = signRequestEmail({
    kind: a.kind,
    title: a.title,
    home,
    deadline: a.deadline,
    vehicle: a.vehicle ?? {},
    url: signUrl(token),
  });
  const res = await sendNotification({
    to,
    subject: test ? `[Test — would go to ${email}] ${msg.subject}` : msg.subject,
    html: msg.html,
    replyTo: ownerReplyTo(),
    meta: { kind: test ? "agreement_sign_test" : "agreement_sign_request", refType: "agreement", refId: id },
  });
  if (!res.sent) return { ok: false, error: "Could not send. Please try again." };

  if (!test) {
    await s.db
      .from("agreements")
      .update({
        emailed_to: email,
        emailed_at: new Date().toISOString(),
        ...(a.given_on
          ? {}
          : { given_on: todayDenver(), given_method: "email", given_note: `to ${email}`, given_by: s.user.id }),
      })
      .eq("id", id);
  }
  done(id);
  return { ok: true, sentTo: to };
}
