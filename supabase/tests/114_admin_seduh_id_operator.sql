-- Admin World W7: the Seduh ID operator screens (migration 20261225100000_admin_seduh_id_operator.sql; D-A4 amended
-- 2026-12-16, Q1 = b). Proves: every function refuses all but a platform admin with a fresh second factor; only people
-- in an OPEN ITEM are ever named or writable; no answer carries a phone or an event name; each write is refused with its
-- hint and writes nothing, or changes the data and writes exactly one audit row with pinned keys.
begin;
select plan(59);

create schema t114;
grant usage on schema t114 to anon, authenticated, service_role;

create function t114.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000114' || lpad(n::text, 4, '0'))::uuid
$$;

create function t114.claims(uid uuid, aal text, totp_age int default null) returns void language plpgsql as $$
declare c jsonb := jsonb_build_object('role', 'authenticated');
begin
  if uid is not null then c := c || jsonb_build_object('sub', uid, 'session_id', uid); end if;
  if aal is not null then c := c || jsonb_build_object('aal', aal); end if;
  if totp_age is not null then
    c := c || jsonb_build_object('amr', jsonb_build_array(
      jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint - totp_age)));
  end if;
  perform set_config('request.jwt.claims', c::text, true);
  perform set_config('request.jwt.claim.sub', coalesce(uid::text, ''), true);
end $$;

-- Runs a statement as one kind of caller and reports "SQLSTATE|hint" or 'ok'; always restores the role.
create function t114.run_as(kind text, stmt text) returns text language plpgsql as $$
declare res text; h text;
begin
  if kind = 'anon' then
    perform set_config('role', 'anon', true);
    perform t114.claims(null, null);
  else
    perform set_config('role', 'authenticated', true);
    if kind = 'nonadmin' then perform t114.claims(t114.u(2), 'aal2', 10);
    elsif kind = 'admin_aal1' then perform t114.claims(t114.u(1), 'aal1');
    elsif kind = 'admin_no_totp' then perform t114.claims(t114.u(1), 'aal2');
    elsif kind = 'admin_stale_totp' then perform t114.claims(t114.u(1), 'aal2', 7200);
    elsif kind = 'admin_pw_fresh' then
      perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', t114.u(1), 'session_id', t114.u(1),
        'aal', 'aal2', 'amr', jsonb_build_array(jsonb_build_object('method', 'password', 'timestamp', extract(epoch from now())::bigint - 10)))::text, true);
      perform set_config('request.jwt.claim.sub', t114.u(1)::text, true);
    elsif kind = 'admin_ended_session' then perform t114.claims(t114.u(3), 'aal2', 10);
    elsif kind = 'admin_ok' then perform t114.claims(t114.u(1), 'aal2', 10);
    else raise exception 'unknown caller kind %', kind;
    end if;
  end if;
  begin
    execute stmt;
    res := 'ok';
  exception when others then
    get stacked diagnostics h = pg_exception_hint;
    res := sqlstate || '|' || coalesce(h, '');
  end;
  perform set_config('role', 'none', true);
  return res;
end $$;
grant execute on function t114.claims(uuid, text, int), t114.run_as(text, text) to anon, authenticated, service_role;

-- ============ fixtures ============
insert into auth.users (id, email) values
  (t114.u(1), 't114-admin@test.seduh-next'), (t114.u(2), 't114-nonadmin@test.seduh-next'),
  (t114.u(3), 't114-ended@test.seduh-next'), (t114.u(4), 't114-claimed@test.seduh-next');
insert into app.platform_admins (user_id, note) values (t114.u(1), 't114 admin'), (t114.u(3), 't114 ended admin');
insert into auth.sessions (id, user_id, aal) values (t114.u(1), t114.u(1), 'aal2'), (t114.u(2), t114.u(2), 'aal2');

insert into orgs (id, name, slug) values (t114.u(10), 'T114 Roasters', 't114-roasters'), (t114.u(11), 'T114 Guild', 't114-guild');
-- 101/102: a duplicate (same name, cafe, country). 103: unrelated (never an open item). 104: claimed, disputes a result.
insert into app.seduh_identities (id, phone_e164, display_name, country_code, source, status, created_at) values
  (t114.u(101), '+6731140001', 'Zulfiqar Testname', 'BN', 'organiser_roster', 'active', now() - interval '9 days'),
  (t114.u(102), '+6731140002', 'Zulfiqar  testname', 'BN', 'organiser_roster', 'active', now() - interval '2 days'),
  (t114.u(103), '+6731140003', 'Unrelated Person Qx', 'MY', 'organiser_roster', 'active', now()),
  (t114.u(104), '+6731140004', 'Claimed Holder Vw', 'SG', 'organiser_roster', 'active', now());
