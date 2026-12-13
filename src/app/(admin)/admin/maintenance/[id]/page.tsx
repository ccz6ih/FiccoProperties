import Link from "next/link";
import { notFound } from "next/navigation";
import { Card } from "@/components/ui";
import { PageHeader, StatusPill } from "@/components/dashboard-ui";
import {
  MaintenanceStatusControl,
  MaintenancePriorityControl,
  MaintenanceAssigneeControl,
  MaintenanceMoveControl,
  type MoveUnitOpt,
} from "@/components/maintenance-controls";
import { MaintenanceCommentForm } from "@/components/maintenance-comment-form";
import { MaintenanceVendorPanel } from "@/components/maintenance-vendor-panel";
import { Avatar } from "@/components/avatar";
import {
  addMaintenanceComment,
  setMaintenanceAssignee,
} from "@/app/(admin)/admin/maintenance/actions";
import { formatDate, humanize } from "@/lib/format";
import { getUnitContact } from "@/lib/unit-contact";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { CONDITION_BUCKET } from "@/lib/unit-photos";
import type { SupabaseClient } from "@supabase/supabase-js";

type RequestRow = {
  id: string;
  title: string;
  description: string | null;
  category: string;
  priority: string;
  status: string;
  assigned_to: string | null;
  created_at: string;
  unit_id: string | null;
  units: { label: string; properties: { name: string | null } | null } | null;
  profiles: { full_name: string | null; email: string | null } | null;
};

type CommentRow = {
  id: string;
  body: string;
  internal: boolean;
  created_at: string;
  profiles: { full_name: string | null; email: string | null; avatar_url: string | null } | null;
};

type StaffRow = { id: string; full_name: string | null; email: string | null };

