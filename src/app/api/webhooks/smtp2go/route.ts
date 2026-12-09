import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { todayDenver } from "@/lib/dates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Delivery reporting from SMTP2GO.
 *
 * Moving off Resend cost us the answer to "did it actually arrive?". Over plain
 * SMTP the server accepts a message and the conversation ends, so every send
 * was recorded as `handed_off` and nothing more — which looks fine right up
 * until sixteen households are told their hot water is being fixed and nobody
 * can confirm a single one received it.
 *
 * This endpoint had been live and returning 200 for five weeks while applying
 * nothing, because it looked for `message_id` and SMTP2GO's email events carry
 * `message-id` with a hyphen (`message_id` is its SMS payload). Every event was
 * dropped by a `continue`, and because nothing recorded what arrived, "SMTP2GO
 * isn't calling us" and "SMTP2GO is calling us and we're binning it" looked
 * exactly the same from here. Hence the field aliases, the fallback match on
 * recipient + subject, the daily heartbeat, and a response that says what it
 * actually did.
 *
 * Set it up: SMTP2GO → Settings → Webhooks → Manage Webhooks
 *   URL          https://www.38thaveproperties.com/api/webhooks/smtp2go
 *   Output type  JSON
 *   Events       delivered, bounce, spam, reject
 *   Header       Authorization: Bearer <SMTP2GO_WEBHOOK_SECRET>
 */

// SMTP2GO's email events, lowercase as they appear in the payload. `processed`
// means accepted by them, not delivered. `resubscribe` is deliberately absent:
// it says nothing about this message's delivery.
const STATUS_BY_EVENT: Record<string, string> = {
  processed: "sent",
  delivered: "delivered",
  open: "opened",
  click: "opened",
  bounce: "bounced",
  spam: "complained",
  unsubscribe: "complained",
  reject: "failed",
};

// Ranked so a late event can never downgrade a stronger one — an "open" that
// arrives after a "bounce" must not make a failure look like a success.
const RANK: Record<string, number> = {
  handed_off: 1,
  sent: 1,
  delivered: 2,
  opened: 3,
  bounced: 4,
  complained: 4,
  failed: 4,
};

/**
 * SMTP2GO does not sign its payloads, so there is no HMAC to check. The only
 * protection available is a shared secret on an Authorization header, which is
 * why the comparison is still constant-time: the header is the whole lock.
 */
function authorised(req: Request): boolean {
  const secret = process.env.SMTP2GO_WEBHOOK_SECRET;
  if (!secret) return true; // not configured yet — accept, so setup can be tested
  const given = req.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  if (given.length !== expected.length) return false;
  try {
    return timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  } catch {
    return false;
  }
}

/** A single event, read loosely — field names differ across their payloads. */
type Event = Record<string, unknown>;

const str = (v: unknown): string | null => {
  if (typeof v === "string" && v.trim()) return v.trim();
  if (typeof v === "number") return String(v);
  return null;
};

/** First present value among several candidate keys. */
function pick(e: Event, ...keys: string[]): string | null {
  for (const k of keys) {
    const v = str(e[k]);
    if (v) return v;
  }
  return null;
}

/**
 * The payload, whichever way the webhook's "Output type" is set. Form-encoded
 * is a per-webhook choice in their dashboard, and getting it wrong shouldn't
 * mean five more weeks of silence.
 */
async function readEvents(req: Request): Promise<Event[] | null> {
  const type = (req.headers.get("content-type") ?? "").toLowerCase();
  try {
    if (type.includes("json")) {
      const body = (await req.json()) as Event | Event[];
      return Array.isArray(body) ? body : [body];
    }
    if (type.includes("form")) {
      const form = await req.formData();
      const one: Event = {};
      for (const [k, v] of form.entries()) one[k] = typeof v === "string" ? v : String(v);
      return [one];
    }
    // No usable content-type: try JSON, then form.
    const text = await req.text();
    if (!text) return null;
    try {
      const body = JSON.parse(text) as Event | Event[];
      return Array.isArray(body) ? body : [body];
    } catch {
      const one: Event = {};
      for (const [k, v] of new URLSearchParams(text).entries()) one[k] = v;
      return [one];
    }
  } catch {
    return null;
  }
}

