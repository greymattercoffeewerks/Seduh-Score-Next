-- T-ID2.LG: Liga Seduh on the Seduh ID profile (migration 20270118100000_seduh_liga_profile.sql). Fictional data only.
-- Ids 00000000-0000-0000-0000-000000138nnn via t138.u(n); names start "T138", handles end -t138.
-- Proves:
--   * ACL: the two redefined helpers stay executable by NO API role.
--   * RECORDED RESULT: a published Liga standings row shows on the profile as a PLACING only (no stage, no score), a podium-only
--     Liga payload too, in the same order as the other formats; a test event, an unpublished event, a brewer who is not in the
--     payload (withdrew) and an ambiguous roster name never show; Cup Taster output is unchanged.
--   * "THIS ISN'T MINE": a disputed Liga result leaves that person's profile (and the discovery helper) and nobody else's.
--   * NOTHING INTERNAL: no uuid, phone or email, and no league points or votes, in the door's output; payloads byte-identical.
begin;
select plan(18);

create schema t138;
grant usage on schema t138 to anon, authenticated, service_role;
create function t138.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-' || lpad((138000 + n)::text, 12, '0'))::uuid
$$;
create function t138.anon(q text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role anon;
  execute 'select to_jsonb(t.x) from (' || q || ') t(x)' into r;
  reset role;
  return r;
end $$;
create function t138.profile(handle text) returns jsonb language sql as $$
  select t138.anon(format('select public.public_seduh_profile(%L)', handle))
$$;
-- "event|placing|stage|format|correct" per recorded result, oldest first
create function t138.recorded(handle text) returns text language sql as $$
  select coalesce(string_agg((e ->> 'event_name') || '|' || coalesce(e ->> 'placing', '-') || '|' || coalesce(e ->> 'stage', '-')
                             || '|' || (e ->> 'format') || '|' || coalesce(e ->> 'correct', '-'), ', '
                             order by e ->> 'event_date', e ->> 'event_name'), '')
    from jsonb_array_elements(t138.profile(handle) -> 'recorded_results') e
$$;
grant execute on all functions in schema t138 to anon, authenticated, service_role;

-- ============ fixtures (as postgres) ============
-- identities: 1 Alpha, 2 Bravo, 3 Charlie, 4 Delta (on the roster, NOT in the payload: withdrew), 5 Echo (two roster entries share
-- his name and cafe: ambiguous)
insert into auth.users (id, email) select t138.u(n), 'u' || n || '@t138.seduh-next' from generate_series(1, 5) n;
insert into orgs (id, name, slug) values (t138.u(901), 'T138 Org', 't138-org');
insert into app.seduh_identities (id, phone_e164, display_name, source, country_code)
  select t138.u(n), '+67313800' || lpad(n::text, 2, '0'), 'T138 ' || nm, 'organiser_roster', 'BN'
    from (values (1, 'Alpha'), (2, 'Bravo'), (3, 'Charlie'), (4, 'Delta'), (5, 'Echo')) v(n, nm);
insert into app.seduh_accounts (id, identity_id, user_id, handle, claim_method, adult_attested_at)
  select t138.u(100 + n), t138.u(n), t138.u(n), h, 'organiser_link', now()
    from (values (1, 'alpha-t138'), (2, 'bravo-t138'), (3, 'charlie-t138'), (4, 'delta-t138'), (5, 'echo-t138')) v(n, h);

insert into people (id, org_id, display_name, phone)
  select t138.u(200 + n), t138.u(901), 'T138 P' || n, '+67313900' || lpad(n::text, 2, '0') from generate_series(1, 6) n;
select set_config('app.seduh_link_write', 'on', true);
update people set global_person_id = t138.u(n) from unnest(array[1, 2, 3, 4, 5]) n where people.id = t138.u(200 + n);
select set_config('app.seduh_link_write', '', true);

-- E1: a Liga night (published, standings with league points). E2: a Liga night published as podium only. E3: a TEST Liga night
-- (published, then flagged). E4: an unpublished Liga night. E5: a Cup Taster event (unchanged behaviour).
insert into events (id, org_id, format, name, event_date) values
  (t138.u(301), t138.u(901), 'liga_seduh', 'T138 Liga Night', '2026-12-27'),
  (t138.u(302), t138.u(901), 'liga_seduh', 'T138 Liga Podium', '2027-01-03'),
  (t138.u(303), t138.u(901), 'liga_seduh', 'T138 Liga Test', '2027-01-10'),
  (t138.u(304), t138.u(901), 'liga_seduh', 'T138 Liga Unpublished', '2027-01-17'),
  (t138.u(305), t138.u(901), 'cup_taster', 'T138 Cup', '2026-10-01');
-- roster: Alpha, Bravo, Delta and Echo on E1 (cafe "Cafe n"), plus a second "T138 Echo" with the same cafe; Alpha on E2..E5, Charlie on E2
insert into event_entries (id, event_id, person_id, display_name, cafe)
  select t138.u(400 + n), t138.u(301), t138.u(200 + n), 'T138 ' || nm, 'Cafe ' || nm
    from (values (1, 'Alpha'), (2, 'Bravo'), (4, 'Delta'), (5, 'Echo')) v(n, nm);
insert into event_entries (id, event_id, person_id, display_name, cafe)
  values (t138.u(499), t138.u(301), t138.u(206), 'T138 Echo', 'Cafe Echo');
insert into event_entries (id, event_id, person_id, display_name, cafe)
  select t138.u(500 + e * 10 + 1), t138.u(300 + e), t138.u(201), 'T138 Alpha', 'Cafe Alpha' from generate_series(2, 5) e;
insert into event_entries (id, event_id, person_id, display_name, cafe)
  values (t138.u(533), t138.u(302), t138.u(203), 'T138 Charlie', 'Cafe Charlie');

create function t138.stand(p int, nm text, pts int) returns jsonb language sql immutable as $$
  select jsonb_build_object('place', p, 'name', 'T138 ' || nm, 'cafe', 'Cafe ' || nm, 'points', pts)
$$;
create function t138.pod(r int, nm text) returns jsonb language sql immutable as $$
  select jsonb_build_object('rank', r, 'name', 'T138 ' || nm, 'cafe', 'Cafe ' || nm)
$$;

insert into public.public_results (id, org_id, event_id, payload) values
  (t138.u(601), t138.u(901), t138.u(301), jsonb_build_object('format', 'liga_seduh', 'eventName', 'T138 Liga Night', 'competitors', 4, 'rounds', 3,
     'podium', jsonb_build_array(t138.pod(1, 'Alpha'), t138.pod(2, 'Bravo'), t138.pod(3, 'Echo')),
     'standings', jsonb_build_array(t138.stand(1, 'Alpha', 7), t138.stand(2, 'Bravo', 5), t138.stand(3, 'Echo', 3)))),
  (t138.u(602), t138.u(901), t138.u(302), jsonb_build_object('format', 'liga_seduh', 'eventName', 'T138 Liga Podium',
     'podium', jsonb_build_array(t138.pod(1, 'Charlie'), t138.pod(2, 'Alpha')))),
  (t138.u(603), t138.u(901), t138.u(303), jsonb_build_object('format', 'liga_seduh', 'eventName', 'T138 Liga Test',
     'standings', jsonb_build_array(t138.stand(1, 'Alpha', 6)))),
  (t138.u(605), t138.u(901), t138.u(305), jsonb_build_object('format', 'cup_taster', 'eventName', 'T138 Cup',
     'standings', jsonb_build_array(jsonb_build_object('place', 1, 'name', 'T138 Alpha', 'cafe', 'Cafe Alpha', 'round', 'Final',
                                                       'correct', 6, 'total', 6, 'timeSecs', 90))));
update events set is_test = true where id = t138.u(303);

create temp table t138_payload as select event_id, md5(payload::text) as h from public.public_results;

-- ============ ACL ============

select is((select coalesce(string_agg(r, ', '), 'none') from unnest(array['anon', 'authenticated', 'service_role', 'public']) r
            where has_function_privilege(r, 'app.seduh_recorded_rows(uuid, uuid)', 'execute')
               or has_function_privilege(r, 'app.seduh_published_matches(uuid, uuid)', 'execute')),
  'none', 'the redefined helpers stay executable by no API role');

-- ============ recorded results ============

select is(t138.recorded('alpha-t138'),
  'T138 Cup|1|Final|cup_taster|6, T138 Liga Night|1|-|liga_seduh|-, T138 Liga Podium|2|-|liga_seduh|-',
  'Alpha: the Cup Taster result as before, the Liga standings row and the Liga podium-only row show as a placing with no stage and no score; the test and unpublished nights are absent');
select is(t138.recorded('bravo-t138'), 'T138 Liga Night|2|-|liga_seduh|-', 'Bravo: 2nd in the Liga night');
select is(t138.recorded('charlie-t138'), 'T138 Liga Podium|1|-|liga_seduh|-', 'Charlie: a podium-only Liga payload gives the placing');
select is(t138.recorded('delta-t138'), '', 'Delta is on the roster but not in the payload (withdrew): nothing is recorded for them');
select is(t138.recorded('echo-t138'), '', 'Echo shares a name and cafe with another roster entry: ambiguous, so nothing is recorded');
select is((select count(*)::int from app.seduh_recorded_rows(t138.u(101), t138.u(1)) where event_id in (t138.u(303), t138.u(304))), 0,
  'a test Liga night and an unpublished Liga night are never a recorded result');
select is((select count(*)::int from app.seduh_published_matches(t138.u(303), null)), 0, 'a test Liga night is never a published match (the discovery helper)');
select is((select count(*)::int from app.seduh_published_matches(t138.u(301), null)), 2, '...and the published night matches exactly Alpha and Bravo (not Delta, not the ambiguous Echo)');
select is((select count(*)::int from app.seduh_published_matches(t138.u(301), t138.u(1))), 1, '...and one row for one identity');

-- ============ "This isn't mine" ============

insert into app.seduh_result_disputes (account_id, event_id, result_key)
  values (t138.u(102), t138.u(301), app.seduh_result_key(t138.u(301), 'T138 Bravo', 'Cafe Bravo'));
select is(t138.recorded('bravo-t138'), '', 'Bravo disputes the Liga night: it leaves their profile');
select is((select count(*)::int from app.seduh_published_matches(t138.u(301), t138.u(2))), 0, '...and the discovery helper hides it too');
select is(t138.recorded('alpha-t138'),
  'T138 Cup|1|Final|cup_taster|6, T138 Liga Night|1|-|liga_seduh|-, T138 Liga Podium|2|-|liga_seduh|-', 'nobody else is affected');
delete from app.seduh_result_disputes;
select is(t138.recorded('bravo-t138'), 'T138 Liga Night|2|-|liga_seduh|-', 'withdrawn (row removed): the result is back');

-- ============ nothing internal, nothing changed ============

select is((t138.profile('alpha-t138')::text ~ '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'), false, 'no uuid anywhere in the door''s output');
select is((t138.profile('alpha-t138')::text ~ '(\+673|@t138|u1@)'), false, 'no phone or email either');
select is((t138.profile('alpha-t138')::text ~* '"(points|votes|counts)"'), false, 'no league points and no vote count reach the profile');
select is((select count(*)::int from public.public_results r join t138_payload t on t.event_id = r.event_id and t.h = md5(r.payload::text)), (select count(*)::int from t138_payload),
  'the published payloads are byte-identical');

select * from finish();
rollback;