insert into people (id, org_id, display_name, phone, cafe) values
  (t114.u(201), t114.u(10), 'Zulfiqar Testname', '+6731140001', 'Kopi T114'),
  (t114.u(202), t114.u(11), 'Zulfiqar testname', '+6731140002', 'kopi t114'),
  (t114.u(203), t114.u(10), 'Unrelated Person Qx', '+6731140003', 'Elsewhere'),
  (t114.u(204), t114.u(10), 'Claimed Holder Vw', '+6731140004', 'Holder Cafe');
select set_config('app.seduh_link_write', 'on', true);
update people set global_person_id = t114.u(101) where id = t114.u(201);
update people set global_person_id = t114.u(102) where id = t114.u(202);
update people set global_person_id = t114.u(103) where id = t114.u(203);
update people set global_person_id = t114.u(104) where id = t114.u(204);
select set_config('app.seduh_link_write', '', true);
insert into events (id, org_id, name, format, event_date) values
  (t114.u(30), t114.u(10), 'Secret Event T114', 'cup_taster', current_date);
insert into event_entries (event_id, person_id, display_name, cafe) values
  (t114.u(30), t114.u(201), 'Zulfiqar Testname', 'Kopi T114'),
  (t114.u(30), t114.u(204), 'Claimed Holder Vw', 'Holder Cafe');
insert into events (id, org_id, name, format, event_date) values
  (t114.u(31), t114.u(11), 'Other Event T114', 'cup_taster', current_date);
insert into event_entries (event_id, person_id, display_name, cafe) values
  (t114.u(31), t114.u(202), 'Zulfiqar testname', 'kopi t114');
-- a published podium, so a placing or a score could leak if an answer carried one
insert into public.public_results (org_id, event_id, payload) values (t114.u(10), t114.u(30), jsonb_build_object(
  'format', 'cup_taster', 'eventName', 'Secret Event T114', 'standings', jsonb_build_array(jsonb_build_object(
    'place', 1, 'name', 'Claimed Holder Vw', 'cafe', 'Holder Cafe', 'round', 'Final', 'correct', 6, 'total', 6, 'timeSecs', 90))));
insert into app.seduh_accounts (id, identity_id, user_id, handle, claim_method, adult_attested_at)
values (t114.u(40), t114.u(104), t114.u(4), 't114-holder', 'organiser_link', now());
insert into app.seduh_result_disputes (account_id, event_id, result_key)
values (t114.u(40), t114.u(30), app.seduh_result_key(t114.u(30), 'Claimed Holder Vw', 'Holder Cafe'));
create table t114.base as select coalesce(max(id), 0) as mid from app.admin_audit_log;
create table t114.num as select founding_number as n from app.seduh_accounts where id = t114.u(40);
grant select on t114.base, t114.num to authenticated;

-- ============ the gate ============
create table t114.calls (stmt text);
insert into t114.calls values
  ('select * from public.admin_identity_queue_counts()'), ('select * from public.admin_identity_candidates()'),
  ('select * from public.admin_identity_register()'), ('select public.admin_identity_person(null)'),
  ('select * from public.admin_dispute_list()'), ('select * from public.admin_privacy_request_list()'),
  ('select public.admin_identity_merge(null, null, null)'), ('select public.admin_identity_not_duplicate(null, null)'),
  ('select public.admin_identity_unlink(null, null)'), ('select public.admin_dispute_decide(null, null, null)'),
  ('select public.admin_privacy_request_record(null, null, null, null)'),
  ('select public.admin_privacy_request_step(null, null, null)');
