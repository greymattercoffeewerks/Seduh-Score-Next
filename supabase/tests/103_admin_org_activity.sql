-- The Organisations table's activity read (migration 20261209110000_admin_org_activity.sql).
-- Proves: every caller but a platform admin at aal2 with a fresh TOTP is refused with the SQLSTATE and hint the console translates;
-- the row shape is fixed and holds NO name, email or phone; the flags and counts are right for a fixture; the read writes no audit row.
begin;
select plan(24);
create schema t103;
grant usage on schema t103 to anon, authenticated, service_role;
create function t103.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00001030' || lpad(n::text, 4, '0'))::uuid
$$;

create function t103.claims(uid uuid, aal text, totp_age int default null) returns void language plpgsql as $$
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

create function t103.run_as(kind text, stmt text) returns text language plpgsql as $$
declare res text; h text;
begin
  if kind = 'anon' then
    perform set_config('role', 'anon', true);
    perform t103.claims(null, null);
  else
    perform set_config('role', 'authenticated', true);
    if kind = 'nonadmin' then perform t103.claims(t103.u(2), 'aal2', 10);
    elsif kind = 'admin_aal1' then perform t103.claims(t103.u(1), 'aal1');
    elsif kind = 'admin_no_totp' then perform t103.claims(t103.u(1), 'aal2');
    elsif kind = 'admin_stale_totp' then perform t103.claims(t103.u(1), 'aal2', 7200);
    elsif kind = 'admin_ok' then perform t103.claims(t103.u(1), 'aal2', 10);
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
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return res;
end $$;
-- the answer of a call as the admin (the functions return jsonb)
create table t103.answer (name text primary key, body jsonb);
grant all on t103.answer to authenticated;
create function t103.fetch(fn text) returns jsonb language plpgsql as $$
declare res jsonb;
begin
  perform set_config('role', 'authenticated', true);
  perform t103.claims(t103.u(1), 'aal2', 10);
  execute format('select %s', fn) into res;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return res;
end $$;
grant execute on function t103.claims(uuid, text, int), t103.run_as(text, text), t103.fetch(text) to anon, authenticated, service_role;

-- ============ fixtures (as postgres) ============
insert into auth.users (id, email) values
  (t103.u(1), 't103-admin@test.seduh-next'), (t103.u(2), 't103-nonadmin@test.seduh-next');
insert into app.platform_admins (user_id, note) values (t103.u(1), 't103 admin');
insert into auth.sessions (id, user_id, aal) values (t103.u(1), t103.u(1), 'aal2'), (t103.u(2), t103.u(2), 'aal2');
create table t103.base as select coalesce(max(id), 0) as mid from app.admin_audit_log;
-- org 100: a live real event and two people; org 101: only a test event; org 102: no events; org 103: an ended real event
insert into orgs (id, name, slug) values
  (t103.u(100), 'T103 Secret Live Org', 't103-live'), (t103.u(101), 'T103 Test Org', 't103-test'),
  (t103.u(102), 'T103 Empty Org', 't103-empty'), (t103.u(103), 'T103 Done Org', 't103-done');
insert into events (id, org_id, format, name, status, is_test, event_date) values
  (t103.u(110), t103.u(100), 'cup_taster', 'T103 Secret Event Name', 'running', false, current_date),
  (t103.u(111), t103.u(101), 'cup_taster', 'T103 Test Event', 'running', true, current_date),
  (t103.u(113), t103.u(103), 'btc', 'T103 Done Event', 'concluded', false, current_date);
update events set ended_at = now(), ended_via = 'concluded' where id = t103.u(113);
insert into people (org_id, display_name, phone) values
  (t103.u(100), 'T103 Secret Person One', '+6738103001'), (t103.u(100), 'T103 Secret Person Two', '+6738103002');

-- ============ the gate ============
select is(t103.run_as(k, 'select public.admin_org_activity()'), e, 'admin_org_activity as ' || k || ' -> ' || e)
from (values ('anon', '42501|'), ('nonadmin', '42501|admin_required'), ('admin_aal1', '42501|admin_mfa_required'),
             ('admin_no_totp', '42501|admin_mfa_required'), ('admin_stale_totp', '42501|admin_mfa_required')) as t(k, e);
select is(t103.run_as('admin_ok', 'select public.admin_org_activity()'), 'ok', 'an admin can read it');

-- ============ the shape and the flags ============
create table t103.act as select t103.fetch('public.admin_org_activity()') as body;
select is((select array(select jsonb_object_keys(x) order by 1) from t103.act a, jsonb_array_elements(a.body) x limit 1),
  array['all_test', 'last_active_at', 'live_now', 'org_id', 'people_count'], 'a row is five fields: id, a date, two flags and a count');
select is((select count(*)::int from t103.act a, jsonb_array_elements(a.body) x
            where (x ->> 'org_id')::uuid in (t103.u(100), t103.u(101), t103.u(102), t103.u(103))), 4, 'every organisation has exactly one row');
create function t103.row_of(n int) returns jsonb language sql stable as $$
  select x from t103.act a, jsonb_array_elements(a.body) x where (x ->> 'org_id')::uuid = t103.u(n) $$;
select is((t103.row_of(100) ->> 'live_now')::boolean, true, 'a running real event is live now');
select is((t103.row_of(100) ->> 'people_count')::int, 2, 'the roster is a count');
select is((t103.row_of(100) ->> 'all_test')::boolean, false, 'a real event is not all test');
select is((t103.row_of(101) ->> 'live_now')::boolean, false, 'a running TEST event is not live now');
select is((t103.row_of(101) ->> 'all_test')::boolean, true, 'an organisation with only test events is all test');
select is((t103.row_of(102) ->> 'all_test')::boolean, false, 'an organisation with no events is not all test');
select is(t103.row_of(102) ->> 'last_active_at', null, 'no events means no last active');
select is((t103.row_of(102) ->> 'people_count')::int, 0, 'no roster is zero people');
select is((t103.row_of(103) ->> 'live_now')::boolean, false, 'an ended event is not live');
select isnt(t103.row_of(103) ->> 'last_active_at', null, 'an organisation with an event has a last active time');

select is((select count(*)::int from t103.act where body::text ~* '(T103 Secret|t103-admin|t103-nonadmin|\+673)'), 0, 'no name, email or phone in the answer');
select is((select count(*)::int from app.admin_audit_log where id > (select mid from t103.base)), 0, 'the read wrote no audit row');
select is((select p.provolatile::text from pg_proc p where p.oid = 'public.admin_org_activity()'::regprocedure), 's', 'it is STABLE');
select is((select p.prosecdef and p.proconfig @> array['search_path=""'] from pg_proc p where p.oid = 'public.admin_org_activity()'::regprocedure), true, 'it is SECURITY DEFINER with the search path pinned');
select is(has_function_privilege('anon', 'public.admin_org_activity()', 'execute'), false, 'anon has no execute');
select is(has_function_privilege('authenticated', 'public.admin_org_activity()', 'execute'), true, 'authenticated may call it (the gate refuses non-admins)');

select * from finish();
rollback;
