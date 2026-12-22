-- Competitor registration, phase 2 (20261213100000): the public doors, the organiser's functions, the derived status
-- and the confirmation-email counters. The cross-organisation matrices (040 tables, 041 RPCs) and the window lock
-- (056) cover these tables and functions too; this file is the behaviour.
begin;
select plan(118);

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
  ('00000000-0000-0000-0105-000000000e03', '00000000-0000-0000-0105-00000000000a', 'cup_taster', 'Reg Fee', false),
  ('00000000-0000-0000-0105-000000000e04', '00000000-0000-0000-0105-00000000000a', 'cup_taster', 'Reg Boundaries', false);
insert into event_entries (id, event_id, display_name) values
  ('00000000-0000-0000-0105-000000000f01', '00000000-0000-0000-0105-000000000e03', 'Entry one'),
  ('00000000-0000-0000-0105-000000000f02', '00000000-0000-0000-0105-000000000e01', 'Other event entry');

-- ============ nobody outside reads the tables ============
set local role anon;
select throws_ok($$ select count(*) from public.event_registrations $$, '42501', null, 'anon cannot read registrations');
select throws_ok($$ select count(*) from public.registration_settings $$, '42501', null, 'anon cannot read registration settings');
select throws_ok($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e01', '{}', '[]', true, '') $$,
  '42501', null, 'anon cannot call the registration door directly (only the Edge Function, after the Turnstile check)');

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

set local role service_role; -- the registration-submit Edge Function (after the Turnstile check)
reset role;
set local role anon; -- the public page
select is(public.public_registration_form('reg-org-a', '00000000-0000-0000-0105-000000000e01') ->> 'closed_reason', 'not_open',
  'the form says it is not open yet');
reset role;
set local role service_role; -- the registration-submit Edge Function (after the Turnstile check)
reset role;
set local role anon; -- the public page
select is(public.public_registration_form('reg-org-b', '00000000-0000-0000-0105-000000000e01'), null,
  'the form under another organisation''s link name is nothing');
reset role;
set local role service_role; -- the registration-submit Edge Function (after the Turnstile check)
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
set local role service_role; -- the registration-submit Edge Function (after the Turnstile check)
reset role;
set local role anon; -- the public page
select is(public.public_registration_form('reg-org-a', '00000000-0000-0000-0105-000000000e01') ->> 'closed_reason', null,
  'the form is open');
select is((public.public_registration_form('reg-org-a', '00000000-0000-0000-0105-000000000e01') ->> 'places_left')::int, 2,
  'with 2 places left');
reset role;
set local role service_role; -- the registration-submit Edge Function (after the Turnstile check)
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

set local role service_role; -- the registration-submit Edge Function (after the Turnstile check)
select is(t105.hint($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e01',
  t105.person('SITI@x.bn', '1990-01-01'), '[]', true, '') $$), 'registration_already_registered',
  'the same email cannot register twice for one event');
select lives_ok($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e01',
  t105.person('second@x.bn', '1990-01-01'), '[]', true, '') $$, 'a second person takes the last place');
select is(t105.hint($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e01',
  t105.person('third@x.bn', '1990-01-01'), '[]', true, '') $$), 'registration_full', 'a third is refused: the event is full');
reset role;
set local role anon; -- the public page
select is(public.public_registration_form('reg-org-a', '00000000-0000-0000-0105-000000000e01') ->> 'closed_reason', 'full',
  'and the form says so');
reset role;
set local role service_role; -- the registration-submit Edge Function (after the Turnstile check)
reset role;

-- ============ BTC: a team of four ============
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105a1';
select lives_ok($$ select public.save_registration_settings('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-000000000e02', true, null, now() + interval '1 day', 'open', null, null, null) $$,
  'the BTC event opens registration');
reset role;
set local role service_role; -- the registration-submit Edge Function (after the Turnstile check)
reset role;
set local role anon; -- the public page
select is(public.public_registration_form('reg-org-a', '00000000-0000-0000-0105-000000000e02') ->> 'is_test', 'true',
  'the form of a test event says so');
reset role;
set local role service_role; -- the registration-submit Edge Function (after the Turnstile check)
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

-- one email, several teams: the same email with ANOTHER team name registers; the same team name again does not
set local role service_role;
select lives_ok($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e02',
  jsonb_build_object('teamName', 'Other Team', 'email', 'team@x.bn', 'phone', '+6737123456', 'country', 'BN'),
  t105.team(4), true, '') $$, 'the same email registers a second BTC team under another name');
