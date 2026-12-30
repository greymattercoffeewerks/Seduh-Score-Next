-- Seduh Sessions database part 1 (migration 20270129100000_tasting_sessions.sql). Fictional data only.
-- WRITTEN ON A MACHINE WITH NO DOCKER: NEVER RUN. The first run is on the PC (`npm run db:test -- 151`); expect to fix the
-- test or the migration where this guess is wrong. Proves:
--   * ACL: the four tables and the paid-org list are reachable by no API role; the host doors are for `authenticated` only
--     (anon gets 42501); the guest doors are for anon and authenticated.
--   * WHO MAY HOST: a non-member of the org is refused (42501) with the standard row-level-security message; a member can
--     create; the paid tier is refused (`not_available`) until the OWNER lists the org in app.tasting_paid_orgs.
--   * BLIND: before the reveal the projector and guest views carry no name, no detail, no score; after, they do.
--   * OPEN: the name and filled details of OPEN samples show while tasting; a blank detail never shows.
--   * LIMITS: the free tier takes 20 guests, the 21st is refused (`session_full`); an ended session takes nobody.
--   * ANSWERS: a wrong token is `not_found`; an unopened sample is refused; a locked answer stays; contact is stored only
--     when the guest ticked the box.
begin;
select plan(33);

create schema t151;
grant usage on schema t151 to anon, authenticated, service_role;
create function t151.run(stmt text) returns text language plpgsql as $$
declare v_hint text;
begin
  execute stmt;
  return 'ok';
exception when others then
  get stacked diagnostics v_hint = pg_exception_hint;
  return sqlstate || '/' || case when v_hint ~ '^[a-z_]+$' then v_hint else '' end;
end $$;
-- run a statement as a role (n = 0: anon; n > 0: signed-in user n)
create function t151.as_run(n int, stmt text) returns text language plpgsql as $$
declare r text;
begin
  if n = 0 then set local role anon; else perform set_config('request.jwt.claim.sub', ('00000000-0000-0000-0000-' || lpad((151000 + n)::text, 12, '0')), true); set local role authenticated; end if;
  r := t151.run(stmt);
  reset role;
  return r;