grant select on t114.calls to anon, authenticated;
select is((select count(*)::int from t114.calls where t114.run_as('anon', stmt) <> '42501|'), 0, 'anon may execute none of them');
select is((select count(*)::int from t114.calls where t114.run_as('nonadmin', stmt) <> '42501|admin_required'), 0, 'a non-admin is refused by all');
select is((select count(*)::int from t114.calls where t114.run_as('admin_aal1', stmt) <> '42501|admin_mfa_required'), 0, 'an aal1 admin is refused by all');
select is((select string_agg(stmt, '; ') from t114.calls where t114.run_as('admin_no_totp', stmt) <> '42501|admin_mfa_required'), null, 'no authenticator code, refused by all');
select is((select string_agg(stmt, '; ') from t114.calls where t114.run_as('admin_pw_fresh', stmt) <> '42501|admin_mfa_required'), null, 'a fresh password is not a second factor');
select is((select count(*)::int from t114.calls where t114.run_as('admin_stale_totp', stmt) <> '42501|admin_mfa_required'), 0, 'a stale second factor is refused by all');
select is((select count(*)::int from t114.calls where t114.run_as('admin_ended_session', stmt) not like '42501|admin_session_ended'), 0, 'an ended session is refused by all');
select is((select count(*)::int from app.admin_audit_log where id > (select mid from t114.base)), 0, 'refused calls log nothing');
select is(
  (select count(*)::int from unnest(array['anon','authenticated','service_role']) r,
     unnest(array['app.seduh_privacy_requests','app.seduh_not_duplicate_pairs']) t
    where has_table_privilege(r, t, 'select,insert,update,delete,truncate')), 0, 'no API role touches the two new tables');

-- ============ reads: only open items are named ============
select t114.claims(t114.u(1), 'aal2', 10);
set local role authenticated;
create temp table cand on commit drop as select * from public.admin_identity_candidates();
create temp table reg on commit drop as select * from public.admin_identity_register();
create temp table disp on commit drop as select * from public.admin_dispute_list();
reset role;
select is((select count(*)::int from cand where kept ->> 'id' = t114.u(101)::text and merged ->> 'id' = t114.u(102)::text), 1,
  'the duplicate is a candidate, the older kept');
select is((select score from cand where kept ->> 'id' = t114.u(101)::text), 90, 'same name 60 + cafe 20 + country 10');
select is((select name_match || '|' || cafe_match || '|' || country_match || '|' || both_claimed from cand where kept ->> 'id' = t114.u(101)::text),
  'same|true|true|false', 'the signals say what matched');
select is((select count(*)::int from reg where person ->> 'id' in (t114.u(101)::text, t114.u(102)::text, t114.u(104)::text)), 3, 'the register holds the open items');
select is((select count(*)::int from reg where person ->> 'id' = t114.u(103)::text), 0, 'and nobody else');
select is((select string_agg(k, ',' order by k) from reg, jsonb_object_keys(person) k where person ->> 'id' = t114.u(101)::text),
  'claimed,country,entries,handle,id,name,number,organisations,profile,request_days_left,since,status', 'a summary holds exactly these fields');
select is((select count(*)::int from disp where identity_id = t114.u(104) and still_matches), 1, 'the pending dispute is listed');
select is(t114.run_as('admin_ok', format('select public.admin_identity_person(%L)', t114.u(103))), '22023|identity_not_found',
  'a person with no open item cannot be opened');
select is(t114.run_as('admin_ok', 'select public.admin_identity_person(gen_random_uuid())'), '22023|identity_not_found', 'the same answer as an unknown id');
select t114.claims(t114.u(1), 'aal2', 10);
set local role authenticated;
create temp table doc on commit drop as select public.admin_identity_person(t114.u(101)) as d;
create temp table everything on commit drop as
  select (select coalesce(string_agg(c::text, ''), '') from public.admin_identity_candidates() c)
      || (select coalesce(string_agg(r::text, ''), '') from public.admin_identity_register() r)
      || (select coalesce(string_agg(x::text, ''), '') from public.admin_dispute_list() x)
      || (select d::text from doc) as t;
reset role;
select is((select d -> 'links' -> 0 ->> 'person_id' from doc), t114.u(201)::text, 'the person page names the roster link to unlink');
select is((select t ~ '\+[1-9][0-9]{7,14}' from everything), false, 'no answer holds a phone number');
select is((select t ~ '(Secret Event|Other Event|Kopi|kopi)' from everything), false, 'and no event or cafe name');
select is((select t ~* '(placing|"place"|"correct"|"total"|time_?secs)' from everything), false, 'and no score or placing');
select is((select t ~ 'Unrelated Person Qx' from everything), false, 'and nobody without an open item');