select is(t105.hint($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e02',
  jsonb_build_object('teamName', '  BEAN team ', 'email', 'TEAM@x.bn', 'phone', '+6737123456', 'country', 'BN'),
  t105.team(4), true, '') $$), 'registration_already_registered', 'the same email and the same team name (any case, padded) is refused');
reset role;
select is((select count(*)::int from event_registrations where email = 'team@x.bn'), 2, 'two teams are stored under the one email');
-- the organiser's restore follows the same rule: another team under the email does not block it, the same name does
create temp table t105_bean as select id from event_registrations where email = 'team@x.bn' and contact ->> 'teamName' = 'Bean Team';
grant select on t105_bean to public;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105a1';
select lives_ok($$ select public.set_registration_withdrawn('00000000-0000-0000-0105-00000000000a',
  (select id from t105_bean), true) $$, 'the organiser withdraws the first team');
select lives_ok($$ select public.set_registration_withdrawn('00000000-0000-0000-0105-00000000000a',
  (select id from t105_bean), false) $$, 'and restores it although the same email holds another team under another name');
select lives_ok($$ select public.set_registration_withdrawn('00000000-0000-0000-0105-00000000000a',
  (select id from t105_bean), true) $$, 'withdrawn again');
reset role;
set local role service_role;
select lives_ok($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e02',
  jsonb_build_object('teamName', 'Bean Team', 'email', 'team@x.bn', 'phone', '+6737123456', 'country', 'BN'),
  t105.team(4), true, '') $$, 'the team name is free again once its registration is withdrawn, so it registers anew');
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105a1';
select is(t105.hint($$ select public.set_registration_withdrawn('00000000-0000-0000-0105-00000000000a',
  (select id from t105_bean), false) $$), 'registration_already_registered',
  'restoring the old registration is refused while the same email and team name is live');
reset role;
delete from event_registrations where email = 'team@x.bn' and id not in (select id from t105_bean);
update event_registrations set withdrawn_at = null where id in (select id from t105_bean);
select is((select count(*)::int from event_registrations where email = 'team@x.bn'), 1, 'the extra team is removed so later checks see one row');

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
-- RESET ROLE leaves the stranger's JWT subject set. Clear it before the owner fixture writes.
set local request.jwt.claim.sub = '';


-- ============ the closing time ============
update registration_settings set closes_at = now() - interval '1 minute' where event_id = '00000000-0000-0000-0105-000000000e02';
set local role service_role; -- the registration-submit Edge Function (after the Turnstile check)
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
select is(public.registration_email_first_begin((select id from t105_ids where email = 'second@x.bn'),
  (select r ->> 'reference' from t105_first)), null, 'one registration''s reference does not open another''s email');
select is(public.registration_email_first_begin((select id from t105_ids where email = 'siti@x.bn'),
  (select r ->> 'reference' from t105_first)), null, 'a second try at once is refused (a minute apart, so a burst cannot multiply the email)');
reset role;
update event_registrations set email_last_at = now() - interval '2 minutes' where email = 'siti@x.bn';
set local role service_role;
select is(public.registration_email_first_begin((select id from t105_ids where email = 'siti@x.bn'),
  (select r ->> 'reference' from t105_first)) ->> 'to', 'siti@x.bn', 'a failed send (not marked sent) may be tried again');
select lives_ok($$ select public.registration_email_mark_sent((select id from t105_ids where email = 'siti@x.bn')) $$,
  'the Edge Function marks it sent');
select is(public.registration_email_first_begin((select id from t105_ids where email = 'siti@x.bn'),
  (select r ->> 'reference' from t105_first)), null, 'and once sent, never again from the public path');
reset role;
update event_registrations set registered_at = now() - interval '31 minutes' where email = 'second@x.bn';
set local role service_role;
select is(public.registration_email_first_begin((select id from t105_ids where email = 'second@x.bn'),
  (select reference from event_registrations where email = 'second@x.bn')), null,
  'after 30 minutes the public path is closed (the organiser can still send it again)');
reset role;
select is((app.registration_email_payload((select id from public.event_registrations where email = 'team@x.bn'))::text ~ 'dob|Member|Bean Team|"name"'),
  false, 'the email payload carries nothing the registrant typed: no name, team name, teammate or date of birth');

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105a1';
select lives_ok($$ select public.registration_email_resend_begin('00000000-0000-0000-0105-00000000000a',
  (select id from public.event_registrations where email = 'team@x.bn')) $$, 'the organiser asks for the email again');
select is(t105.hint($$ select public.registration_email_resend_begin('00000000-0000-0000-0105-00000000000a',
  (select id from public.event_registrations where email = 'team@x.bn')) $$), 'registration_email_limit',
  'but not twice in a minute');
