-- Admin World W8 (migration 20261228100000_admin_world_w8.sql): the Seduh ID kinds in admin_attention_list() and the exact
-- Seduh number lookup. Proves: both refuse every caller but a platform admin with a fresh second factor; the new attention rows
-- carry counts and dates only (no name, number, id, phone or event name); the number lookup answers only for a person in an
-- open item, with the same empty answer for a number that does not exist or has no open item; neither writes an audit row.
begin;
select plan(23);

create schema t117;
grant usage on schema t117 to anon, authenticated, service_role;
create function t117.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000117' || lpad(n::text, 4, '0'))::uuid
$$;
create function t117.claims(uid uuid, aal text, totp_age int default null) returns void language plpgsql as $$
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
create function t117.run_as(kind text, stmt text) returns text language plpgsql as $$
declare res text; h text;
begin
  if kind = 'anon' then
    perform set_config('role', 'anon', true);
    perform t117.claims(null, null);
  else
    perform set_config('role', 'authenticated', true);
    if kind = 'nonadmin' then perform t117.claims(t117.u(2), 'aal2', 10);
    elsif kind = 'admin_aal1' then perform t117.claims(t117.u(1), 'aal1');
    elsif kind = 'admin_no_totp' then perform t117.claims(t117.u(1), 'aal2');
    elsif kind = 'admin_stale_totp' then perform t117.claims(t117.u(1), 'aal2', 7200);
    elsif kind = 'admin_ok' then perform t117.claims(t117.u(1), 'aal2', 10);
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
-- one row of the statement as jsonb (null when it returns nothing), read as the admin
create function t117.fetch(stmt text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform set_config('role', 'authenticated', true);
  perform t117.claims(t117.u(1), 'aal2', 10);
  execute 'select to_jsonb(x) from (' || stmt || ') x' into r;
  perform set_config('role', 'none', true);
  return r;
end $$;
grant execute on function t117.claims(uuid, text, int), t117.run_as(text, text), t117.fetch(text) to anon, authenticated, service_role;

insert into auth.users (id, email) values
  (t117.u(1), 't117-admin@test.seduh-next'), (t117.u(2), 't117-nonadmin@test.seduh-next'),
  (t117.u(4), 't117-claimed@test.seduh-next'), (t117.u(5), 't117-quiet@test.seduh-next');
insert into app.platform_admins (user_id, note) values (t117.u(1), 't117 admin');
insert into auth.sessions (id, user_id, aal) values (t117.u(1), t117.u(1), 'aal2'), (t117.u(2), t117.u(2), 'aal2');

insert into orgs (id, name, slug) values (t117.u(10), 'T117 Roasters', 't117-roasters'), (t117.u(11), 'T117 Guild', 't117-guild');
-- 101/102: a duplicate pair. 104: claimed, disputes a result and has a privacy request. 105: claimed, nothing open.
insert into app.seduh_identities (id, phone_e164, display_name, country_code, source, status) values
  (t117.u(101), '+6731170001', 'Hanif Testname', 'BN', 'organiser_roster', 'active'),
  (t117.u(102), '+6731170002', 'Hanif  testname', 'BN', 'organiser_roster', 'active'),
  (t117.u(104), '+6731170004', 'Claimed Holder Vw', 'SG', 'organiser_roster', 'active'),
  (t117.u(105), '+6731170005', 'Quiet Holder Zq', 'MY', 'organiser_roster', 'active');
insert into people (id, org_id, display_name, phone, cafe) values
  (t117.u(201), t117.u(10), 'Hanif Testname', '+6731170001', 'Kopi T117'),
  (t117.u(202), t117.u(11), 'Hanif testname', '+6731170002', 'kopi t117'),
  (t117.u(204), t117.u(10), 'Claimed Holder Vw', '+6731170004', 'Holder Cafe'),
  (t117.u(205), t117.u(10), 'Quiet Holder Zq', '+6731170005', 'Quiet Cafe');
select set_config('app.seduh_link_write', 'on', true);
update people set global_person_id = t117.u(101) where id = t117.u(201);
update people set global_person_id = t117.u(102) where id = t117.u(202);
update people set global_person_id = t117.u(104) where id = t117.u(204);
update people set global_person_id = t117.u(105) where id = t117.u(205);
select set_config('app.seduh_link_write', '', true);
insert into events (id, org_id, name, format, event_date) values (t117.u(30), t117.u(10), 'Secret Event T117', 'cup_taster', current_date);
insert into event_entries (event_id, person_id, display_name, cafe) values
  (t117.u(30), t117.u(201), 'Hanif Testname', 'Kopi T117'), (t117.u(30), t117.u(204), 'Claimed Holder Vw', 'Holder Cafe'),
  (t117.u(30), t117.u(205), 'Quiet Holder Zq', 'Quiet Cafe');
insert into public.public_results (org_id, event_id, payload) values (t117.u(10), t117.u(30), jsonb_build_object(
  'format', 'cup_taster', 'eventName', 'Secret Event T117', 'standings', jsonb_build_array(jsonb_build_object(
    'place', 1, 'name', 'Claimed Holder Vw', 'cafe', 'Holder Cafe', 'round', 'Final', 'correct', 6, 'total', 6, 'timeSecs', 90))));
insert into app.seduh_accounts (id, identity_id, user_id, handle, claim_method, adult_attested_at) values
  (t117.u(40), t117.u(104), t117.u(4), 't117-holder', 'organiser_link', now()),
  (t117.u(41), t117.u(105), t117.u(5), 't117-quiet', 'organiser_link', now());
insert into app.seduh_result_disputes (account_id, event_id, result_key)
values (t117.u(40), t117.u(30), app.seduh_result_key(t117.u(30), 'Claimed Holder Vw', 'Holder Cafe'));
insert into app.seduh_privacy_requests (identity_id, kind, received_on, created_by)
values (t117.u(104), 'access', (now() at time zone 'Asia/Brunei')::date - 5, t117.u(1));
create table t117.base as select coalesce(max(id), 0) as mid from app.admin_audit_log;
create table t117.num as select
  (select founding_number from app.seduh_accounts where id = t117.u(40)) as open_n,
  (select founding_number from app.seduh_accounts where id = t117.u(41)) as quiet_n;
grant select on t117.base, t117.num to authenticated;

-- ============ the gate ============
select is(t117.run_as(k, 'select * from public.' || f), e, f || ' as ' || k || ' -> ' || e)
from (values ('admin_attention_list()'), ('admin_identity_find_number(2)')) as fn(f)
cross join (values ('anon', '42501|'), ('nonadmin', '42501|admin_required'), ('admin_aal1', '42501|admin_mfa_required'),
                   ('admin_no_totp', '42501|admin_mfa_required'), ('admin_stale_totp', '42501|admin_mfa_required')) as t(k, e);
select is(t117.run_as('admin_ok', 'select public.admin_attention_list()'), 'ok', 'an admin can read the list');
select is(t117.run_as('admin_ok', 'select * from public.admin_identity_find_number(2)'), 'ok', 'an admin can look a number up');

-- ============ the new attention rows ============
create temp table att on commit drop as select t117.fetch('select public.admin_attention_list() as a') -> 'a' as a;
select is((select (x ->> 'count')::int > 0 and (x ->> 'strong') is not null from att, jsonb_array_elements(a) x
            where x ->> 'kind' = 'identity_candidates'), true, 'a possible duplicate is counted, with its strong count');
select is((select (x ->> 'count')::int from att, jsonb_array_elements(a) x where x ->> 'kind' = 'disputes'), 1, 'the pending dispute is counted');
select ok((select x ->> 'opened_at' is not null from att, jsonb_array_elements(a) x where x ->> 'kind' = 'disputes'),
  'with when the oldest was raised');
select is((select (x ->> 'count')::int from att, jsonb_array_elements(a) x where x ->> 'kind' = 'privacy_requests'), 1,
  'the open privacy request is counted');
select is((select ((x ->> 'due_at')::timestamptz at time zone 'Asia/Brunei')::date from att, jsonb_array_elements(a) x
            where x ->> 'kind' = 'privacy_requests'), (now() at time zone 'Asia/Brunei')::date + 25,
  'its 30-day clock ends 30 days after it was received');
select is((select array(select jsonb_object_keys(x) order by 1) from att, jsonb_array_elements(a) x where x ->> 'kind' = 'disputes'),
  array['count', 'due_at', 'kind', 'opened_at', 'org_id', 'ref_id'], 'a Seduh ID row has counts and dates only');
select is((select count(*)::int from att where a::text ~* '(Hanif|Claimed Holder|Secret Event|t117|\+673)'), 0,
  'no name, event name, email or phone in the list');

-- ============ the number lookup ============
select is(t117.fetch('select identity_id::text as i from public.admin_identity_find_number(' || (select open_n from t117.num) || ')') ->> 'i',
  t117.u(104)::text, 'a person with an open item is found by number');
select is(t117.fetch('select identity_id::text as i from public.admin_identity_find_number(' || (select quiet_n from t117.num) || ')') ->> 'i',
  t117.u(105)::text, 'a person with an account but no open item is found by number too (28 Dec 2026)');
select is(t117.fetch('select identity_id::text as i from public.admin_identity_find_number(2147483000)'), null,
  'an unknown number gives the same nothing');
select is((select count(*)::int from app.admin_audit_log where id > (select mid from t117.base)), 0, 'the reads wrote no audit row');

select * from finish();
rollback;