-- ============ writes: refusals write nothing ============
select is(t114.run_as('admin_ok', format('select public.admin_identity_merge(%L, %L, null)', t114.u(101), t114.u(102))), '22023|reason_required', 'a merge needs a reason');
select is(t114.run_as('admin_ok', format('select public.admin_identity_merge(%L, %L, ''other'')', t114.u(101), t114.u(101))), '22023|identity_self_merge', 'never with itself');
select is(t114.run_as('admin_ok', format('select public.admin_identity_merge(%L, %L, ''other'')', t114.u(101), t114.u(103))), '22023|identity_not_candidate', 'only a shown pair');
select is(t114.run_as('admin_ok', format('select public.admin_identity_unlink(%L, ''other'')', t114.u(203))), '22023|person_not_found', 'no unlink outside the open items');
select is(t114.run_as('admin_ok', 'select public.admin_dispute_decide(0, ''stands'', ''x'')'), '22023|dispute_not_found', 'unknown dispute');
select is(t114.run_as('admin_ok', 'select public.admin_dispute_decide(0, ''maybe'', ''x'')'), '22023|outcome_invalid', 'unknown outcome');
select is(t114.run_as('admin_ok', 'select public.admin_privacy_request_record(''erasure'', -5, current_date - 1, null)'), '22023|seduh_number_unknown', 'unknown number');
select is(t114.run_as('admin_ok', 'select public.admin_privacy_request_record(''erasure'', 1, current_date + 3, null)'), '22023|received_in_future', 'no future date');
select is((select count(*)::int from app.admin_audit_log where id > (select mid from t114.base)), 0, 'no refusal wrote an audit row');

-- ============ writes: success ============
select is(t114.run_as('admin_ok', format('select public.admin_identity_merge(%L, %L, ''duplicate_person'')', t114.u(101), t114.u(102))), 'ok', 'the merge runs');
select is((select status || ':' || merged_into from app.seduh_identities where id = t114.u(102)), 'merged:' || t114.u(101), 'the other side is a tombstone');
select is((select global_person_id from people where id = t114.u(202)), t114.u(101), 'its people moved');
select is((select count(*)::int from app.seduh_identity_merges where kept_id = t114.u(101) and merged_id = t114.u(102) and merged_by = t114.u(1)), 1, 'the ledger records it');

select is(t114.run_as('admin_ok', format('select public.admin_privacy_request_record(''erasure'', %s, current_date - 6, ''by email'')', (select n from t114.num))), 'ok', 'a request is recorded by number');
select t114.claims(t114.u(1), 'aal2', 10);
set local role authenticated;
create temp table req on commit drop as select * from public.admin_privacy_request_list();
reset role;
select is((select kind || '|' || (days_left between 23 and 25) from req where identity_id = t114.u(104)), 'erasure|true', 'with its 30-day clock');
select is(t114.run_as('admin_ok', format('select public.admin_privacy_request_step(%s, ''complete'', null)', (select request_id from req where identity_id = t114.u(104)))),
  'P0001|identity_account_open', 'erasure waits until the account is closed');
