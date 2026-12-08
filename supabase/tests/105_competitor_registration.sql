-- Competitor registration, phase 2 (20261213100000): the public doors, the organiser's functions, the derived status
-- and the confirmation-email counters. The cross-organisation matrices (040 tables, 041 RPCs) and the window lock
-- (056) cover these tables and functions too; this file is the behaviour.
begin;
select plan(61);

create schema t105;
grant usage on schema t105 to anon, authenticated, service_role;

-- The hint of the error a statement raises (or its SQLSTATE when it has no hint), 'ok' when it runs; rolled back.
create function t105.hint(stmt text) returns text language plpgsql as $$
declare h text; st text; d text;
begin
  execute stmt;
  raise exception using errcode = 'P9999', message = 'sentinel';
exception when others then
  get stacked diagnostics h = pg_exception_hint, st = returned_sqlstate, d = pg_exception_detail;
  if st = 'P9999' then return 'ok'; end if;
  if coalesce(h, '') = '' then return st; end if;
  return h || case when coalesce(d, '') <> '' then ' ' || d else '' end;
end $$;
grant execute on all functions in schema t105 to anon, authenticated, service_role;

-- a person draft; t105.person('x@y.z', '2000-01-01') etc.
create function t105.person(email text, dob text, phone text default '+6737123456', country text default 'BN')
returns jsonb language sql immutable as $$
  select jsonb_build_object('name', '  Siti Aminah  ', 'email', email, 'phone', phone, 'country', country,
                            'cafe', 'Kopi Corner', 'dob', dob, 'shoeSize', 42)
$$;
create function t105.team(n int, minor_last boolean default false) returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(jsonb_build_object('name', 'Member ' || i,
           'dob', case when minor_last and i = n then to_char(current_date - interval '10 years', 'YYYY-MM-DD') else '1999-05-05' end)), '[]'::jsonb)
    from generate_series(1, n) i
$$;
grant execute on all functions in schema t105 to anon, authenticated, service_role;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000105a1', 'reg-a@test.seduh-next'),
  ('00000000-0000-0000-0000-0000000105b1', 'reg-b@test.seduh-next'),
  ('00000000-0000-0000-0000-0000000105c1', 'reg-c@test.seduh-next');
insert into orgs (id, name, slug) values
  ('00000000-0000-0000-0105-00000000000a', 'Reg Org A', 'reg-org-a'),
  ('00000000-0000-0000-0105-00000000000b', 'Reg Org B', 'reg-org-b');
insert into org_members (org_id, user_id, role) values
  ('00000000-0000-0000-0105-00000000000a', '00000000-0000-0000-0000-0000000105a1', 'owner'),
  ('00000000-0000-0000-0105-00000000000b', '00000000-0000-0000-0000-0000000105b1', 'owner');
insert into events (id, org_id, format, name, is_test) values
  ('00000000-0000-0000-0105-000000000e01', '00000000-0000-0000-0105-00000000000a', 'cup_taster', 'Reg Cup', false),
  ('00000000-0000-0000-0105-000000000e02', '00000000-0000-0000-0105-00000000000a', 'btc', 'Reg BTC', true),
  ('00000000-0000-0000-0105-000000000e03', '00000000-0000-0000-0105-00000000000a', 'cup_taster', 'Reg Fee', false);
insert into event_entries (id, event_id, display_name) values
  ('00000000-0000-0000-0105-000000000f01', '00000000-0000-0000-0105-000000000e03', 'Entry one'),
  ('00000000-0000-0000-0105-000000000f02', '00000000-0000-0000-0105-000000000e01', 'Other event entry');

-- ============ nobody outside reads the tables ============
set local role anon;
select throws_ok($$ select count(*) from public.event_registrations $$, '42501', null, 'anon cannot read registrations');
select throws_ok($$ select count(*) from public.registration_settings $$, '42501', null, 'anon cannot read registration settings');

-- ============ the form, before it is set up ============
select is(public.public_registration_form('reg-org-a', '00000000-0000-0000-0105-000000000e01'), null,
  'the form of an event with no registration set up is nothing');
reset role;