export async function POST(req: Request) {
  if (!authorised(req)) {
    return NextResponse.json({ ok: false, error: "Unauthorised" }, { status: 401 });
  }

  const events = await readEvents(req);
  if (!events) {
    return NextResponse.json({ ok: false, error: "Bad payload" }, { status: 400 });
  }

  const db = createAdminClient() as unknown as SupabaseClient;

  // Heartbeat: proof that SMTP2GO reached us today, regardless of whether any
  // event matched. This is the thing whose absence was unanswerable before.
  try {
    await db
      .from("report_log")
      .upsert({ kind: "smtp2go_webhook_seen", sent_on: todayDenver() }, { onConflict: "kind,sent_on" });
  } catch {
    /* the heartbeat must never cost us an event */
  }

  let applied = 0;
  let matched = 0;
  const unmatched: Array<{ event: string | null; id: string | null; rcpt: string | null }> = [];

  for (const e of events) {
    const eventName = pick(e, "event", "Event");
    const status = eventName ? STATUS_BY_EVENT[eventName.toLowerCase()] : undefined;

    // The sender's own Message-ID, as we set it on the way out. SMTP2GO's email
    // events use the hyphenated name; `message_id` belongs to its SMS events
    // and `email_id` is its internal id, which we never stored.
    const senderId = pick(e, "message-id", "message_id", "messageId", "Message-Id");
    const theirId = pick(e, "email_id", "emailId");
    const rcpt = pick(e, "rcpt", "recipients", "recipient", "email");
    const subject = pick(e, "subject");

    if (!status) {
      unmatched.push({ event: eventName, id: senderId ?? theirId, rcpt });
      continue;
    }

    type Row = { message_id: string; status: string; subject: string };
    let row: Row | null = null;

    // 1. By the Message-ID we sent. It travels with angle brackets and they may
    //    report it either way, so try both shapes.
    if (senderId) {
      const bare = senderId.replace(/^<|>$/g, "");
      const { data } = await db
        .from("email_log")
        .select("message_id, status, subject")
        .in("message_id", [senderId, `<${bare}>`, bare])
        .limit(1)
        .maybeSingle<Row>();
      row = data ?? null;
    }

    // 2. By their own id, in case a future send records it.
    if (!row && theirId) {
      const { data } = await db
        .from("email_log")
        .select("message_id, status, subject")
        .eq("message_id", theirId)
        .limit(1)
        .maybeSingle<Row>();
      row = data ?? null;
    }

    // 3. Recipient AND subject, most recent first. An id format we don't
    //    recognise shouldn't throw the event away — the same address and the
    //    same subject inside a fortnight is the same message.
    if (!row && rcpt && subject) {
      const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
      const { data } = await db
        .from("email_log")
        .select("message_id, status, subject")
        .eq("to_email", rcpt)
        .ilike("subject", `${subject.replace(/[%_]/g, "\\$&")}%`)
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle<Row>();
      row = data ?? null;
    }

    if (!row) {
      unmatched.push({ event: eventName, id: senderId ?? theirId, rcpt });
      continue;
    }
    matched += 1;

    if ((RANK[status] ?? 0) < (RANK[row.status] ?? 0)) continue;

    // There is no column for a failure reason — the existing convention puts
    // it on the end of the subject, where the email log already reads it.
    // SMTP2GO calls it `message`; `bounce` says hard or soft.
    const reason = pick(e, "message", "reason", "bounce_reason");
    const hardSoft = pick(e, "bounce");
    const host = pick(e, "host");
    const detail = [reason, hardSoft ? `${hardSoft} bounce` : null, host]
      .filter(Boolean)
      .join(" · ");

    const failed = status === "bounced" || status === "failed";
    const subjectOut =
      failed && detail && !row.subject.includes(" — FAILED:")
        ? `${row.subject} — FAILED: ${detail}`
        : row.subject;

    await db
      .from("email_log")
      .update({ status, last_event_at: new Date().toISOString(), subject: subjectOut })
      .eq("message_id", row.message_id);
    applied += 1;
  }

  // Say what happened. A silent 200 is what hid this for five weeks.
  return NextResponse.json({
    ok: true,
    received: events.length,
    matched,
    applied,
    unmatched: unmatched.slice(0, 10),
  });
}

/**
 * Is anything reaching us? GET is a read-only health check so the setup can be
 * confirmed from a browser without sending a test email.
 */
export async function GET() {
  const db = createAdminClient() as unknown as SupabaseClient;

  const { data: seen } = await db
    .from("report_log")
    .select("sent_on, created_at")
    .eq("kind", "smtp2go_webhook_seen")
    .order("sent_on", { ascending: false })
    .limit(1)
    .maybeSingle<{ sent_on: string; created_at: string }>();

  const { count: stuck } = await db
    .from("email_log")
    .select("message_id", { count: "exact", head: true })
    .eq("status", "handed_off");

  return NextResponse.json({
    ok: true,
    secretConfigured: !!process.env.SMTP2GO_WEBHOOK_SECRET,
    lastEventReceived: seen?.sent_on ?? null,
    everReceived: !!seen,
    emailsAwaitingConfirmation: stuck ?? 0,
  });
}
