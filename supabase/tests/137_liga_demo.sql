-- Liga Seduh demo data: load_liga_demo / clear_liga_demo on a TEST event (the same guards and hints as Throwdown's demo).
-- The demo has to contain every case the organiser screens must be tried against: a clean match, a 3-0-0 sweep with its
-- revote, a 1-1-1 deadlock with the judge's pick, a walkover (a no-show) and a tie at the cut for the last Final place.
begin;
select plan(17);

create schema t137;
create function t137.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000137' || lpad(n::text, 4, '0'))::uuid
$$;
create function t137.as_user(uid uuid, stmt text) returns text language plpgsql as $$
declare res text; h text; m text;
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', uid)::text, true);
  perform set_config('request.jwt.claim.sub', uid::text, true);
  begin
    execute stmt;
    res := 'ok';
  exception when others then
    get stacked diagnostics h = pg_exception_hint, m = message_text;
    res := sqlstate || '|' || coalesce(h, '') || '|' || m;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return res;
end $$;

insert into auth.users (id, email) values (t137.u(1), 't137-a@test.seduh-next'), (t137.u(2), 't137-b@test.seduh-next');
insert into orgs (id, name, slug) values (t137.u(100), 'T137 A', 't137-a'), (t137.u(200), 'T137 B', 't137-b');
insert into org_members (org_id, user_id, role) values (t137.u(100), t137.u(1), 'owner'), (t137.u(200), t137.u(2), 'owner');
insert into events (id, org_id, format, name, is_test) values
  (t137.u(110), t137.u(100), 'liga_seduh', 'Demo league', true),
  (t137.u(120), t137.u(100), 'liga_seduh', 'A real league', false),
  (t137.u(130), t137.u(100), 'throwdown', 'A Throwdown', true);

select is(t137.as_user(t137.u(1), format('select public.load_liga_demo(%L, %L)', t137.u(100), t137.u(120))),
  'P0001|demo_not_test|load_liga_demo: demo data can only be loaded into a test event', 'a real event is refused');
select is(t137.as_user(t137.u(1), format('select public.load_liga_demo(%L, %L)', t137.u(100), t137.u(130))),
  'P0001|demo_wrong_format|load_liga_demo: this demo is only available for Liga Seduh events', 'another format is refused');
select is(t137.as_user(t137.u(2), format('select public.load_liga_demo(%L, %L)', t137.u(200), t137.u(110))),
  'P0001|demo_event_not_found|load_liga_demo: event not found', 'another organisation''s person is told: event not found');
select is(t137.as_user(t137.u(2), format('select public.load_liga_demo(%L, %L)', t137.u(100), t137.u(110))),
  'P0001|demo_event_not_found|load_liga_demo: event not found', '...also when they name the real organisation');
select is(t137.as_user(t137.u(2), format('select public.clear_liga_demo(%L, %L)', t137.u(100), t137.u(110))),
  'P0001|demo_event_not_found|clear_liga_demo: event not found', 'and clearing is refused the same way');

create temp table t137_reply (r jsonb);
grant all on t137_reply to authenticated;
select is(t137.as_user(t137.u(1), format('insert into t137_reply select public.load_liga_demo(%L, %L)', t137.u(100), t137.u(110))), 'ok', 'the organiser loads the demo');
select is((select r from t137_reply), '{"open": 0, "decided": 6, "competitors": 8}'::jsonb, 'eight brewers, six matches decided, none left open');
select is((select count(*)::int from liga_matches where event_id = t137.u(110)), 6, 'six matches (two rounds)');
select is((select string_agg(distinct m.type, ',' order by m.type) from liga_matches m where m.event_id = t137.u(110)), 'duo,triad,walkover', 'a duo, triads and a walkover');
select is((select count(*)::int from liga_match_results where event_id = t137.u(110) and kind = 'sweep'), 3, 'a 3-0-0 sweep, with its revote');
select is((select count(*)::int from liga_match_results where event_id = t137.u(110) and kind = 'judge' and judge_used), 3, 'a 1-1-1 deadlock settled by the tiebreaker judge');
select is((select count(*)::int from liga_match_results where event_id = t137.u(110) and kind = 'walkover'), 2, 'a walkover');
select is((select length(max(display_name)) > 40 from event_entries where event_id = t137.u(110)), true, 'one brewer has a long name');
select is((select pick from (select app.liga_pick_finalists(t137.u(110), 3) as pick) q)::jsonb -> 'settled', 'false'::jsonb,
  'a tie at the cut: the last Final place is contested');
select is((select jsonb_array_length(pick -> 'contested') || '/' || (pick ->> 'places') from (select app.liga_pick_finalists(t137.u(110), 3) as pick) q), '2/1',
  '...two brewers level for one place');

select is(t137.as_user(t137.u(1), format('select public.clear_liga_demo(%L, %L)', t137.u(100), t137.u(110))), 'ok', 'the demo is cleared');
select is((select count(*)::int from liga_matches where event_id = t137.u(110)) + (select count(*)::int from event_entries where event_id = t137.u(110))
          + (select count(*)::int from liga_settings where event_id = t137.u(110)), 0, '...matches, roster and setup are gone');

select * from finish();
rollback;