-- ============ the organiser sets it up ============
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105b1';
select is(t105.hint($$ select public.save_registration_settings('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-000000000e01', true, null, null, 'none', null, null, null) $$), '42501',
  'a member of another organisation cannot set it up');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105a1';
select lives_ok($$ select public.save_registration_settings('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-000000000e01', false, 2, null, 'none', null, null, 'CT') $$,
  'the organiser saves the settings (closed for now, 2 places, prefix CT)');
select is(t105.hint($$ select public.save_registration_settings('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-000000000e01', true, 2, null, 'none', null, null, 'ct!') $$), '23514',
  'a prefix that is not 2 to 6 capitals or digits is refused');
select is(t105.hint($$ select public.save_registration_settings('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-000000000e01', true, 2, null, 'deadline', null, null, null) $$), '23514',
  'a deadline fee rule with no hours is refused');
reset role;

set local role anon;
select is(public.public_registration_form('reg-org-a', '00000000-0000-0000-0105-000000000e01') ->> 'closed_reason', 'not_open',
  'the form says it is not open yet');
select is(public.public_registration_form('reg-org-b', '00000000-0000-0000-0105-000000000e01'), null,
  'the form under another organisation''s link name is nothing');
select is(t105.hint($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e01',
  t105.person('a@x.bn', '2000-01-01'), '[]', true, '') $$), 'registration_not_open',
  'a registration while it is not open is refused');
reset role;

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105a1';
select lives_ok($$ select public.save_registration_settings('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-000000000e01', true, 2, null, 'none', null, 'Pay at the door', 'CT') $$,
  'the organiser opens it');
reset role;

-- ============ registering ============
set local role anon;
select is(public.public_registration_form('reg-org-a', '00000000-0000-0000-0105-000000000e01') ->> 'closed_reason', null,
  'the form is open');
select is((public.public_registration_form('reg-org-a', '00000000-0000-0000-0105-000000000e01') ->> 'places_left')::int, 2,
  'with 2 places left');
select is(t105.hint($$ select public.submit_registration('reg-org-b', '00000000-0000-0000-0105-000000000e01',
  t105.person('a@x.bn', '2000-01-01'), '[]', true, '') $$), 'registration_not_found',
  'the wrong organisation''s link name is "not found"');
select is(t105.hint($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e01',
  t105.person('a@x.bn', '2000-01-01'), '[]', true, 'http://spam') $$), 'registration_bad_request',
  'the honeypot box filled in is refused');
select is(t105.hint($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e01',
  t105.person('a@x.bn', '2000-01-01'), '[]', false, '') $$), 'registration_bad_request',
  'no consent tick is refused');
select is(t105.hint($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e01',
  t105.person('a@x.bn', to_char(current_date - interval '17 years', 'YYYY-MM-DD')), '[]', true, '') $$),
  'registration_invalid contact.dob', 'someone under 18 is refused');
select is(t105.hint($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e01',
  t105.person('a@x.bn', '2000-02-30'), '[]', true, '') $$), 'registration_invalid contact.dob', 'a date that does not exist is refused');
select is(t105.hint($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e01',
  t105.person('not-an-email', '2000-01-01'), '[]', true, '') $$), 'registration_invalid contact.email', 'a bad email is refused');
select is(t105.hint($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e01',
  t105.person('a@x.bn', '2000-01-01', '7123456'), '[]', true, '') $$), 'registration_invalid contact.phone',
  'a phone that is not E.164 is refused');
select is(t105.hint($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e01',
  t105.person('a@x.bn', '2000-01-01', '+6737123456', 'bn'), '[]', true, '') $$), 'registration_invalid contact.country',
  'a country that is not a two-capital code is refused');
select is(t105.hint($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e01',
  t105.person('a@x.bn', '2000-01-01'), t105.team(1), true, '') $$), 'registration_invalid members',
  'team members on a one-person event are refused');

create temp table t105_first as
  select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e01',
    t105.person('Siti@X.bn', '2000-01-01'), '[]', true, '') as r;
reset role;
select matches((select r ->> 'reference' from t105_first), '^CT-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{4}$',
  'a registration gets a reference with the organiser''s prefix');
