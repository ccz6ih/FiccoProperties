-- =============================================================================
-- Ficco Properties — 0065 a registered vehicle belongs to a HOME
-- Vehicles hung off a profile, so a car could only be recorded for someone who
-- had signed into the portal. At Villa Victoria that is 10 of 28 homes, which
-- makes a parking count per unit impossible and makes any enforcement look
-- selective — the record would only ever cover the residents who happened to
-- have an account.
--
-- Hang the vehicle off the unit instead, keep profile_id as "who registered
-- it" (now optional, so the office can enter a car for a resident who has no
-- account), and let a household see and manage the whole home's vehicles.
-- =============================================================================

alter table public.vehicles
  add column if not exists unit_id  uuid references public.units (id)    on delete set null,
  add column if not exists added_by uuid references public.profiles (id) on delete set null;

-- A vehicle the office enters has no resident profile behind it.
alter table public.vehicles alter column profile_id drop not null;

create index if not exists vehicles_unit_idx on public.vehicles (unit_id);

-- Point the handful of existing rows at their owner's current home, the same
-- way the app resolves it: co-tenant membership first, legacy occupancy after.
update public.vehicles v
set unit_id = (
  select coalesce(
    (select uo.unit_id
       from public.unit_occupants uo
      where uo.profile_id = v.profile_id
      order by uo.is_primary desc nulls last
      limit 1),
    (select o.unit_id
       from public.unit_occupancy o
      where o.occupant_profile_id = v.profile_id
      limit 1)
  )
)
where v.unit_id is null
  and v.profile_id is not null;

-- --- policies ---------------------------------------------------------------
-- Replaces the owner-only policy: a lease is a household, so either name on it
-- can keep the home's parking record straight rather than each person seeing
-- only the car they typed in themselves.
drop policy if exists "vehicles: owner manages own" on public.vehicles;
drop policy if exists "vehicles: staff read"        on public.vehicles;

create policy "vehicles: household reads home"
  on public.vehicles for select
  using (
    profile_id = auth.uid()
    or (unit_id is not null and public.occupies_unit(unit_id, now()))
  );

create policy "vehicles: resident registers own"
  on public.vehicles for insert
  with check (
    profile_id = auth.uid()
    and (unit_id is null or public.occupies_unit(unit_id, now()))
  );

create policy "vehicles: household updates home"
  on public.vehicles for update
  using (
    profile_id = auth.uid()
    or (unit_id is not null and public.occupies_unit(unit_id, now()))
  );

create policy "vehicles: household removes home"
  on public.vehicles for delete
  using (
    profile_id = auth.uid()
    or (unit_id is not null and public.occupies_unit(unit_id, now()))
  );

-- The office records vehicles for the homes that have no portal account.
create policy "vehicles: staff manage"
  on public.vehicles for all
  using (public.is_staff())
  with check (public.is_staff());