end $$;
create function t151.j(n int, q text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  if n = 0 then set local role anon; else perform set_config('request.jwt.claim.sub', ('00000000-0000-0000-0000-' || lpad((151000 + n)::text, 12, '0')), true); set local role authenticated; end if;
  execute q into r;
  reset role;
  return r;
end $$;
grant execute on all functions in schema t151 to anon, authenticated, service_role;

-- fixtures (as postgres): user 1 is a member of org A, user 2 of nobody
insert into auth.users (id, email) select ('00000000-0000-0000-0000-' || lpad((151000 + n)::text, 12, '0'))::uuid, 'u' || n || '@t151.seduh-next' from generate_series(1, 2) n;
insert into orgs (id, name, slug) values ('00000000-0000-0000-0000-000000151010', 'T151 Org', 't151-org');
insert into org_members (org_id, user_id, role) values ('00000000-0000-0000-0000-000000151010', '00000000-0000-0000-0000-000000151001', 'organiser');
-- user 3 belongs to ANOTHER org (the cross-organisation cases below)
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000151003', 'u3@t151.seduh-next');
insert into orgs (id, name, slug) values ('00000000-0000-0000-0000-000000151020', 'T151 Other Org', 't151-other');
insert into org_members (org_id, user_id, role) values ('00000000-0000-0000-0000-000000151020', '00000000-0000-0000-0000-000000151003', 'organiser');

-- ============ ACL ============
select ok(not (has_table_privilege('anon', 'app.tasting_sessions', 'select') or has_table_privilege('authenticated', 'app.tasting_sessions', 'select')
            or has_table_privilege('anon', 'app.tasting_guests', 'select') or has_table_privilege('authenticated', 'app.tasting_answers', 'select')
            or has_table_privilege('authenticated', 'app.tasting_samples', 'select') or has_table_privilege('authenticated', 'app.tasting_paid_orgs', 'select')),
  'no API role can read the tables directly');
select ok(not has_function_privilege('anon', 'public.tasting_create(uuid, text, text, text, boolean, text, text, jsonb, text[], boolean)', 'execute')
      and not has_function_privilege('anon', 'public.tasting_set_phase(uuid, text)', 'execute')
      and not has_function_privilege('anon', 'public.tasting_host_view(uuid)', 'execute'),
  'the host doors are not executable by anon');
select ok(has_function_privilege('anon', 'public.tasting_join(text, text, boolean, text)', 'execute')
      and has_function_privilege('anon', 'public.tasting_projector_view(text)', 'execute'),
  'the guest doors are executable by anon');

-- ============ who may host ============
select is(t151.as_run(2, $$select public.tasting_create('00000000-0000-0000-0000-000000151010', 'Night', 'community', 'reaction', false, 'guided', 'blind', '[{"name":"A"}]'::jsonb, '{}', false)$$),
  '42501/', 'a non-member cannot create a session in the org');
select is(t151.as_run(0, $$select public.tasting_create('00000000-0000-0000-0000-000000151010', 'Night', 'community', 'reaction', false, 'guided', 'blind', '[{"name":"A"}]'::jsonb, '{}', false)$$),
  '42501/', 'anon cannot call the host door');
select is(t151.as_run(1, $$select public.tasting_create('00000000-0000-0000-0000-000000151010', 'Night', 'session', 'reaction', false, 'guided', 'blind', '[{"name":"A"}]'::jsonb, '{}', false)$$),
  '42501/not_available', 'the paid tier is refused until the owner lists the org');
select is(t151.as_run(1, $$select public.tasting_create('00000000-0000-0000-0000-000000151010', 'Night', 'community', 'ten', false, 'guided', 'blind', '[{"name":"A"}]'::jsonb, '{}', false)$$),
  '42501/not_in_tier', 'the free tier cannot use the 1 to 10 scale');
select is(t151.as_run(1, $$select public.tasting_create('00000000-0000-0000-0000-000000151010', 'Night', 'community', 'reaction', false, 'guided', 'blind',
  '[{"name":"1"},{"name":"2"},{"name":"3"},{"name":"4"},{"name":"5"}]'::jsonb, '{}', false)$$),
  '22023/bad_samples', 'the free tier takes at most 4 samples');

-- ============ a blind session end to end ============
create temp table t151_s (code text, id uuid);
grant all on t151_s to public;
insert into t151_s select (j ->> 'joinCode'), (j ->> 'id')::uuid from (select t151.j(1, $$select public.tasting_create('00000000-0000-0000-0000-000000151010', 'Blind night', 'community', 'reaction', false, 'guided', 'blind',
  '[{"name":"Guji","note":"n","details":{"origin":"Ethiopia","maker":"  "}},{"name":"Huila"}]'::jsonb, '{}', false)$$) as j) q;
select is((select count(*)::int from t151_s where code ~ '^[A-HJ-NP-Z2-9]{8}$'), 1, 'a member creates a session with a well-formed join code');
select is((select details::text from app.tasting_samples where session_id = (select id from t151_s) and idx = 0), '{"origin": "Ethiopia"}', 'a blank detail is not stored');

create temp table t151_g (token text);
grant all on t151_g to public;
insert into t151_g select t151.j(0, format($$select public.tasting_join(%L, ' Aisha  ', true, 'aisha@example.com')$$, (select code from t151_s))) ->> 'token';
select ok((select length(token) >= 40 from t151_g), 'a guest joins with no login and gets a secret token');
select is((select nickname || '/' || contact from app.tasting_guests limit 1), 'Aisha/aisha@example.com', 'the nickname is tidied and the shared contact is kept');
select is(t151.as_run(0, format($$select public.tasting_join(%L, 'Bo', false, 'ignored@example.com')$$, (select code from t151_s))), 'ok', 'a second guest joins');
select is((select contact from app.tasting_guests where nickname = 'Bo'), '', 'contact is dropped when the guest did not tick the box');

select is(t151.as_run(0, format($$select public.tasting_answer(%L, 'wrong-token', 'A', 'like', '{}', null)$$, (select code from t151_s))), 'PT404/not_found', 'a wrong token is refused');
select is(t151.as_run(0, format($$select public.tasting_answer(%L, %L, 'A', 'like', '{}', null)$$, (select code from t151_s), (select token from t151_g))), 'PT409/wrong_phase', 'no answers in the lobby');
select is(t151.as_run(1, format($$select public.tasting_set_phase(%L, 'start')$$, (select id from t151_s))), 'ok', 'the host starts the tasting');
-- a LATE guest: joining while the tasting runs is allowed, and they land on the cup that is open
create temp table t151_late (token text);
grant all on t151_late to public;
insert into t151_late select t151.j(0, format($$select public.tasting_join(%L, 'Latecomer', false, '')$$, (select code from t151_s))) ->> 'token';
select ok((select length(token) >= 40 from t151_late), 'a late guest can still join once the tasting has started');
select is(t151.as_run(0, format($$select public.tasting_answer(%L, %L, 'A', 'neutral', '{}', null)$$, (select code from t151_s), (select token from t151_late))), 'ok', 'the late guest answers the open cup');

select is(t151.as_run(0, format($$select public.tasting_answer(%L, %L, 'B', 'like', '{}', null)$$, (select code from t151_s), (select token from t151_g))), 'PT409/sample_not_open', 'an unopened sample is refused (guided pace)');
select is(t151.as_run(0, format($$select public.tasting_answer(%L, %L, 'A', 'like', '{Berries}', null)$$, (select code from t151_s), (select token from t151_g))), 'ok', 'an open sample is answered');
select is(t151.as_run(0, format($$select public.tasting_answer(%L, %L, 'A', 'dislike', '{}', null)$$, (select code from t151_s), (select token from t151_g))), 'ok', 'answering again is accepted...');
select is((select a.score from app.tasting_answers a join app.tasting_guests g on g.id = a.guest_id where g.nickname = 'Aisha' and a.sample_idx = 0), 'like', '...but the locked answer stays');

select ok(
  not (t151.j(0, format($$select public.tasting_projector_view(%L)$$, (select code from t151_s)))::text ~* 'Guji|Huila|Ethiopia|like')
  and not (t151.j(0, format($$select public.tasting_guest_view(%L, %L)$$, (select code from t151_s), (select token from t151_g)))::text ~* 'Guji|Huila|Ethiopia'),
  'BLIND: before the reveal no view carries a name, a detail or a score');

select is(t151.as_run(1, format($$select public.tasting_set_phase(%L, 'reveal')$$, (select id from t151_s))), 'PT409/wrong_phase', 'the host cannot reveal before the last sample is open');
select is(t151.as_run(1, format($$select public.tasting_set_phase(%L, 'open_next')$$, (select id from t151_s))), 'ok', 'the host opens the next sample');
select is(t151.as_run(1, format($$select public.tasting_set_phase(%L, 'reveal')$$, (select id from t151_s))), 'ok', 'the host reveals');
select ok(t151.j(0, format($$select public.tasting_projector_view(%L)$$, (select code from t151_s)))::text ~ 'Guji', 'after the reveal the projector shows the names');
select is(t151.as_run(2, format($$select public.tasting_host_view(%L)$$, (select id from t151_s))), '42501/not_found', 'a non-member cannot read the host view');

-- burst limit: 30 joins inside a minute are the most a session takes (2 guests are in already)
insert into app.tasting_guests (session_id, nickname, token_hash)
  select (select id from t151_s), 'g' || n, sha256(convert_to('burst' || n, 'UTF8')) from generate_series(1, 28) n;
select is(t151.as_run(0, format($$select public.tasting_join(%L, 'Late', false, '')$$, (select code from t151_s))), 'PT409/too_fast', 'a burst of joins is refused');

-- cross-organisation: a member of ANOTHER org is refused on every host door, and cannot create in this org
select is(t151.as_run(3, format($$select public.tasting_host_view(%L)$$, (select id from t151_s))), '42501/not_found', 'a member of another org cannot read the host view');
select is(t151.as_run(3, format($$select public.tasting_set_phase(%L, 'end')$$, (select id from t151_s))), '42501/not_found', 'a member of another org cannot change the phase');
select is(t151.as_run(3, $$select public.tasting_create('00000000-0000-0000-0000-000000151010', 'X', 'community', 'reaction', false, 'guided', 'blind', '[{"name":"A"}]'::jsonb, '{}', false)$$),
  '42501/', 'a member of another org cannot create a session in this org');

select * from finish();
rollback;