select is((select r -> 'fee' ->> 'note' from t105_first), 'Pay at the door', 'and the answer carries the fee note');
select is((select contact from event_registrations where reference = (select r ->> 'reference' from t105_first)),
  '{"cafe": "Kopi Corner", "country": "BN", "dob": "2000-01-01", "email": "siti@x.bn", "name": "Siti Aminah", "phone": "+6737123456"}'::jsonb,
  'only the known fields are stored, trimmed, the email in lower case');

set local role anon;
select is(t105.hint($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e01',
  t105.person('SITI@x.bn', '1990-01-01'), '[]', true, '') $$), 'registration_already_registered',
  'the same email cannot register twice for one event');
select lives_ok($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e01',
  t105.person('second@x.bn', '1990-01-01'), '[]', true, '') $$, 'a second person takes the last place');
select is(t105.hint($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e01',
  t105.person('third@x.bn', '1990-01-01'), '[]', true, '') $$), 'registration_full', 'a third is refused: the event is full');
select is(public.public_registration_form('reg-org-a', '00000000-0000-0000-0105-000000000e01') ->> 'closed_reason', 'full',
  'and the form says so');
reset role;

-- ============ BTC: a team of four ============
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105a1';
select lives_ok($$ select public.save_registration_settings('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-000000000e02', true, null, now() + interval '1 day', 'open', null, null, null) $$,
  'the BTC event opens registration');
reset role;
set local role anon;
select is(public.public_registration_form('reg-org-a', '00000000-0000-0000-0105-000000000e02') ->> 'is_test', 'true',
  'the form of a test event says so');
select is(t105.hint($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e02',
  jsonb_build_object('teamName', 'Bean Team', 'email', 'team@x.bn', 'phone', '+6737123456', 'country', 'BN'),
  t105.team(3), true, '') $$), 'registration_invalid members', 'a BTC team of three is refused');
select is(t105.hint($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e02',
  jsonb_build_object('teamName', 'Bean Team', 'email', 'team@x.bn', 'phone', '+6737123456', 'country', 'BN'),
  t105.team(4, true), true, '') $$), 'registration_invalid members.3.dob', 'a BTC team with a member under 18 is refused');
select is(t105.hint($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e02',
  jsonb_build_object('email', 'team@x.bn', 'phone', '+6737123456', 'country', 'BN'),
  t105.team(4), true, '') $$), 'registration_invalid contact.teamName', 'a BTC team needs a team name');
select lives_ok($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e02',
  jsonb_build_object('teamName', 'Bean Team', 'email', 'team@x.bn', 'phone', '+6737123456', 'country', 'BN'),
  t105.team(4), true, '') $$, 'a BTC team of four adults registers');
reset role;
select is((select jsonb_array_length(members) from event_registrations where email = 'team@x.bn'), 4, 'with its four members stored');

-- ============ who reads what ============
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105a1';
select is((select count(*)::int from public.event_registrations where event_id in
  ('00000000-0000-0000-0105-000000000e01', '00000000-0000-0000-0105-000000000e02')), 3, 'the organiser reads their three registrations');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105b1';
select is((select count(*)::int from public.event_registrations), 0, 'a member of another organisation reads none');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105c1';
select is((select count(*)::int from public.event_registrations), 0, 'a signed-in stranger reads none');
select is((select count(*)::int from public.registration_settings), 0, '...and no settings');
reset role;

-- ============ the closing time ============
update registration_settings set closes_at = now() - interval '1 minute' where event_id = '00000000-0000-0000-0105-000000000e02';
set local role anon;
select is(t105.hint($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e02',
  jsonb_build_object('teamName', 'Late Team', 'email', 'late@x.bn', 'phone', '+6737123456', 'country', 'BN'),
  t105.team(4), true, '') $$), 'registration_closed', 'after the closing time it is refused');
reset role;

-- ============ the derived status (the twin of core/registrationGate.js) ============
select is(app.registration_status(now() - interval '3 hours', null, null, null, 'deadline', 2, now()), 'lapsed',
  'deadline passed with no fee: lapsed');
select is(app.registration_status(now() - interval '1 hour', null, null, null, 'deadline', 2, now()), 'awaiting_payment',
  'deadline not yet passed: awaiting payment');