reset role;

-- ============ the 18+ boundary, BTC five, the roster gate, restore, re-point, the throttle ============
insert into registration_settings (event_id, is_open) values ('00000000-0000-0000-0105-000000000e04', true);
set local role service_role; -- the registration-submit Edge Function (after the Turnstile check)
select is(t105.hint($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e04',
  t105.person('eighteen@x.bn', to_char(current_date - interval '18 years', 'YYYY-MM-DD')), '[]', true, '') $$), 'ok',
  'someone who turns 18 today may register');
select is(t105.hint($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e04',
  t105.person('almost@x.bn', to_char(current_date - interval '18 years' + interval '1 day', 'YYYY-MM-DD')), '[]', true, '') $$),
  'registration_invalid contact.dob', 'someone who turns 18 tomorrow may not');
select is(t105.hint($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e04',
  t105.person(E'nbsp@x.bn\u00a0', '1990-01-01'), '[]', true, '') $$), 'ok',
  'a trailing no-break space on the email is trimmed, not stored');
reset role;
update registration_settings set is_open = true, closes_at = null where event_id = '00000000-0000-0000-0105-000000000e02';
set local role service_role; -- the registration-submit Edge Function (after the Turnstile check)
select is(t105.hint($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e02',
  jsonb_build_object('teamName', 'Five Team', 'email', 'five@x.bn', 'phone', '+6737123456', 'country', 'BN'),
  t105.team(5), true, '') $$), 'registration_invalid members', 'a BTC team of five is refused');
reset role;

-- the roster gate beyond lapsed: waiting for an open fee, and withdrawn
insert into event_registrations (id, event_id, reference, contact, email) values
  ('00000000-0000-0000-0105-0000000000d2', '00000000-0000-0000-0105-000000000e02', 'SS-2345-6788', '{"teamName": "Waiting"}', 'waiting@x.bn'),
  ('00000000-0000-0000-0105-0000000000d3', '00000000-0000-0000-0105-000000000e04', 'SS-2345-6787', '{"name": "Gone"}', 'gone@x.bn');
insert into btc_teams (id, event_id, name) values
  ('00000000-0000-0000-0105-000000000b01', '00000000-0000-0000-0105-000000000e02', 'Team one'),
  ('00000000-0000-0000-0105-000000000b02', '00000000-0000-0000-0105-000000000e02', 'Team two');
insert into event_entries (id, event_id, display_name) values
  ('00000000-0000-0000-0105-000000000f04', '00000000-0000-0000-0105-000000000e04', 'Entry four');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105a1';
select is(t105.hint($$ select public.mark_registration_on_roster('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d2', '00000000-0000-0000-0105-000000000b01') $$), 'registration_not_ready',
  'a registration still waiting for an open fee cannot go on the roster');
select lives_ok($$ select public.set_registration_withdrawn('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d3', true) $$, 'the organiser withdraws one');
select is(t105.hint($$ select public.mark_registration_on_roster('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d3', '00000000-0000-0000-0105-000000000f04') $$), 'registration_not_ready',
  'a withdrawn registration cannot go on the roster');
select is(t105.hint($$ select public.set_registration_withdrawn('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d3', null) $$), 'registration_bad_request', 'withdrawn must be said, not left out');
-- the BTC team, ticked and put on the roster as Team one; the team is deleted and recreated; it may be re-pointed
select lives_ok($$ select public.set_registration_fee('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d2', current_date, null) $$, 'the BTC team''s fee is ticked');
select lives_ok($$ select public.mark_registration_on_roster('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d2', '00000000-0000-0000-0105-000000000b01') $$, 'and it goes on the roster as Team one');
select is(t105.hint($$ select public.mark_registration_on_roster('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d2', '00000000-0000-0000-0105-000000000b02') $$), 'registration_on_roster',
  'it cannot be moved to another team while Team one exists');
reset role;
delete from btc_teams where id = '00000000-0000-0000-0105-000000000b01';
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105a1';
select is(t105.hint($$ select public.mark_registration_on_roster('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d2', '00000000-0000-0000-0105-000000000b02') $$), 'ok',
  'once Team one is deleted, it may be re-pointed to the new team');
reset role;

