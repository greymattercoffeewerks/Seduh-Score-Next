-- Admin World: the results_review kind in public.admin_attention_list() (migration 20270104100000).
--   * only a platform admin with a fresh second factor reads the list (unchanged: anon, a non-admin, aal1, a stale TOTP are refused)
--   * no submission waiting: no results_review row
--   * two submitted results: one row with count 2 and opened_at = the oldest submitted_at, and only counts and dates in it
--   * an approved or rejected submission is not counted
--   * no organisation, event, placing or person in the row; the read writes no audit row
begin;
select plan(13);


create schema t125;
grant usage on schema t125 to anon, authenticated, service_role;
create function t125.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000125' || lpad(n::text, 4, '0'))::uuid
$$;
create function t125.claims(uid uuid, aal text, totp_age int default null) returns void language plpgsql as $$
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
-- kind: anon | a (organiser of org A) | b (organiser of org B) | c (nobody) | admin | admin_aal1 | admin_stale | nonadmin
create function t125.as_kind(kind text) returns void language plpgsql as $$
begin
  if kind = 'anon' then
    perform set_config('role', 'anon', true);
    perform t125.claims(null, null);
  elsif kind = 'service' then
    perform set_config('role', 'service_role', true);
    perform t125.claims(null, null);
  else
    perform set_config('role', 'authenticated', true);
    if kind = 'a' then perform t125.claims(t125.u(1), 'aal1');
    elsif kind = 'b' then perform t125.claims(t125.u(2), 'aal1');
    elsif kind = 'c' then perform t125.claims(t125.u(3), 'aal1');
    elsif kind = 'admin' then perform t125.claims(t125.u(4), 'aal2', 10);
    elsif kind = 'admin_aal1' then perform t125.claims(t125.u(4), 'aal1');
    elsif kind = 'admin_stale' then perform t125.claims(t125.u(4), 'aal2', 7200);
    elsif kind = 'nonadmin' then perform t125.claims(t125.u(5), 'aal2', 10);
    else raise exception 'unknown caller kind %', kind;
    end if;
  end if;
end $$;
-- the SQLSTATE and hint a statement was refused with, or 'ok'
create function t125.run_as(kind text, stmt text) returns text language plpgsql as $$
declare res text; h text;
begin
  perform t125.as_kind(kind);
  begin
    execute stmt;
    res := 'ok';
  exception when others then
    get stacked diagnostics h = pg_exception_hint;
    res := sqlstate || '|' || case when h ~ '^[a-z_]+$' then h else '' end;
  end;
  perform set_config('role', 'none', true);
  return res;
end $$;
create function t125.val(kind text, stmt text) returns text language plpgsql as $$
declare r text;
begin
  perform t125.as_kind(kind);
  execute stmt into r;
  perform set_config('role', 'none', true);
  return r;
end $$;
-- a submit_results_only call as `kind` for org A or B with a compact argument list; returns the jsonb answer as text
create function t125.submit(kind text, org uuid, ev uuid, event_json text, placings_json text, consent boolean default true)
returns text language plpgsql as $$
declare r text;
begin
  perform t125.as_kind(kind);
  r := public.submit_results_only(org, ev, event_json::jsonb, placings_json::jsonb, consent)::text;
  perform set_config('role', 'none', true);
  return r;
exception when others then
  perform set_config('role', 'none', true);
  raise;
end $$;
grant execute on function t125.claims(uuid, text, int), t125.as_kind(text), t125.run_as(text, text), t125.val(text, text),
  t125.submit(text, uuid, uuid, text, text, boolean) to anon, authenticated, service_role;

insert into auth.users (id, email) values
  (t125.u(1), 't125-a@test.seduh-next'), (t125.u(2), 't125-b@test.seduh-next'), (t125.u(3), 't125-c@test.seduh-next'),
  (t125.u(4), 't125-admin@test.seduh-next'), (t125.u(5), 't125-nonadmin@test.seduh-next');
