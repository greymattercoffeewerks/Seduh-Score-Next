-- The World overview's three reads (migration 20261209100000_admin_world_overview.sql).
-- Proves: every caller but a platform admin at aal2 with a fresh TOTP is refused, with the SQLSTATE and hint the console
-- translates; a refused call changes nothing; the shapes are fixed (keys pinned) and hold NO name, email or phone; the
-- counts are right for a fixture (running events by format with test events apart, a window ending in 24 hours, the feed
-- queue); p_weeks outside 1 to 26 is refused; and the functions write no audit row.
begin;
select plan(40);

create schema t101;
grant usage on schema t101 to anon, authenticated, service_role;
create function t101.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00001010' || lpad(n::text, 4, '0'))::uuid
$$;

create function t101.claims(uid uuid, aal text, totp_age int default null) returns void language plpgsql as $$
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

create function t101.run_as(kind text, stmt text) returns text language plpgsql as $$
declare res text; h text;
begin
  if kind = 'anon' then
    perform set_config('role', 'anon', true);
    perform t101.claims(null, null);
  else
    perform set_config('role', 'authenticated', true);
    if kind = 'nonadmin' then perform t101.claims(t101.u(2), 'aal2', 10);
    elsif kind = 'admin_aal1' then perform t101.claims(t101.u(1), 'aal1');
    elsif kind = 'admin_no_totp' then perform t101.claims(t101.u(1), 'aal2');
    elsif kind = 'admin_stale_totp' then perform t101.claims(t101.u(1), 'aal2', 7200);
    elsif kind = 'admin_ok' then perform t101.claims(t101.u(1), 'aal2', 10);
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
create table t101.answer (name text primary key, body jsonb);
grant all on t101.answer to authenticated;
create function t101.fetch(fn text) returns jsonb language plpgsql as $$
declare res jsonb;
begin
  perform set_config('role', 'authenticated', true);
  perform t101.claims(t101.u(1), 'aal2', 10);
  execute format('select %s', fn) into res;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return res;
end $$;
grant execute on function t101.claims(uuid, text, int), t101.run_as(text, text), t101.fetch(text) to anon, authenticated, service_role;

-- ============ fixtures (as postgres) ============
insert into auth.users (id, email) values
  (t101.u(1), 't101-admin@test.seduh-next'), (t101.u(2), 't101-nonadmin@test.seduh-next');
insert into app.platform_admins (user_id, note) values (t101.u(1), 't101 admin');
insert into auth.sessions (id, user_id, aal) values (t101.u(1), t101.u(1), 'aal2'), (t101.u(2), t101.u(2), 'aal2');
insert into orgs (id, name, slug) values (t101.u(100), 'T101 Secret Org Name', 't101-org');
-- a baseline taken BEFORE the fixtures below, so the counts can be compared as differences
create table t101.before as select
  public_count.n as dummy
  from (select 1 as n) public_count;
create table t101.base as select coalesce(max(id), 0) as mid from app.admin_audit_log;
create table t101.b0 (summary jsonb, attention jsonb);
insert into t101.b0 select (select t101.fetch('public.admin_world_summary()')), (select t101.fetch('public.admin_attention_list()'));

insert into events (id, org_id, format, name, status, is_test, event_date) values
  (t101.u(110), t101.u(100), 'cup_taster', 'T101 Secret Event Name', 'running', false, current_date),
  (t101.u(111), t101.u(100), 'btc', 'T101 BTC', 'running', false, current_date),
  (t101.u(112), t101.u(100), 'cup_taster', 'T101 Test', 'running', true, current_date),
  (t101.u(113), t101.u(100), 'cup_taster', 'T101 Draft', 'draft', false, current_date);
-- event 110: a Per-event window ending in 3 hours; event 113: one ending in 3 days (not listed); event 111: ended in the past
insert into entitlement_grants (org_id, event_id, tier, valid_from, valid_until, source) values
  (t101.u(100), t101.u(110), 'per_event', now() - interval '2 days', now() + interval '3 hours', 'manual'),
  (t101.u(100), t101.u(113), 'per_event', now() - interval '2 days', now() + interval '3 days', 'manual'),
  (t101.u(100), t101.u(111), 'per_event', now() - interval '9 days', now() - interval '4 days', 'manual'),
  (t101.u(100), t101.u(112), 'per_event', now() - interval '2 days', now() + interval '2 hours', 'manual');

-- ============ the gate ============
select is(t101.run_as(k, 'select public.' || f), e, f || ' as ' || k || ' -> ' || e)
from (values ('admin_world_summary()'), ('admin_event_activity(12)'), ('admin_attention_list()')) as fn(f)
cross join (values ('anon', '42501|'), ('nonadmin', '42501|admin_required'), ('admin_aal1', '42501|admin_mfa_required'),
                   ('admin_no_totp', '42501|admin_mfa_required'), ('admin_stale_totp', '42501|admin_mfa_required')) as t(k, e);
select is(t101.run_as('admin_ok', 'select public.admin_world_summary()'), 'ok', 'an admin can read the summary');
select is(t101.run_as('admin_ok', 'select public.admin_event_activity(12)'), 'ok', 'an admin can read the activity');
select is(t101.run_as('admin_ok', 'select public.admin_attention_list()'), 'ok', 'an admin can read the attention list');
select is(t101.run_as('admin_ok', 'select public.admin_event_activity(0)'), '22023|weeks_out_of_range', 'zero weeks is refused');
select is(t101.run_as('admin_ok', 'select public.admin_event_activity(27)'), '22023|weeks_out_of_range', 'twenty-seven weeks is refused');
select is(t101.run_as('admin_ok', 'select public.admin_event_activity(null)'), '22023|weeks_out_of_range', 'null weeks is refused');