-- a withdrawn registration is not re-pointed back onto the roster
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105a1';
select lives_ok($$ select public.set_registration_withdrawn('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d2', true) $$, 'the BTC team withdraws');
reset role;
delete from btc_teams where id = '00000000-0000-0000-0105-000000000b02';
insert into btc_teams (id, event_id, name) values ('00000000-0000-0000-0105-000000000b03', '00000000-0000-0000-0105-000000000e02', 'Team three');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105a1';
select is(t105.hint($$ select public.mark_registration_on_roster('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d2', '00000000-0000-0000-0105-000000000b03') $$), 'registration_not_ready',
  'and once withdrawn it cannot be re-pointed onto the roster');
reset role;

-- "auto-release unpaid places after the deadline": a lapsed registration gives its place back by itself
insert into events (id, org_id, format, name) values
  ('00000000-0000-0000-0105-000000000e05', '00000000-0000-0000-0105-00000000000a', 'cup_taster', 'Reg Auto');
insert into event_registrations (event_id, reference, contact, email, registered_at) values
  ('00000000-0000-0000-0105-000000000e05', 'SS-2345-6786', '{"name": "Unpaid"}', 'unpaid@x.bn', now() - interval '3 hours');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105a1';
select lives_ok($$ select public.save_registration_settings('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-000000000e05', true, 1, null, 'deadline', 2, null, null, false) $$, 'one place, a 2-hour deadline, auto-release off');
reset role;
set local role service_role; -- the registration-submit Edge Function
reset role;
set local role anon; -- the public page
select is(public.public_registration_form('reg-org-a', '00000000-0000-0000-0105-000000000e05') ->> 'closed_reason', 'full',
  'with auto-release off, the lapsed registration still holds the only place');
reset role;
set local role service_role; -- the registration-submit Edge Function (after the Turnstile check)
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105a1';
select lives_ok($$ select public.save_registration_settings('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-000000000e05', true, 1, null, 'deadline', 2, null, null, true) $$, 'the organiser turns auto-release on');
select lives_ok($$ select public.save_registration_settings('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-000000000e01', true, 2, null, 'none', null, 'Pay at the door', 'CT', true) $$,
  '(auto-release asked for on a no-fee event)');
reset role;
select is((select auto_release from registration_settings where event_id = '00000000-0000-0000-0105-000000000e01'), false,
  'auto-release is only stored with a deadline fee rule (nothing else can lapse)');
set local role service_role; -- the registration-submit Edge Function
reset role;
set local role anon; -- the public page
select is(public.public_registration_form('reg-org-a', '00000000-0000-0000-0105-000000000e05') ->> 'closed_reason', null,
  'with it on, the lapsed place is back and the form is open');
reset role;
set local role service_role; -- the registration-submit Edge Function (after the Turnstile check)
select is(t105.hint($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e05',
  t105.person('unpaid@x.bn', '1990-01-01'), '[]', true, '') $$), 'ok',
  'and the same person may register again (their lapsed registration no longer counts)');
select lives_ok($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e05',
  t105.person('taker@x.bn', '1990-01-01'), '[]', true, '') $$, 'someone new takes the released place');
select is(t105.hint($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e05',
  t105.person('late@x.bn', '1990-01-01'), '[]', true, '') $$), 'registration_full',
  'and then it is full again: a fresh unpaid registration within its deadline holds its place');
reset role;
-- a late fee tick on the released registration would take a place twice (or give one email two live registrations): refused
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105a1';
select is(t105.hint($$ select public.set_registration_fee('00000000-0000-0000-0105-00000000000a',
  (select id from public.event_registrations where email = 'unpaid@x.bn'), current_date, null) $$), 'registration_full',
  'a late tick on a released registration whose place someone else has taken is refused as full');
reset role;
delete from event_registrations where email = 'taker@x.bn';
insert into event_registrations (event_id, reference, contact, email) values
  ('00000000-0000-0000-0105-000000000e05', 'SS-2345-6785', '{"name": "Unpaid again"}', 'unpaid@x.bn');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105a1';
select is(t105.hint($$ select public.set_registration_fee('00000000-0000-0000-0105-00000000000a',
  (select id from public.event_registrations where email = 'unpaid@x.bn' and reference = 'SS-2345-6786'), current_date, null) $$),
  'registration_already_registered', 'and one whose person has registered again is refused: one live registration per email');
reset role;

-- restore: the place limit still applies (e01 is full at 2 of 2; withdraw one, a newcomer takes it, restore is refused)
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105a1';
select lives_ok($$ select public.set_registration_withdrawn('00000000-0000-0000-0105-00000000000a',
  (select id from public.event_registrations where email = 'second@x.bn'), true) $$, 'a place is freed');
