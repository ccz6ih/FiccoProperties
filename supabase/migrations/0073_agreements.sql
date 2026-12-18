-- Written agreements: a promise made at the door ("the plates go on by the
-- 22nd"), put on paper, signed by both sides, and checked on the day.
--
-- A notice is a demand; this is the opposite — something both sides agreed to.
-- It needed its own record because the follow-through is the point: who signed
-- and how, when their copy was handed over, and what actually happened on the
-- deadline. Without that last part a verbal agreement and a written one fail
-- the same way: the date passes and nobody remembers to look.
--
-- The wording is stored on the row, not rebuilt from a template, so what was
-- signed stays exactly what was signed even if the template changes later.

create table if not exists public.agreements (
  id               uuid primary key default gen_random_uuid(),
  unit_id          uuid not null references public.units (id) on delete cascade,
  kind             text not null default 'general'
                     check (kind in ('vehicle_plates', 'general')),
  title            text not null,
  intro            text,
  terms            text[] not null default '{}',
  deadline         date,
  -- The calendar date printed on the paper (Mountain Time, set by the app).
  prepared_on      date not null default current_date,

  -- Vehicle agreements: which car, and the blanks printed on the form
  -- ({make, model, year, color, vin_last6, plate, owner}).
  vehicle_id       uuid references public.vehicles (id) on delete set null,
  vehicle          jsonb not null default '{}'::jsonb,

  -- The task that brings this back on the deadline.
  task_id          uuid references public.tasks (id) on delete set null,

  -- Management's signature: typed name, typed by the signer, timestamped.
  landlord_signed_name text,
  landlord_signed_at   timestamptz,
  landlord_signed_by   uuid references public.profiles (id) on delete set null,
  landlord_attestation text,

  -- Their copy: when and how it reached them.
  given_on         date,
  given_method     text check (given_method in ('hand', 'door', 'mail', 'other')),
  given_note       text,
  given_by         uuid references public.profiles (id) on delete set null,

  -- The photo or scan of the paper they signed, if that's how they signed.
  signed_doc_id    uuid references public.lease_documents (id) on delete set null,

  -- What happened on the day.
  outcome          text check (outcome in ('complied', 'removed', 'not_done')),
  outcome_on       date,
  outcome_note     text,
  outcome_by       uuid references public.profiles (id) on delete set null,

  cancelled_at     timestamptz,
  created_by       uuid references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now()
);

create index if not exists agreements_unit_idx on public.agreements (unit_id);
create index if not exists agreements_open_idx
  on public.agreements (deadline)
  where outcome is null and cancelled_at is null;

-- One row per person who signed, however they signed. Kept apart from the
-- agreement so two residents (and a vehicle owner who doesn't live here) can
-- each sign at different times without overwriting one another.
create table if not exists public.agreement_signatures (
  id             uuid primary key default gen_random_uuid(),
  agreement_id   uuid not null references public.agreements (id) on delete cascade,
  role           text not null default 'resident' check (role in ('resident', 'owner')),
  signed_name    text not null,
  -- 'device': signed on staff's phone or tablet, in person.
  -- 'paper':  signed the printed copy; staff recorded it here.
  method         text not null check (method in ('device', 'paper')),
  signed_on      date not null,
  signed_at      timestamptz,
  -- Drawn signature (PNG data URL), device signatures only.
  signature_png  text,
  attestation    text,
  ip             text,
  ua             text,
  recorded_by    uuid references public.profiles (id) on delete set null,
  created_at     timestamptz not null default now()
);

create index if not exists agreement_signatures_agreement_idx
  on public.agreement_signatures (agreement_id);

alter table public.agreements enable row level security;
alter table public.agreement_signatures enable row level security;

-- Staff only for now. Residents get their copy on paper; a portal view can be
-- added when the household has an account.
drop policy if exists "agreements: staff all" on public.agreements;
create policy "agreements: staff all" on public.agreements
  for all using (is_staff()) with check (is_staff());

drop policy if exists "agreement_signatures: staff all" on public.agreement_signatures;
create policy "agreement_signatures: staff all" on public.agreement_signatures
  for all using (is_staff()) with check (is_staff());
