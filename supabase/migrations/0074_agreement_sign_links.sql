-- Sign by email link. A household with an email address but no portal account
-- gets a private link: they read the agreement on their phone and sign it
-- there, and the signature lands on the same record as one taken in person.
--
-- The token is the only key, so it is long and random (32 bytes), and the
-- public page reads it with the service role — there is no RLS path for
-- anonymous visitors to reach agreements directly.

alter table public.agreements
  add column if not exists sign_token  text unique,
  add column if not exists emailed_to  text,
  add column if not exists emailed_at  timestamptz;

-- Signed through the emailed link.
alter table public.agreement_signatures
  drop constraint if exists agreement_signatures_method_check;
alter table public.agreement_signatures
  add constraint agreement_signatures_method_check
  check (method in ('device', 'paper', 'link'));

-- Emailing it is a way of giving them their copy.
alter table public.agreements
  drop constraint if exists agreements_given_method_check;
alter table public.agreements
  add constraint agreements_given_method_check
  check (given_method in ('hand', 'door', 'mail', 'email', 'other'));
