-- Multi-device judging: reading the saved setup and a unit's state back (migration 20270119100000). Proves:
--   * before the setup is saved the organiser gets { config: null }; after, exactly what was saved;
--   * the answer holds sheets and settings only (no pass, token or judge name);
--   * only a member of the event's own organisation can read it; anon cannot call it at all.
begin;
select plan(14);

create schema t141;
grant usage on schema t141 to anon, authenticated, service_role;
create function t141.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000141' || lpad(n::text, 4, '0'))::uuid
$$;
create function t141.call(uid uuid, stmt text) returns text language plpgsql as $$
declare res text; h text;
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', uid)::text, true);
  perform set_config('request.jwt.claim.sub', uid::text, true);
  begin
    execute stmt into res;
  exception when others then
    get stacked diagnostics h = message_text;
    res := 'ERR|' || sqlstate || '|' || h;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return res;
end $$;

insert into auth.users (id, email) values (t141.u(1), 't141-a@test.seduh-next'), (t141.u(2), 't141-b@test.seduh-next');
insert into orgs (id, name, slug) values (t141.u(100), 'T140 A', 't141-a'), (t141.u(200), 'T140 B', 't141-b');
insert into org_members (org_id, user_id, role) values (t141.u(100), t141.u(1), 'owner'), (t141.u(200), t141.u(2), 'owner');
insert into events (id, org_id, format, name) values (t141.u(300), t141.u(100), 'btc', 'Judged');

create function t141.defs() returns jsonb language sql immutable as $$
  select jsonb_build_array(jsonb_build_object('key', 'tech_v1', 'version', 1, 'cups', 1, 'roles', jsonb_build_array('technical', 'head'),
    'lines', jsonb_build_array(jsonb_build_object('key', 'clean', 'label', 'Cleanliness', 'kind', 'points', 'min', 0, 'max', 10, 'step', 1))))
$$;
create function t141.get(uid uuid, org uuid) returns text language sql as $$
  select t141.call(uid, format('select public.judge_config_get(%L, %L)', org, t141.u(300)))
$$;

select is(t141.get(t141.u(1), t141.u(100)), '{"config": null}', 'before the setup is saved the answer is { config: null }');
select is(t141.call(t141.u(1), format('select public.judge_config_save(%L, gen_random_uuid(), %L, %L, %L, false, 24)', t141.u(100), t141.u(300), t141.defs(), '{"technical": "tech_v1", "head": "tech_v1"}')) like 'ERR%', false, 'the organiser saves the setup');
select is(t141.get(t141.u(1), t141.u(100))::jsonb -> 'config' -> 'definitions', t141.defs(), 'the sheets come back exactly as saved');
select is(t141.get(t141.u(1), t141.u(100))::jsonb -> 'config' -> 'role_map', '{"technical": "tech_v1", "head": "tech_v1"}'::jsonb, 'and the role map');
select is((t141.get(t141.u(1), t141.u(100))::jsonb -> 'config' ->> 'pass_hours_after_end')::int, 24, 'and the pass hours');
select is((select string_agg(k, ',' order by k) from jsonb_object_keys(t141.get(t141.u(1), t141.u(100))::jsonb -> 'config') k), 'definitions,max_judges,pass_hours_after_end,pin_required,role_map', 'the answer holds only sheets and settings');
select is(t141.get(t141.u(2), t141.u(100)), 'ERR|P0001|judge_config_get: event not found', 'a member of another organisation is refused, even naming the owner organisation');
select is((select has_function_privilege('anon', 'public.judge_config_get(uuid, uuid)', 'execute')), false, 'anon cannot execute it');

-- ============ judge_unit_find ============
create function t141.find(uid uuid, org uuid, kind text, uid2 uuid) returns text language sql as $$
  select t141.call(uid, format('select public.judge_unit_find(%L, %L, %L, %L)', org, t141.u(300), kind, uid2))
$$;
select is(t141.find(t141.u(1), t141.u(100), 'match', t141.u(900)), '{"unit": null}', 'a match never opened is { unit: null }');
select is(t141.call(t141.u(1), format('select public.judge_unit_open(%L, gen_random_uuid(), %L, ''match'', %L, ''Final'', %L)', t141.u(100), t141.u(300), t141.u(900), '[{"key":"a","label":"Ada"}]')) like 'ERR%', false, 'the organiser opens it');
select is(t141.find(t141.u(1), t141.u(100), 'match', t141.u(900))::jsonb -> 'unit' ->> 'state', 'open', 'it is found, open');
select is((select string_agg(k, ',' order by k) from jsonb_object_keys(t141.find(t141.u(1), t141.u(100), 'match', t141.u(900))::jsonb -> 'unit') k), 'confirmed_at,id,state,subjects,title', 'with its state and subjects only');
select is(t141.find(t141.u(2), t141.u(100), 'match', t141.u(900)), 'ERR|P0001|judge_unit_find: event not found', 'a member of another organisation is refused');
select is((select has_function_privilege('anon', 'public.judge_unit_find(uuid, uuid, text, uuid)', 'execute')), false, 'anon cannot execute it');

select * from finish();
rollback;