select is(t114.run_as('admin_ok', format('select public.admin_privacy_request_step(%s, ''close'', '''')', (select request_id from req where identity_id = t114.u(104)))),
  'P0001|reason_required', 'closing needs a reason');
select is(t114.run_as('admin_ok', format('select public.admin_privacy_request_step(%s, ''acknowledge'', null)', (select request_id from req where identity_id = t114.u(104)))), 'ok', 'acknowledged');

-- (fixture edits only: the person/organisation trigger refuses a writer with no membership)
set local session_replication_role = replica;
-- the roster entry was renamed after publishing: nothing matches the disputed result, but the link is still there
update public.event_entries set display_name = 'Renamed Since'
 where event_id = t114.u(30) and display_name = 'Claimed Holder Vw';
set local session_replication_role = origin;
select is(t114.run_as('admin_ok', format('select public.admin_dispute_decide(%s, ''link_wrong'', ''checked'')', (select dispute_id from disp where identity_id = t114.u(104)))), 'P0001|dispute_link_open', 'link_wrong is not recorded while the link remains');
set local session_replication_role = replica;
update public.event_entries set display_name = 'Claimed Holder Vw'
 where event_id = t114.u(30) and display_name = 'Renamed Since';
set local session_replication_role = origin;
select is(t114.run_as('admin_ok', format('select public.admin_dispute_decide(%s, ''stands'', null)', (select dispute_id from disp where identity_id = t114.u(104)))), 'P0001|reason_required', 'a decision needs a note');
set local session_replication_role = replica;
update app.seduh_accounts set closed_at = now() where id = t114.u(40);
set local session_replication_role = origin;
select is(t114.run_as('admin_ok', format('select public.admin_dispute_decide(%s, ''link_wrong'', ''checked'')', (select dispute_id from disp where identity_id = t114.u(104)))), '22023|dispute_not_found', 'a closed account''s dispute cannot be decided');
set local session_replication_role = replica;
update app.seduh_accounts set closed_at = null where id = t114.u(40);
set local session_replication_role = origin;
select is(t114.run_as('admin_ok', format('select public.admin_dispute_decide(%s, ''link_wrong'', ''checked'')', (select dispute_id from disp where identity_id = t114.u(104)))), 'ok', 'the dispute is decided');
select is((select global_person_id from people where id = t114.u(204)), null, 'link_wrong unlinked the roster person');
select is((select count(*)::int from app.person_link_blocks where person_id = t114.u(204)), 1, 'durably');
select is((select status from app.seduh_result_disputes where account_id = t114.u(40)), 'link_wrong', 'and recorded the outcome');

select is(
  (select string_agg(l.action || ' ' || (select string_agg(k, '+' order by k) from jsonb_object_keys(l.detail) k), ', ' order by l.id)
     from app.admin_audit_log l where l.id > (select mid from t114.base)),
  'identity.merge kept+merged+reason, privacy.request_record kind+request, privacy.request_acknowledge request+step, dispute.decide dispute+outcome',
  'one audit row per change, with pinned keys');

-- an opt-out blanks the name and keeps the phone as the suppression record
select lives_ok(format('select app.seduh_identity_opt_out(%L)', t114.u(101)), 'the opt-out helper runs for owner SQL');
select is((select count(*)::int from app.seduh_identities where id in (t114.u(101), t114.u(102)) and display_name is null and phone_e164 is not null), 2,
  'the name is blanked on the identity and its tombstone');

select throws_ok('select app.seduh_identity_opt_out(gen_random_uuid())', '22023', 'no such identity', 'an opt-out of an unknown id is not a silent success');

-- ============ the other guards and doors ============
-- 105 is the claimed holder's unclaimed twin; 106 and 107 are another pair, for the unlink
insert into app.seduh_identities (id, phone_e164, display_name, country_code, source, status) values
  (t114.u(105), '+6731140005', 'Claimed Holder Vw', 'SG', 'organiser_roster', 'active'),
  (t114.u(106), '+6731140006', 'Unlink Me Tu', 'BN', 'organiser_roster', 'active'),
  (t114.u(107), '+6731140007', 'Unlink Me Tu', 'BN', 'organiser_roster', 'active');
insert into people (id, org_id, display_name, phone, cafe) values
  (t114.u(206), t114.u(10), 'Unlink Me Tu', '+6731140006', 'Twin Cafe'),
  (t114.u(207), t114.u(11), 'Unlink Me Tu', '+6731140007', 'Twin Cafe');
select set_config('app.seduh_link_write', 'on', true);
update people set global_person_id = t114.u(106) where id = t114.u(206);
update people set global_person_id = t114.u(107) where id = t114.u(207);
select set_config('app.seduh_link_write', '', true);
create table t114.base2 as select coalesce(max(id), 0) as mid from app.admin_audit_log;

select is(t114.run_as('admin_ok', format('select public.admin_identity_merge(%L, %L, ''other'')', t114.u(105), t114.u(104))), 'P0001|identity_merged_claimed', 'a claimed identity is never absorbed');
select is(t114.run_as('admin_ok', format('select public.admin_identity_merge(%L, %L, ''other'')', t114.u(104), t114.u(105))), 'P0001|identity_open_request', 'no merge while a privacy request is open');
select throws_ok(format('select app.seduh_identity_merge_apply(%L, %L, null, ''other'')', t114.u(105), t114.u(101)), 'P0001', 'an opted-out identity is never merged', 'an opted-out identity stays out');
select is(t114.run_as('admin_ok', format('select public.admin_identity_unlink(%L, ''other'')', t114.u(206))), 'ok', 'an unlink of an open item runs');
select is(t114.run_as('admin_ok', format('select public.admin_identity_not_duplicate(%L, %L)', t114.u(104), t114.u(105))), 'ok', 'a pair is set aside');
insert into app.seduh_result_disputes (account_id, event_id, result_key) values (t114.u(40), t114.u(30), repeat('a', 32));
select is(t114.run_as('admin_ok', format('select public.admin_dispute_decide(%s, ''stands'', ''checked'')', (select id from app.seduh_result_disputes where result_key = repeat('a', 32)))), 'ok', 'a result can be upheld');
select is((select string_agg(action, ', ' order by id) from app.admin_audit_log where id > (select mid from t114.base2)),
  'identity.unlink, identity.not_duplicate, dispute.decide', 'each of those wrote its audit row');

select * from finish();
rollback;
