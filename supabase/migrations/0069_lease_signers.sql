-- More than one tenant can sign a lease.
--
-- A lease carried a single resident_id and the portal refused a signature from
-- anyone else, so a two-tenant household could only ever have one of them sign
-- electronically — the other signed paper, and the record lived in two places.
-- Most households here have two names on the lease and some have three.
--
-- resident_id stays as the primary tenant, because billing, notices and the
-- rent board all key off it. This table says who must sign, and leases.signed_at
-- becomes "everyone has signed" rather than "the one signer has signed", which
-- keeps every existing reader correct.

create table if not exists public.lease_signers (
  id             uuid primary key default gen_random_uuid(),
  lease_id       uuid not null references public.leases(id) on delete cascade,
  profile_id     uuid not null references public.profiles(id) on delete cascade,
  signed_at      timestamptz,
  signature_name text,
  signature_ip   text,
  created_at     timestamptz not null default now(),
  unique (lease_id, profile_id)
);

create index if not exists lease_signers_lease_idx on public.lease_signers (lease_id);
create index if not exists lease_signers_profile_idx on public.lease_signers (profile_id);

alter table public.lease_signers enable row level security;

create policy "lease_signers: staff all"
  on public.lease_signers for all
  using (public.is_staff()) with check (public.is_staff());

create policy "lease_signers: resident reads own"
  on public.lease_signers for select
  using (profile_id = auth.uid());

-- A resident may only ever write their own row. The action still checks the
-- lease is awaiting signature; this is the floor under it.
create policy "lease_signers: resident signs own"
  on public.lease_signers for update
  using (profile_id = auth.uid()) with check (profile_id = auth.uid());

-- Every lease that already exists gets its current resident as the one signer,
-- carrying whatever signature it already holds, so nothing looks unsigned that
-- was signed.
insert into public.lease_signers (lease_id, profile_id, signed_at, signature_name, signature_ip)
select l.id, l.resident_id, l.signed_at, l.signature_name, l.signature_ip
from public.leases l
on conflict (lease_id, profile_id) do nothing;