export default async function MaintenanceDetail({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  // maintenance_comments isn't in the generated types yet (added in 0004).
  const db = supabase as unknown as SupabaseClient;

  const { data: request } = await supabase
    .from("maintenance_requests")
    .select(
      "id, title, description, category, priority, status, assigned_to, created_at, unit_id, units(label, properties(name)), profiles!maintenance_requests_created_by_fkey(full_name, email)"
    )
    .eq("id", id)
    .maybeSingle()
    .returns<RequestRow>();

  if (!request) notFound();

  const contact = await getUnitContact(request.unit_id);

  const { data: comments } = await db
    .from("maintenance_comments")
    .select("id, body, internal, created_at, profiles(full_name, email, avatar_url)")
    .eq("request_id", id)
    .order("created_at", { ascending: true })
    .returns<CommentRow[]>();

  const { data: staff } = await supabase
    .from("profiles")
    .select("id, full_name, email")
    .in("role", ["owner", "admin"])
    .order("full_name", { ascending: true })
    .returns<StaffRow[]>();

  // Vendor assignment + work-order state (columns added in 0048).
  const [{ data: vendorState }, { data: vendorRows }] = await Promise.all([
    db
      .from("maintenance_requests")
      .select("vendor_id, work_order_sent_at, scheduled_for, scheduled_window")
      .eq("id", id)
      .maybeSingle<{
        vendor_id: string | null;
        work_order_sent_at: string | null;
        scheduled_for: string | null;
        scheduled_window: string | null;
      }>(),
    db
      .from("vendors")
      .select("id, name, trade, coi_expires_on")
      .eq("active", true)
      .order("name")
      .returns<{ id: string; name: string; trade: string | null; coi_expires_on: string | null }[]>(),
  ]);
  const vendorOpts = (vendorRows ?? []).map((v) => ({
    id: v.id,
    name: v.name,
    trade: v.trade,
    coiExpired: !!v.coi_expires_on && new Date(v.coi_expires_on) < new Date(),
  }));

  // Tenant-submitted photos, via signed URLs from the private bucket.
  const { data: photoRows } = await db
    .from("maintenance_photos")
    .select("path")
    .eq("request_id", id)
    .returns<{ path: string }[]>();
  const adminStorage = createAdminClient();
  const photoUrls: string[] = [];
  for (const p of photoRows ?? []) {
    const { data: signed } = await adminStorage.storage
      .from(CONDITION_BUCKET)
      .createSignedUrl(p.path, 3600);
    if (signed?.signedUrl) photoUrls.push(signed.signedUrl);
  }

  // Every home, so a request filed against the wrong one can be moved. All four
  // properties have a "Unit 16", which is how that happens in the first place.
  const { data: unitRows } = await db
    .from("units")
    .select("id, label, properties(name)")
    .order("label")
    .returns<{ id: string; label: string; properties: { name: string | null } | null }[]>();
  const moveUnits: MoveUnitOpt[] = (unitRows ?? []).map((u) => ({
    id: u.id,
    label: u.label,
    property: u.properties?.name ?? "Unassigned",
  }));

  const thread = comments ?? [];
  const staffList = staff ?? [];

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title={request.title}
        subtitle={`${request.units?.properties?.name ?? "Unassigned"}${
          request.units?.label ? ` · ${request.units.label}` : ""
        }`}
        action={
          <Link
            href="/admin/maintenance"
            className="text-sm font-medium text-pine hover:text-pine-dark"
          >
            ← Back to board
          </Link>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-6">
          {/* Who to call and where to go — the first thing you need and the
              thing that used to mean looking the resident up elsewhere. */}
          <Card className="p-5">
            <div className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-faint">
              Who lives here
            </div>
            <div className="font-display text-lg font-semibold text-ink">
              {contact.tenantName ?? "No tenancy on file"}
            </div>
            {contact.address && (
              <div className="mt-0.5 text-sm text-ink-soft">{contact.address}</div>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
              {contact.phone ? (
                <a
                  href={`tel:${contact.phone.replace(/[^0-9+]/g, "")}`}
                  className="font-medium text-pine hover:text-pine-dark"
                >
                  📞 {contact.phone}
                </a>
              ) : (
                <span className="text-ink-faint">No phone on file</span>
              )}
              {contact.emails.length > 0 ? (
                contact.emails.map((e) => (
                  <a
                    key={e}
                    href={`mailto:${e}`}
                    className="font-medium text-pine hover:text-pine-dark"
                  >
                    ✉ {e}
                  </a>
                ))
              ) : (
                <span className="text-ink-faint">No email on file</span>
              )}
              {request.unit_id && (
                <Link
                  href={`/admin/units/${request.unit_id}`}
                  className="text-ink-soft hover:text-ink"
                >
                  Open the home →
                </Link>
              )}
            </div>
          </Card>

          <Card className="space-y-4 p-6">
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink-faint">
              <span>{humanize(request.category)}</span>
              <span>·</span>
              <span>Reported {formatDate(request.created_at)}</span>
              {request.profiles && (
                <>
                  <span>·</span>
                  <span>by {request.profiles.full_name ?? request.profiles.email}</span>
                </>
              )}
            </div>
            {request.description ? (
              <p className="whitespace-pre-line text-sm text-ink-soft">
                {request.description}
              </p>
            ) : (
              <p className="text-sm text-ink-faint">No additional details provided.</p>
            )}
            {photoUrls.length > 0 && (
              <div className="flex gap-2 overflow-x-auto border-t border-clay pt-3">
                {photoUrls.map((url, i) => (
                  <a key={i} href={url} target="_blank" rel="noopener noreferrer" className="shrink-0">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={url} alt="Tenant photo" className="h-24 w-32 rounded-lg border border-clay object-cover" />
                  </a>
                ))}
              </div>
            )}
          </Card>

          <Card className="space-y-4 p-6">
            <h2 className="font-display text-lg font-semibold text-ink">Activity</h2>
            {thread.length > 0 ? (
              <ul className="space-y-3">
                {thread.map((c) => (
                  <li
                    key={c.id}
                    className={`rounded-xl border px-4 py-3 ${
                      c.internal
                        ? "border-[#e6d9b0] bg-[#f6edd6]/50"
                        : "border-clay bg-white/70"
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 text-sm font-medium text-ink">
                        <Avatar
                          size="sm"
                          name={c.profiles?.full_name ?? c.profiles?.email}
                          url={c.profiles?.avatar_url}
                        />
                        {c.profiles?.full_name ?? c.profiles?.email ?? "Unknown"}
                      </span>
                      <div className="flex items-center gap-2">
                        {c.internal && <StatusPill value="internal" />}
                        <span className="text-xs text-ink-faint">
                          {formatDate(c.created_at)}
                        </span>
                      </div>
                    </div>
                    <p className="whitespace-pre-line text-sm text-ink-soft">{c.body}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink-faint">No comments yet.</p>
            )}
            <MaintenanceCommentForm
              requestId={request.id}
              action={addMaintenanceComment}
              allowInternal
            />
          </Card>
        </div>

        <Card className="h-fit space-y-5 p-6">
          <div className="space-y-1.5">
            <span className="text-xs font-medium uppercase tracking-wide text-ink-faint">
              Status
            </span>
            <MaintenanceStatusControl id={request.id} status={request.status} />
          </div>
          <div className="space-y-1.5">
            <span className="text-xs font-medium uppercase tracking-wide text-ink-faint">
              Priority
            </span>
            <MaintenancePriorityControl id={request.id} priority={request.priority} />
          </div>
          <div className="space-y-1.5">
            <span className="text-xs font-medium uppercase tracking-wide text-ink-faint">
              Assigned to
            </span>
            <MaintenanceAssigneeControl
              id={request.id}
              assignedTo={request.assigned_to}
              staff={staffList}
            />
            {user && request.assigned_to !== user.id && (
              <form action={setMaintenanceAssignee} className="pt-1">
                <input type="hidden" name="id" value={request.id} />
                <input type="hidden" name="assigned_to" value={user.id} />
                <button
                  type="submit"
                  className="inline-flex h-9 items-center rounded-full bg-pine px-4 text-xs font-medium text-cream transition-colors hover:bg-pine-dark"
                >
                  Assign to me
                </button>
              </form>
            )}
            {user && request.assigned_to === user.id && (
              <p className="pt-1 text-xs font-medium text-pine-dark">✓ Assigned to you</p>
            )}
          </div>

          <div className="border-t border-clay pt-4">
            <MaintenanceMoveControl
              id={request.id}
              currentUnitId={request.unit_id}
              units={moveUnits}
              workOrderSentAt={vendorState?.work_order_sent_at ?? null}
            />
          </div>

          <div className="border-t border-clay pt-4">
            <MaintenanceVendorPanel
              requestId={request.id}
              vendorId={vendorState?.vendor_id ?? null}
              vendors={vendorOpts}
              workOrderSentAt={vendorState?.work_order_sent_at ?? null}
              scheduledFor={vendorState?.scheduled_for ?? null}
              scheduledWindow={vendorState?.scheduled_window ?? null}
            />
          </div>
        </Card>
      </div>
    </div>
  );
}
