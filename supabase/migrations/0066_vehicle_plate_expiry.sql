-- =============================================================================
-- Ficco Properties — 0066 when does the tag run out
-- The hard half of the parking problem is not a missing plate, it is an
-- expired one — and a temporary tag that is lawful today is not lawful in
-- three weeks. Without a date the office is back to remembering, which is the
-- thing that let one car sit unmoved for a month in the first place.
--
-- One nullable date, so a vehicle can say when its tag runs out and the
-- roll-up can show the office what is about to lapse instead of what already
-- has.
-- =============================================================================

alter table public.vehicles
  add column if not exists plate_expires date;

comment on column public.vehicles.plate_expires is
  'When the plate or temporary tag expires. Null = unknown, which is its own flag.';
