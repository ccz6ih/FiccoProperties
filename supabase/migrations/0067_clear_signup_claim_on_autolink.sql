-- =============================================================================
-- 38th Ave Properties — 0067 an answered signup claim stops asking
--
-- Two triggers disagreed about what a signup means, and the daily digest got
-- caught in the middle.
--
-- 0042 records signup_unit_id — the home a new resident SAYS they rent — and
-- deliberately does not act on it, so that nobody can claim a home that is not
-- theirs. Clearing it is how staff say "confirmed". The digest counts every
-- profile that still carries one as a signup waiting to be matched.
--
-- 0022/0027 link an account to a tenancy automatically when its email matches
-- a tenant_email already on that tenancy. That is stronger evidence than the
-- claim: staff typed that address against that home themselves. But the
-- trigger never cleared the claim, so the digest went on reporting a signup
-- that was already matched, while the residents list had nothing to show —
-- its "No home linked" filter looks at whether they have a home, and they do.
--
-- So: when the automatic link lands on the very unit that was claimed, the
-- claim is answered and gets cleared. A claim for a DIFFERENT unit is left
-- standing, because that is a real discrepancy and a person should see it.
--
-- The automatic link also never wrote unit_occupants, which 0039 made the
-- source of truth for household access. 0039 backfilled the rows that existed
-- then; everyone auto-linked since has been missing from their own household.
-- Both the trigger and a backfill below fix that.
-- =============================================================================
create or replace function public.link_occupancy_to_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_phone text;
  v_name  text;
  v_unit  uuid;
begin
  if new.email is null then
    return new;
  end if;

  -- The tenancy this account is about to be linked to.
  select tenant_phone, tenant_name, unit_id
    into v_phone, v_name, v_unit
    from public.unit_occupancy
    where occupant_profile_id is null
      and tenant_email is not null
      and lower(tenant_email) = lower(new.email)
    limit 1;

  update public.unit_occupancy
    set occupant_profile_id = new.id
    where occupant_profile_id is null
      and tenant_email is not null
      and lower(tenant_email) = lower(new.email);

  -- Backfill the account's blank contact fields from the tenancy.
  if v_phone is not null or v_name is not null then
    update public.profiles
      set phone     = coalesce(phone, v_phone),
          full_name = coalesce(full_name, v_name)
      where id = new.id
        and (phone is null or full_name is null);
  end if;

  if v_unit is not null then
    -- Household access, the same row the admin "match to this home" action
    -- writes. Without it the account is linked but not in its own household.
    insert into public.unit_occupants (unit_id, profile_id, is_primary)
    values (v_unit, new.id, true)
    on conflict (unit_id, profile_id) do nothing;

    -- The claim is answered only if it pointed at this same home.
    update public.profiles
      set signup_unit_id = null
      where id = new.id
        and signup_unit_id = v_unit;
  end if;

  return new;
end;
$$;

-- These two statements only touch rows the old trigger left half-finished:
-- an account linked to a tenancy but absent from its household, and a claim
-- that the link already answered. Neither can affect a claim for a home the
-- account is not linked to — those stay, to be confirmed by hand.
insert into public.unit_occupants (unit_id, profile_id, is_primary)
select unit_id, occupant_profile_id, true
  from public.unit_occupancy
 where occupant_profile_id is not null
on conflict (unit_id, profile_id) do nothing;

update public.profiles p
   set signup_unit_id = null
  from public.unit_occupancy o
 where o.occupant_profile_id = p.id
   and p.signup_unit_id = o.unit_id;
