import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendNotification } from "@/lib/email";
import { communityNoteEmail } from "@/lib/community-email";
import {
  PARKING_BODY,
  PARKING_EFFECTIVE,
  PARKING_PROPERTY_ID,
  PARKING_SEND_ON,
  PARKING_TITLE,
} from "@/lib/parking-announcement";

export const dynamic = "force-dynamic";

const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || "https://38thaveproperties.com").replace(/\/$/, "");
const KIND = "parking_announcement";

/**
 * The Villa Victoria parking announcement, sent once on its morning.
 *
 * A one-off rather than a recurring job: the cron fires daily at 7am Mountain
 * and this route does nothing on every other day. Two guards stand between it
 * and a duplicate send, because thirteen residents cannot be un-emailed —
 * the date must match, and report_log must have no record of it.
 *
 * Auth matches the other cron routes: CRON_SECRET as a Bearer token or ?key=.
 * ?dry=1 reports who would receive it without sending anything.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization");
  const authed =
    !!secret && (auth === `Bearer ${secret}` || url.searchParams.get("key") === secret);
  if (!authed) return NextResponse.json({ ok: false }, { status: 401 });

  const dry = url.searchParams.get("dry") === "1";
  const force = url.searchParams.get("force") === "1";
  const todayIso = new Date().toISOString().slice(0, 10);
  const db = createAdminClient() as unknown as SupabaseClient;

  // Guard 1 — the right morning. Sends on or after the target date so a
  // missed cron still goes out the next day rather than never.
  if (!force && todayIso < PARKING_SEND_ON) {
    return NextResponse.json({ ok: true, skipped: `not yet — sends ${PARKING_SEND_ON}` });
  }

  // Guard 2 — never twice.
  if (!force) {
    const { data: already } = await db
      .from("report_log")
      .select("sent_on")
      .eq("kind", KIND)
      .limit(1)
      .maybeSingle<{ sent_on: string }>();
    if (already) {
      return NextResponse.json({ ok: true, skipped: `already sent ${already.sent_on}` });
    }
  }

  // --- who it goes to: the same reach as posting it from the admin screen ---
  const { data: occ } = await db
    .from("unit_occupancy")
    .select("unit_id, occupant_profile_id, tenant_email, tenant_name, units(property_id)")
    .returns<{
      unit_id: string;
      occupant_profile_id: string | null;
      tenant_email: string | null;
      tenant_name: string | null;
      units: { property_id: string | null } | null;
    }[]>();

  const inScope = (occ ?? []).filter((o) => o.units?.property_id === PARKING_PROPERTY_ID);
  const unitIds = inScope.map((o) => o.unit_id);

  const { data: members } = unitIds.length
    ? await db
        .from("unit_occupants")
        .select("profiles:profile_id(full_name, email)")
        .in("unit_id", unitIds)
        .returns<{ profiles: { full_name: string | null; email: string | null } | null }[]>()
    : { data: [] as { profiles: { full_name: string | null; email: string | null } | null }[] };

  const profileIds = inScope.map((o) => o.occupant_profile_id).filter((v): v is string => !!v);
  const { data: linked } = profileIds.length
    ? await db
        .from("profiles")
        .select("full_name, email")
        .in("id", profileIds)
        .returns<{ full_name: string | null; email: string | null }[]>()
    : { data: [] as { full_name: string | null; email: string | null }[] };

  const firstName = (n: string | null) => n?.trim().split(/\s+/)[0] || "there";
  const recipients = new Map<string, string>();
  for (const p of linked ?? []) if (p.email) recipients.set(p.email.toLowerCase(), firstName(p.full_name));
  for (const m of members ?? [])
    if (m.profiles?.email) recipients.set(m.profiles.email.toLowerCase(), firstName(m.profiles.full_name));
  for (const o of inScope)
    if (o.tenant_email && !recipients.has(o.tenant_email.toLowerCase()))
      recipients.set(o.tenant_email.toLowerCase(), firstName(o.tenant_name));

  if (dry) {
    return NextResponse.json({ ok: true, dry: true, wouldSend: [...recipients.keys()] });
  }
  if (recipients.size === 0) {
    return NextResponse.json({ ok: false, error: "no recipients" }, { status: 500 });
  }

  // --- post it to the portal and the announcements log, before sending, so
  // --- a part-way failure still leaves a record of what went out.
  const { data: owner } = await db
    .from("profiles")
    .select("id")
    .eq("role", "owner")
    .limit(1)
    .maybeSingle<{ id: string }>();

  await db.from("announcements").insert({
    title: PARKING_TITLE,
    body: PARKING_BODY,
    property_ids: [PARKING_PROPERTY_ID],
    expires_on: PARKING_EFFECTIVE,
    created_by: owner?.id ?? null,
  });

  let emailed = 0;
  const failed: string[] = [];
  for (const [email, name] of recipients) {
    const html = communityNoteEmail({
      firstName: name,
      heading: PARKING_TITLE,
      body: PARKING_BODY,
      appUrl: APP_URL,
      ctaPath: "/portal/parking",
      ctaLabel: "Add my vehicles →",
    });
    const res = await sendNotification({
      to: email,
      subject: `📣 ${PARKING_TITLE}`,
      html,
      meta: { kind: "announcement" },
    });
    if (res.sent) emailed++;
    else failed.push(email);
  }

  // Logged once anyone received it: a single bad address must not make the
  // run look failed and send to everybody again tomorrow.
  if (emailed > 0) await db.from("report_log").upsert({ kind: KIND, sent_on: todayIso });

  return NextResponse.json({ ok: emailed > 0, emailed, failed });
}
