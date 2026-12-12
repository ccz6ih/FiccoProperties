-- A dated record of every vehicle that was tagged, and what happened next.
--
-- The enforcement problem has never been the paper; it has been that the paper
-- leaves no trace. A tenant who says "nobody ever told me" is answered by a row
-- here with a plate, a date, a time and a reason — not by a recollection.
--
-- This deliberately does NOT reference public.vehicles. The vehicles table is
-- the registration list, and the whole point of a tag is that the car is not on
-- it. unit_id is nullable for the same reason: at the moment of tagging you
-- often know the plate and not the household.

create table if not exists public.vehicle_tags (
  id uuid primary key default gen_random_uuid(),
  property_id uuid references public.properties(id) on delete set null,
  unit_id uuid references public.units(id) on delete set null,
  plate text,
  plate_state text,
  -- "2011 silver Honda Civic", free text — described as seen.
  description text,
  -- expired_plate | no_plate | inoperable | over_limit | unregistered | fire_lane
  reasons text[] not null default '{}',
  -- When the tag physically went on the glass, and when the deadline on it runs
  -- out. Both are instants, not dates: a 24-hour notice is meaningless without
  -- the time of day, and that is exactly the detail that gets disputed.
  placed_at timestamptz not null default now(),
  deadline_at timestamptz not null,
  placed_by uuid references public.profiles(id) on delete set null,
  -- Filled in on the follow-up walk. Left null until then, so an un-checked tag
  -- is visibly un-checked rather than silently assumed to have worked.
  outcome text check (outcome in ('complied', 'removed', 'towed', 'still_there')),
  outcome_at timestamptz,
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists vehicle_tags_property_placed_idx
  on public.vehicle_tags (property_id, placed_at desc);
create index if not exists vehicle_tags_unit_idx
  on public.vehicle_tags (unit_id);
-- Finding "have we tagged this plate before?" is the question that turns a
-- one-off into a documented repeat, so it gets its own index.
create index if not exists vehicle_tags_plate_idx
  on public.vehicle_tags (upper(plate));

alter table public.vehicle_tags enable row level security;

-- Staff only. A tag is management's record of its own enforcement; residents
-- see the physical tag and any notice served on them, not this log.
drop policy if exists "vehicle_tags: staff all" on public.vehicle_tags;
create policy "vehicle_tags: staff all" on public.vehicle_tags
  for all using (is_staff()) with check (is_staff());