select is(app.registration_status(now() - interval '3 hours', current_date, null, null, 'deadline', 2, now()), 'ready',
  'a late fee tick makes it ready again');
select is(app.registration_status(now(), null, null, null, 'open', null, now()), 'awaiting_payment', 'open fee, no tick: waits');
select is(app.registration_status(now(), null, null, null, null, null, now()), 'ready', 'no settings (no fee): ready');
select is(app.registration_status(now(), current_date, now(), now(), 'none', null, now()), 'withdrawn', 'withdrawn wins over everything');

-- ============ fee tick, roster, withdraw ============
insert into registration_settings (event_id, is_open, fee_mode, fee_deadline_hours)
  values ('00000000-0000-0000-0105-000000000e03', true, 'deadline', 2);
insert into event_registrations (id, event_id, reference, contact, email, registered_at) values
  ('00000000-0000-0000-0105-0000000000d1', '00000000-0000-0000-0105-000000000e03', 'SS-2345-6789', '{"name": "Late"}', 'late@x.bn',
   now() - interval '3 hours');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105a1';
select is(t105.hint($$ select public.mark_registration_on_roster('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d1', '00000000-0000-0000-0105-000000000f01') $$), 'registration_not_ready',
  'a lapsed registration cannot go on the roster');
select lives_ok($$ select public.set_registration_fee('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d1', current_date, ' Cash, BND 20 ') $$, 'the organiser ticks the fee as received');
select is(t105.hint($$ select public.mark_registration_on_roster('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d1', '00000000-0000-0000-0105-000000000f02') $$), 'registration_roster_ref',
  'a roster entry from another event is refused');
select lives_ok($$ select public.mark_registration_on_roster('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d1', '00000000-0000-0000-0105-000000000f01') $$, 'now ready, it goes on the roster');
select is(t105.hint($$ select public.mark_registration_on_roster('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d1', '00000000-0000-0000-0105-000000000f01') $$), 'ok', 'marking it again is a no-op');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105b1';
select is(t105.hint($$ select public.set_registration_withdrawn('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d1', true) $$), '42501', 'another organisation cannot withdraw it');
reset role;
select is((select fee_note from event_registrations where id = '00000000-0000-0000-0105-0000000000d1'), 'Cash, BND 20',
  'the fee note is kept, trimmed');

-- ============ the confirmation email ============
select is((select string_agg(r, ',' order by r) from (values ('anon'), ('authenticated')) v(r)
            where has_function_privilege(r, 'public.registration_email_first_begin(uuid,text)', 'execute')
               or has_function_privilege(r, 'public.registration_email_mark_sent(uuid)', 'execute')), null,
  'only the service role may begin the first email or mark one sent');
create temp table t105_ids as select id, email from event_registrations;
grant select on t105_ids, t105_first to service_role;
set local role service_role;
select is(public.registration_email_first_begin((select id from t105_ids where email = 'siti@x.bn'), 'CT-0000-0000'),
  null, 'the first email needs the right reference');
select is(public.registration_email_first_begin((select id from t105_ids where email = 'siti@x.bn'),
  (select r ->> 'reference' from t105_first)) ->> 'to', 'siti@x.bn', 'with it, the payload names the registrant''s email');
select is(public.registration_email_first_begin((select id from t105_ids where email = 'siti@x.bn'),
  (select r ->> 'reference' from t105_first)), null, 'and only once');
reset role;
select is((app.registration_email_payload((select id from public.event_registrations where email = 'team@x.bn'))::text ~ 'dob|Member'),
  false, 'the email payload carries no date of birth and no teammate');

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105a1';
select lives_ok($$ select public.registration_email_resend_begin('00000000-0000-0000-0105-00000000000a',
  (select id from public.event_registrations where email = 'team@x.bn')) $$, 'the organiser asks for the email again');
select is(t105.hint($$ select public.registration_email_resend_begin('00000000-0000-0000-0105-00000000000a',
  (select id from public.event_registrations where email = 'team@x.bn')) $$), 'registration_email_limit',
  'but not twice in a minute');
reset role;

select * from finish();
rollback;
