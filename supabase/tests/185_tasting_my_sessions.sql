-- "My sessions" for hosts (migration 20270215100000_tasting_my_sessions.sql). Fictional data only.
-- Written in a container with no Docker (the function body was run against a stubbed schema there); run it on the PC with
-- `npm run db:test -- 185`. Proves:
--   * ACL: public.tasting_my_sessions is executable by `authenticated` only (not anon, service_role, PUBLIC).
--   * WHO MAY LIST: a member sees their own organisation's sessions; a non-member, a member of ANOTHER organisation, and anon
--     are each refused with the one 42501 `not_found`, whatever organisation id they guess.
--   * NO LEAKS ACROSS ORGANISATIONS: the other organisation's session never appears in this one's list.
--   * WHAT IT CARRIES: name, phase, plan, test flag, date, counts. No join code, no guest nickname or contact, no score.
--   * ORDER AND COUNTS: newest first; guest and cup counts are right; a test session says so.
--   * The host view now also says when the session was created, and still refuses a member of another organisation.
begin;
select plan(13);

create schema t185;
grant usage on schema t185 to anon, authenticated, service_role;
create function t185.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-' || lpad((185000 + n)::text, 12, '0'))::uuid
$$;
create function t185.run(n int, stmt text) returns text language plpgsql as $$
declare v_hint text;
begin
  if n = 0 then set local role anon; else perform set_config('request.jwt.claim.sub', t185.u(n)::text, true); set local role authenticated; end if;
  execute stmt;
  reset role;
  return 'ok';
exception when others then
  reset role;
  get stacked diagnostics v_hint = pg_exception_hint;
  return sqlstate || '/' || case when v_hint ~ '^[a-z_]+$' then v_hint else '' end;
end $$;
create function t185.j(n int, q text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  if n = 0 then set local role anon; else perform set_config('request.jwt.claim.sub', t185.u(n)::text, true); set local role authenticated; end if;
  execute q into r;
  reset role;
  return r;
end $$;
grant execute on all functions in schema t185 to anon, authenticated, service_role;

-- fixtures (as postgres): user 1 belongs to org A, user 2 to org B, user 3 to nobody
insert into auth.users (id, email) select t185.u(n), 'u' || n || '@t185.seduh-next' from generate_series(1, 3) n;
insert into orgs (id, name, slug) values ('00000000-0000-0000-0000-000000185010', 'T185 Org A', 't185-a'),
                                         ('00000000-0000-0000-0000-000000185020', 'T185 Org B', 't185-b');
insert into org_members (org_id, user_id, role) values ('00000000-0000-0000-0000-000000185010', t185.u(1), 'organiser'),
                                                      ('00000000-0000-0000-0000-000000185020', t185.u(2), 'organiser');
-- two sessions in A (the second is a test, created later), one in B
select t185.j(1, $$select public.tasting_create('00000000-0000-0000-0000-000000185010', 'First night', 'community', 'reaction', false, 'guided', 'blind', '[{"name":"x"}]'::jsonb, '{}', false)$$);
select t185.j(1, $$select public.tasting_create('00000000-0000-0000-0000-000000185010', 'Second night', 'community', 'reaction', false, 'guided', 'blind', '[{"name":"x"},{"name":"y"}]'::jsonb, '{}', true)$$);
select t185.j(2, $$select public.tasting_create('00000000-0000-0000-0000-000000185020', 'Other org night', 'community', 'reaction', false, 'guided', 'blind', '[{"name":"x"}]'::jsonb, '{}', false)$$);
update app.tasting_sessions set created_at = now() - interval '1 day' where name = 'First night';
create table t185.ids as select id from app.tasting_sessions where name = 'First night';
grant select on t185.ids to anon, authenticated;
-- one guest who shared contact, in the first session
insert into app.tasting_guests (session_id, nickname, share_contact, contact, token_hash)
select id, 'Aisha', true, 'aisha@t185.example', sha256('t185'::bytea) from app.tasting_sessions where name = 'First night';

-- ============ ACL ============
select ok(has_function_privilege('authenticated', 'public.tasting_my_sessions(uuid)', 'execute')
      and not has_function_privilege('anon', 'public.tasting_my_sessions(uuid)', 'execute')
      and not has_function_privilege('service_role', 'public.tasting_my_sessions(uuid)', 'execute'),
  'the list door is for authenticated only');

-- ============ who may list ============
select is(t185.run(3, $$select public.tasting_my_sessions('00000000-0000-0000-0000-000000185010')$$), '42501/not_found', 'a login in no organisation is refused');
select is(t185.run(2, $$select public.tasting_my_sessions('00000000-0000-0000-0000-000000185010')$$), '42501/not_found', 'a member of ANOTHER organisation is refused');
select is(t185.run(0, $$select public.tasting_my_sessions('00000000-0000-0000-0000-000000185010')$$), '42501/', 'anon cannot call it at all');
select is(t185.run(1, $$select public.tasting_my_sessions('00000000-0000-0000-0000-000000999999')$$), '42501/not_found', 'a made-up organisation id is refused the same way');
select is(t185.run(1, $$select public.tasting_my_sessions(null)$$), '42501/not_found', 'a null organisation id is refused the same way');

-- ============ what a member gets ============
select is(jsonb_array_length(t185.j(1, $$select public.tasting_my_sessions('00000000-0000-0000-0000-000000185010')$$)), 2, 'a member sees their own two sessions');
select is(t185.j(1, $$select public.tasting_my_sessions('00000000-0000-0000-0000-000000185010')$$) #>> '{0,name}', 'Second night', 'newest first');
select is(t185.j(1, $$select public.tasting_my_sessions('00000000-0000-0000-0000-000000185010')$$) #>> '{0,isTest}', 'true', 'a test session says so');
select is((t185.j(1, $$select public.tasting_my_sessions('00000000-0000-0000-0000-000000185010')$$) -> 1) - 'id' - 'createdAt',
  '{"name":"First night","phase":"lobby","tier":"community","isTest":false,"maxGuests":20,"guests":1,"samples":1}'::jsonb,
  'the row carries the name, phase, plan, test flag, limit and counts, and nothing else (no code, no guest names, no contact)');
select is((select count(*)::int from jsonb_array_elements(t185.j(2, $$select public.tasting_my_sessions('00000000-0000-0000-0000-000000185020')$$)) e where e ->> 'name' like '%night' and e ->> 'name' <> 'Other org night'),
  0, 'the other organisation''s list holds none of organisation A''s sessions');

-- ============ the host view ============
select ok(t185.j(1, $$select public.tasting_host_view((select id from t185.ids))$$) ? 'createdAt', 'the host view says when the session was created');
select is(t185.run(2, $$select public.tasting_host_view((select id from t185.ids))$$), '42501/not_found', 'a member of another organisation still cannot read the view');

select * from finish();
rollback;
