/**
 * Who has to sign a lease, and whether they all have.
 *
 * A lease used to carry one signer, so "signed" and "this person signed" were
 * the same question. With two names on most of these leases they are not, and
 * the difference matters: a lease is not in force until everyone named on it
 * has signed, so activation waits for the last signature rather than the first.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export type LeaseSigner = {
  id: string;
  lease_id: string;
  profile_id: string;
  signed_at: string | null;
  signature_name: string | null;
  profiles: { full_name: string | null; email: string | null } | null;
};

/** Everyone who must sign this lease, primary tenant first where known. */
export async function getLeaseSigners(
  db: SupabaseClient,
  leaseId: string
): Promise<LeaseSigner[]> {
  const { data } = await db
    .from("lease_signers")
    .select("id, lease_id, profile_id, signed_at, signature_name, profiles:profile_id(full_name, email)")
    .eq("lease_id", leaseId)
    .order("created_at", { ascending: true })
    .returns<LeaseSigner[]>();
  return data ?? [];
}

export function allHaveSigned(signers: LeaseSigner[]): boolean {
  return signers.length > 0 && signers.every((s) => !!s.signed_at);
}

export function outstandingSigners(signers: LeaseSigner[]): LeaseSigner[] {
  return signers.filter((s) => !s.signed_at);
}

/** "Sarah Moritz and Emilio Bugarin", for a sentence. */
export function signerNames(signers: LeaseSigner[]): string {
  const names = signers
    .map((s) => s.signature_name || s.profiles?.full_name || s.profiles?.email)
    .filter((n): n is string => !!n);
  if (names.length === 0) return "";
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * Make sure a lease has at least one signer row.
 *
 * Leases created before co-signing existed have one from the backfill, but a
 * lease created by any path that writes the table directly might not, and a
 * lease nobody can sign is worse than one signed by the wrong person.
 */
export async function ensurePrimarySigner(
  db: SupabaseClient,
  leaseId: string,
  residentId: string
): Promise<void> {
  await db
    .from("lease_signers")
    .upsert({ lease_id: leaseId, profile_id: residentId }, { onConflict: "lease_id,profile_id" });
}
