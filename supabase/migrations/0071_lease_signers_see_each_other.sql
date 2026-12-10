-- A signer may see everyone else named on the same lease.
--
-- "resident reads own" alone meant a co-signer could load the lease but saw a
-- signatory list containing only themselves, so the portal could not tell them
-- who it was still waiting for.
--
-- is_lease_signer is security definer, so this does not recurse through this
-- table's own policies.
--
-- Verified against the live database inside a rolled-back transaction: a
-- co-signer reads the lease and sees both signatories; the same account with
-- no signer row reads nothing.
create policy "lease_signers: co-signers see each other"
  on public.lease_signers for select
  using (public.is_lease_signer(lease_id));
