-- Who the platform admins are (migration 20261212110000_admin_list_admins.sql).
-- Proves: every caller but a platform admin at aal2 with a fresh TOTP is refused with the SQLSTATE and hint the console translates;
-- a row is exactly four fields (email, is_caller, factor_enrolled_at, login_active) with no id or secret; the caller, an enrolled
-- factor and a banned login are reported right; an ordinary user is never listed; the read writes no audit row.
begin;
select plan(22);
create schema t104;
grant usage on schema t104 to anon, authenticated, service_role;
create function t104.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00001040' || lpad(n::text, 4, '0'))::uuid
$$;

create function t104.claims(uid uuid, aal text, totp_age int default null) returns void language plpgsql as $$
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

create function t104.run_as(kind text, stmt text) returns text language plpgsql as $$
declare res text; h text;
begin
  if kind = 'anon' then
    perform set_config('role', 'anon', true);
    perform t104.claims(null, null);
  else
    perform set_config('role', 'authenticated', true);
    if kind = 'nonadmin' then perform t104.claims(t104.u(2), 'aal2', 10);
    elsif kind = 'admin_aal1' then perform t104.claims(t104.u(1), 'aal1');
    elsif kind = 'admin_no_totp' then perform t104.claims(t104.u(1), 'aal2');
    elsif kind = 'admin_stale_totp' then perform t104.claims(t104.u(1), 'aal2', 7200);
    elsif kind = 'admin_ok' then perform t104.claims(t104.u(1), 'aal2', 10);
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
create function t104.fetch() returns jsonb language plpgsql as $$
declare res jsonb;
begin
  perform set_config('role', 'authenticated', true);
  perform t104.claims(t104.u(1), 'aal2', 10);
  select public.admin_list_admins() into res;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return res;
end $$;
grant execute on function t104.claims(uuid, text, int), t104.run_as(text, text), t104.fetch() to anon, authenticated, service_role;

-- ============ fixtures (as postgres) ============
-- 1: the caller, an enrolled factor (and an older UNVERIFIED one that must not count); 2: an ordinary user;
-- 3: an admin with no factor; 4: an admin whose login is banned
insert into auth.users (id, email, banned_until) values
  (t104.u(1), 't104-a-caller@test.seduh-next', null), (t104.u(2), 't104-plain@test.seduh-next', null),
  (t104.u(3), 't104-b-nofactor@test.seduh-next', null), (t104.u(4), 't104-c-banned@test.seduh-next', now() + interval '1 day');
insert into app.platform_admins (user_id, note) values (t104.u(1), 't104'), (t104.u(3), 't104'), (t104.u(4), 't104');
insert into auth.sessions (id, user_id, aal) values (t104.u(1), t104.u(1), 'aal2'), (t104.u(2), t104.u(2), 'aal2');
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret) values
  (t104.u(11), t104.u(1), 't104 old', 'totp', 'unverified', '2026-01-01 00:00:00+00', now(), 'SECRETONE'),
  (t104.u(12), t104.u(1), 't104 app', 'totp', 'verified', '2026-03-01 00:00:00+00', now(), 'SECRETTWO');
create table t104.base as select coalesce(max(id), 0) as mid from app.admin_audit_log;

-- ============ the gate ============
select is(t104.run_as(k, 'select public.admin_list_admins()'), e, 'admin_list_admins as ' || k || ' -> ' || e)
from (values ('anon', '42501|'), ('nonadmin', '42501|admin_required'), ('admin_aal1', '42501|admin_mfa_required'),
             ('admin_no_totp', '42501|admin_mfa_required'), ('admin_stale_totp', '42501|admin_mfa_required')) as t(k, e);
select is(t104.run_as('admin_ok', 'select public.admin_list_admins()'), 'ok', 'an admin can read it');

-- ============ the rows ============
create table t104.ans as select t104.fetch() as body;
create function t104.row_of(n int) returns jsonb language sql stable as $$
  select x from t104.ans a, jsonb_array_elements(a.body) x
   where x ->> 'email' = (select email from auth.users where id = t104.u(n)) $$;
select is((select array(select jsonb_object_keys(t104.row_of(1)) order by 1)),
  array['email', 'factor_enrolled_at', 'is_caller', 'login_active'], 'a row is exactly four fields: no id, factor id or secret');
select is((select count(*)::int from t104.ans a, jsonb_array_elements(a.body) x where x ->> 'email' like 't104-%'), 3,
  'the three admins are listed');
select is(t104.row_of(2), null, 'an ordinary user is never listed');
select is((t104.row_of(1) ->> 'is_caller')::boolean, true, 'the caller is marked');
select is((t104.row_of(3) ->> 'is_caller')::boolean, false, 'another admin is not the caller');
select is((t104.row_of(1) ->> 'factor_enrolled_at')::timestamptz, '2026-03-01 00:00:00+00'::timestamptz,
  'the enrolment date is the oldest VERIFIED factor (an unverified one does not count)');
select is(t104.row_of(3) ->> 'factor_enrolled_at', null, 'an admin with no factor has no enrolment date');
select is((t104.row_of(1) ->> 'login_active')::boolean, true, 'an active login is active');
select is((t104.row_of(4) ->> 'login_active')::boolean, false, 'a banned login is not active');
select is((select count(*)::int from t104.ans where body::text ~* '(SECRETONE|SECRETTWO|00000000-0000-0000-0000-00001040)'), 0,
  'no secret and no id in the answer');
select is((select count(*)::int from app.admin_audit_log where id > (select mid from t104.base)), 0, 'the read wrote no audit row');
select is((select p.provolatile::text from pg_proc p where p.oid = 'public.admin_list_admins()'::regprocedure), 's', 'it is STABLE');
select is((select p.prosecdef and p.proconfig @> array['search_path=""'] from pg_proc p where p.oid = 'public.admin_list_admins()'::regprocedure),
  true, 'it is SECURITY DEFINER with the search path pinned');
select is(has_function_privilege('anon', 'public.admin_list_admins()', 'execute'), false, 'anon has no execute');
select is(has_function_privilege('authenticated', 'public.admin_list_admins()', 'execute'), true,
  'authenticated may call it (the gate refuses non-admins)');
select is(has_function_privilege('service_role', 'public.admin_list_admins()', 'execute'), false, 'service_role has no execute');

select * from finish();
rollback;