insert into app.platform_admins (user_id, note) values (t125.u(4), 't125 admin');
insert into auth.sessions (id, user_id, aal) values (t125.u(4), t125.u(4), 'aal2'), (t125.u(5), t125.u(5), 'aal2');
insert into orgs (id, name, slug) values (t125.u(10), 'T125 Alpha', 't125-alpha'), (t125.u(11), 'T125 Beta', 't125-beta');
insert into org_members (org_id, user_id, role) values
  (t125.u(10), t125.u(1), 'organiser'), (t125.u(11), t125.u(2), 'organiser');

create function t125.oldest() returns timestamptz language sql stable security definer as $$
  select min(submitted_at) from public.results_only_submissions where status = 'submitted' $$;
grant execute on function t125.oldest() to authenticated;
create table t125.base as select coalesce(max(id), 0) as mid from app.admin_audit_log;
grant select on t125.base to authenticated;

-- ============ the door ============
select is(t125.run_as(k, 'select public.admin_attention_list()'), e, 'admin_attention_list as ' || k || ' -> ' || e)
from (values ('anon', '42501|'), ('nonadmin', '42501|admin_required'), ('admin_aal1', '42501|admin_mfa_required'),
             ('admin_stale', '42501|admin_mfa_required'), ('admin', 'ok')) as t(k, e);

-- ============ nothing waiting ============
select is(t125.val('admin', $$select count(*)::text from jsonb_array_elements(public.admin_attention_list()) x where x ->> 'kind' = 'results_review'$$),
  '0', 'no submission waiting gives no results_review row');

-- ============ two waiting ============
select t125.submit('a', t125.u(10), null, '{"name":"T125 Secret Cup"}', '[{"place":1,"name":"T125 Winner"}]');
select t125.submit('b', t125.u(11), null, '{"name":"T125 Beta Final"}', '[{"place":1,"name":"T125 Cy"}]');
update public.results_only_submissions set submitted_at = now() - interval '3 days' where org_id = t125.u(10);

select is(t125.val('admin', $$select (x ->> 'count') from jsonb_array_elements(public.admin_attention_list()) x where x ->> 'kind' = 'results_review'$$),
  '2', 'two submitted results are counted');
select is(t125.val('admin', $$select ((x ->> 'opened_at')::timestamptz = t125.oldest())::text
                           from jsonb_array_elements(public.admin_attention_list()) x where x ->> 'kind' = 'results_review'$$),
  'true', 'opened_at is when the oldest was submitted');
select is(t125.val('admin', $$select array_to_string(array(select jsonb_object_keys(x) order by 1), ',')
                           from jsonb_array_elements(public.admin_attention_list()) x where x ->> 'kind' = 'results_review'$$),
  'count,due_at,kind,opened_at,org_id,ref_id', 'the row carries a count and dates only');
select is(t125.val('admin', $$select (public.admin_attention_list()::text ~* '(T125|Alpha|Beta|Secret|Winner)')::text$$),
  'false', 'no organisation, event or placing name in the list');

-- ============ a reviewed one is not counted ============
update public.results_only_submissions set status = 'rejected', reviewed_at = now() where org_id = t125.u(11);
select is(t125.val('admin', $$select (x ->> 'count') from jsonb_array_elements(public.admin_attention_list()) x where x ->> 'kind' = 'results_review'$$),
  '1', 'a rejected submission is no longer counted');
update public.results_only_submissions set status = 'approved', reviewed_at = now() where org_id = t125.u(10);
select is(t125.val('admin', $$select count(*)::text from jsonb_array_elements(public.admin_attention_list()) x where x ->> 'kind' = 'results_review'$$),
  '0', 'once none is waiting the row is gone');

select is((select count(*)::int from app.admin_audit_log where id > (select mid from t125.base)), 0, 'the reads wrote no audit row');

select * from finish();
rollback;
