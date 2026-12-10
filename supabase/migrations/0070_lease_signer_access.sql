-- Let a co-signer reach the lease they are being asked to sign, and stop the
-- signing audit trail from being silently rejected.
--
-- Before this, every policy on leases and lease_events keyed off the single
-- leases.resident_id, so a second signer could not even SELECT the lease — the
-- portal would have shown them nothing to sign.
--
-- These are added ALONGSIDE the existing policies, not in place of them.
-- Permissive policies for the same command are OR'd together, so this widens
-- access without disturbing the paths that already work.

create or replace function public.is_lease_signer(p_lease uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.lease_signers s
    where s.lease_id = p_lease and s.profile_id = auth.uid()
  );
$$;

revoke execute on function public.is_lease_signer(uuid) from public;
grant execute on function public.is_lease_signer(uuid) to authenticated;

create policy "leases: signer reads"
  on public.leases for select
  using (public.is_lease_signer(id));

create policy "leases: signer e-signs"
  on public.leases for update
  using (public.is_lease_signer(id) and status = 'pending_signature')
  with check (public.is_lease_signer(id) and status = 'active');

create policy "lease_events: signer reads"
  on public.lease_events for select
  using (public.is_lease_signer(lease_id));

-- The signing form writes the signature AND one initial per acknowledgement in
-- a single insert. The original policy allowed type = 'signed' only, so the
-- whole statement was rejected: no initials were ever stored, and the signed
-- event went down with them. Three of the five signed leases carry no event at
-- all as a result.
create policy "lease_events: signer writes"
  on public.lease_events for insert
  with check (
    actor_id = auth.uid()
    and type in ('signed', 'initial')
    and public.is_lease_signer(lease_id)
  );