reset role;
set local role service_role; -- the registration-submit Edge Function (after the Turnstile check)
select lives_ok($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e01',
  t105.person('newcomer@x.bn', '1990-01-01'), '[]', true, '') $$, 'a newcomer takes it');
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105a1';
select is(t105.hint($$ select public.set_registration_withdrawn('00000000-0000-0000-0105-00000000000a',
  (select id from public.event_registrations where email = 'second@x.bn'), false) $$), 'registration_full',
  'restoring the withdrawn one is refused: the event is full again');
reset role;

-- the throttle answers before validation and the duplicate check, so "already registered" cannot be probed
insert into event_registrations (event_id, reference, contact, email)
  select '00000000-0000-0000-0105-000000000e04', 'SS-' || substr('23456789ABCDEFGHJKMNPQRSTVWXYZ', i, 1) || 'AAA-ZZZZ', '{}'::jsonb, 'flood' || i || '@x.bn'
    from generate_series(1, 30) i;
set local role service_role; -- the registration-submit Edge Function (after the Turnstile check)
select is(t105.hint($$ select public.submit_registration('reg-org-a', '00000000-0000-0000-0105-000000000e04',
  t105.person('eighteen@x.bn', '1990-01-01'), '[]', true, '') $$), 'registration_too_busy',
  'when the event is throttled, an already-registered address gets the same answer as any other');
reset role;

-- one roster entry belongs to ONE registration (20261214110000): two teams with the same name are one team
insert into event_registrations (id, event_id, reference, contact, email) values
  ('00000000-0000-0000-0105-0000000000d4', '00000000-0000-0000-0105-000000000e02', 'SS-2345-6786', '{"teamName": "Same"}', 'same1@x.bn'),
  ('00000000-0000-0000-0105-0000000000d5', '00000000-0000-0000-0105-000000000e02', 'SS-2345-6785', '{"teamName": "Same"}', 'same2@x.bn');
insert into btc_teams (id, event_id, name) values ('00000000-0000-0000-0105-000000000b04', '00000000-0000-0000-0105-000000000e02', 'Same');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105a1';
select lives_ok($$ select public.set_registration_fee('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d4', current_date, null) $$, 'the first "Same" has its fee ticked (this event waits for an open fee)');
select lives_ok($$ select public.set_registration_fee('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d5', current_date, null) $$, 'so does the second');
select lives_ok($$ select public.mark_registration_on_roster('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d4', '00000000-0000-0000-0105-000000000b04') $$, 'the first "Same" goes on the roster');
select is(t105.hint($$ select public.mark_registration_on_roster('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d5', '00000000-0000-0000-0105-000000000b04') $$), 'registration_roster_taken',
  'a second registration cannot join the same team');
reset role;
select throws_ok($$ update event_registrations set roster_ref = '00000000-0000-0000-0105-000000000b04', on_roster_at = now()
  where id = '00000000-0000-0000-0105-0000000000d5' $$, '23505', null,
  'and the database itself refuses two registrations on one roster entry');

-- ============ the organiser renames a registration (20261218100000) ============
insert into event_registrations (id, event_id, reference, contact, email) values
  ('00000000-0000-0000-0105-0000000000d6', '00000000-0000-0000-0105-000000000e01', 'SS-2345-6784', '{"name": "Old Name"}', 'rename1@x.bn');
set local role anon;
select throws_ok($$ select public.rename_registration('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d5', 'Fresh') $$, '42501', null, 'anon cannot rename a registration');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105b1';
select is(t105.hint($$ select public.rename_registration('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d5', 'Fresh') $$), '42501', 'another organisation cannot rename it');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000105a1';
select is(t105.hint($$ select public.rename_registration('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d5', 'SAME') $$), 'registration_name_taken',
  'a team name already on the roster (any letter case) is refused');
select is(t105.hint($$ select public.rename_registration('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d5', '   ') $$), 'registration_invalid', 'an empty name is refused');
select is(t105.hint($$ select public.rename_registration('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d4', 'Other') $$), 'registration_on_roster', 'one already on the roster cannot be renamed here');
select lives_ok($$ select public.rename_registration('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d5', '  Fresh  ') $$, 'a free team name is accepted');
select lives_ok($$ select public.rename_registration('00000000-0000-0000-0105-00000000000a',
  '00000000-0000-0000-0105-0000000000d6', 'New Name') $$, 'a person format renames the person');
reset role;
select is((select contact ->> 'teamName' from event_registrations where id = '00000000-0000-0000-0105-0000000000d5')
       || '|' || (select contact ->> 'name' from event_registrations where id = '00000000-0000-0000-0105-0000000000d6'),
  'Fresh|New Name', 'the team name (BTC) or name (person) is stored trimmed; nothing else changed');

select * from finish();
rollback;
