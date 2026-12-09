-- Tell printing, emailing a copy, and SERVING apart from one another.
--
-- Until now a notice recorded only served_at / served_method / served_email, and
-- served_email was written by two different actions: marking a notice served,
-- and emailing the tenant a courtesy copy of a draft. So a row carrying an
-- address proved nothing about whether anything had been served, and printing —
-- the step that actually matters, because in Colorado a demand is served by
-- handing it over or posting it on the door — was recorded nowhere at all.
--
-- cure_days is here so the cure date can be computed from the day the paper is
-- PRINTED rather than the day the draft was built. A demand that grants fewer
-- days than the statute requires is defective, and the tenant's own answer form
-- has a pre-printed box for exactly that defence.

alter table public.notices
  add column if not exists printed_at      timestamptz,
  add column if not exists cure_days       integer,
  add column if not exists copy_emailed_at timestamptz,
  add column if not exists copy_emailed_to text,
  add column if not exists auto_created    boolean not null default false;

comment on column public.notices.printed_at is
  'When the official form was last generated for printing. The cure date on the paper is counted from this day.';
comment on column public.notices.cure_days is
  'Days to cure this notice grants (10 for a residential pay-or-quit). Used to re-date the paper at print time.';
comment on column public.notices.copy_emailed_at is
  'A courtesy copy was emailed. NOT service — service is served_at + served_method.';
comment on column public.notices.served_email is
  'Address a SERVED notice was emailed to. Never set on an unserved notice.';

-- Backfill the cure period for notices that already exist, by type.
update public.notices
   set cure_days = case type
                     when 'pay_or_quit'     then 10
                     when 'lease_violation' then 10
                     when 'no_fault_late'   then 90
                     else null
                   end
 where cure_days is null;

-- Un-muddle the history: an address on a notice that was never served was a
-- courtesy copy, not service. Move it where it belongs and clear the field that
-- was implying service had happened.
update public.notices
   set copy_emailed_to = served_email,
       copy_emailed_at = coalesce(copy_emailed_at, created_at)
 where served_at is null
   and served_email is not null;

update public.notices
   set served_email = null
 where served_at is null
   and served_email is not null;