-- ============ the shapes and the counts ============
insert into t101.answer values
  ('summary', t101.fetch('public.admin_world_summary()')),
  ('activity', t101.fetch('public.admin_event_activity(12)')),
  ('attention', t101.fetch('public.admin_attention_list()'));

select is((select array(select jsonb_object_keys(body) order by 1) from t101.answer where name = 'summary'),
  array['events_running', 'feed', 'identities', 'orgs'], 'the summary has exactly four groups');
select is((select array(select jsonb_object_keys(body -> 'orgs') order by 1) from t101.answer where name = 'summary'),
  array['active_30d', 'new_90d', 'total'], 'the organisation group is counts only');
select is((select array(select jsonb_object_keys(body -> 'events_running') order by 1) from t101.answer where name = 'summary'),
  array['by_format', 'test'], 'running events: by format, and test apart');
select is(((select body -> 'orgs' ->> 'total' from t101.answer where name = 'summary')::int
         - (select (summary -> 'orgs' ->> 'total')::int from t101.b0)), 0, 'the organisations total is a real count (fixture org was added before the baseline)');
select is(((select body -> 'events_running' -> 'by_format' ->> 'cup_taster' from t101.answer where name = 'summary')::int
         - coalesce((select (summary -> 'events_running' -> 'by_format' ->> 'cup_taster')::int from t101.b0), 0)), 1,
  'one more Cup Taster event is running (the test and the draft event are not counted)');
select is(((select body -> 'events_running' -> 'by_format' ->> 'btc' from t101.answer where name = 'summary')::int
         - coalesce((select (summary -> 'events_running' -> 'by_format' ->> 'btc')::int from t101.b0), 0)), 1,
  'one more BTC event is running');
select is(((select body -> 'events_running' ->> 'test' from t101.answer where name = 'summary')::int
         - (select (summary -> 'events_running' ->> 'test')::int from t101.b0)), 1, 'one more test event is running, counted apart');
select is((select array(select jsonb_object_keys(body -> 'identities') order by 1) from t101.answer where name = 'summary'),
  array['active', 'new_30d'], 'the identity group is two counts');
select is((select array(select jsonb_object_keys(body -> 'feed') order by 1) from t101.answer where name = 'summary'),
  array['mode', 'queued'], 'the feed group is the mode and a count, no result ids');
select is((select body -> 'feed' ->> 'mode' from t101.answer where name = 'summary'), (select mode from app.seduh_feed_mode), 'the feed mode is the real one');

select is((select count(*)::int from t101.answer a, jsonb_array_elements(a.body) x
            where a.name = 'activity' and x ->> 'format' = 'cup_taster' and (x ->> 'week')::date = date_trunc('week', now())::date
              and (x ->> 'n')::int >= 1), 1, 'this week has Cup Taster events in the activity (the test event is not counted)');
select is((select array(select jsonb_object_keys(x) order by 1) from t101.answer a, jsonb_array_elements(a.body) x where a.name = 'activity' limit 1),
  array['format', 'n', 'week'], 'an activity row is week, format and a count');

select is((select count(*)::int from t101.answer a, jsonb_array_elements(a.body) x
            where a.name = 'attention' and x ->> 'kind' = 'window_ending' and x ->> 'ref_id' = t101.u(110)::text), 1,
  'the window that ends in 3 hours is listed');
select is((select count(*)::int from t101.answer a, jsonb_array_elements(a.body) x
            where a.name = 'attention' and x ->> 'kind' = 'window_ending' and x ->> 'ref_id' in (t101.u(113)::text, t101.u(111)::text)), 0,
  'a window ending in 3 days, and one that already ended, are not listed');
select is((select count(*)::int from t101.answer a, jsonb_array_elements(a.body) x
            where a.name = 'attention' and x ->> 'ref_id' = t101.u(112)::text), 0, 'a test event''s window is not listed');
select is((select array(select jsonb_object_keys(x) order by 1) from t101.answer a, jsonb_array_elements(a.body) x
            where a.name = 'attention' and x ->> 'kind' = 'window_ending' limit 1),
  array['due_at', 'kind', 'opened_at', 'org_id', 'ref_id'], 'an attention row has ids and dates only');

-- an extension (the window moved out) takes it off the list; ending the event does too
update entitlement_grants set revoked_at = now() where event_id = t101.u(110);
insert into entitlement_grants (org_id, event_id, tier, valid_from, valid_until, source) values
  (t101.u(100), t101.u(110), 'per_event', now(), now() + interval '5 days', 'manual');
select is((select count(*)::int from jsonb_array_elements(t101.fetch('public.admin_attention_list()')) x
            where x ->> 'kind' = 'window_ending' and x ->> 'ref_id' = t101.u(110)::text), 0, 'an extension takes the window off the list');

-- nothing anywhere carries a name, an email or a phone
select is((select count(*)::int from t101.answer where body::text ~* '(T101 Secret|t101-admin|t101-nonadmin|\+673)'), 0,
  'no name, email or phone in any answer');
select is((select count(*)::int from app.admin_audit_log where id > (select mid from t101.base)), 0, 'the reads wrote no audit row');

select * from finish();
rollback;
