-- load_btc_demo_field: the 20-team, two-round BTC demo with three stages (roster, round1_last_match, round2_done).
-- See 20261207100000_btc_load_demo_field.sql.
-- Proves: 20 teams across 10 countries (ASEAN plus HK, KR, TW) and 8 judges with countries; round1_last_match leaves
-- exactly one pending Round 1 match and blocks the Round 2 draw until it is confirmed; round2_done has 20 confirmed
-- matches, every team plays twice, nobody meets the same opponent or a same-country team twice or at all, no judge
-- scores a team from their own country, the standings put the expected eight in the cut with no tie at the 8th and
-- 9th place, and the bracket generates; reloading starts over (no draws left behind); a real event, the wrong format,
-- a non-member, a bad stage and anon are refused; another test event is never touched.
begin;
select plan(35);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000001', 'member@t096.seduh-next'),
  ('00000000-0000-0000-0000-000000000005', 'outsider@t096.seduh-next');
insert into orgs (id, name, slug) values ('00000000-0000-0000-0000-000000000010', 'T096 Org', 't096-org');
insert into org_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000001', 'organiser');
-- e1 BTC test (loaded), e2 REAL BTC, e3 Cup Taster test, e4 a second BTC test event that must stay untouched
insert into events (id, org_id, format, name, is_test) values
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-000000000010', 'btc', 'T096 Demo', true),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-000000000010', 'btc', 'T096 Real', false),
  ('00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-000000000010', 'cup_taster', 'T096 Cup', true),
  ('00000000-0000-0000-0000-0000000000e4', '00000000-0000-0000-0000-000000000010', 'btc', 'T096 Other', true);
insert into btc_teams (id, event_id, name) values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000e2', 'Real Team'),
  ('00000000-0000-0000-0000-0000000000a4', '00000000-0000-0000-0000-0000000000e4', 'Other Test Team');

create function pg_temp.hint_of(p_sql text) returns text language plpgsql as $f$
declare h text;
begin
  execute p_sql;
  return 'no error';
exception when others then
  get stacked diagnostics h = pg_exception_hint;
  return coalesce(h, '(no hint)');
end $f$;

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';

-- ---------- roster ----------
select is(
  (select load_btc_demo_field('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-0000000000e1', 'roster')::text)::jsonb,
  '{"teams": 20, "judges": 8, "matches": 0, "confirmed": 0}'::jsonb, 'roster: 20 teams, 8 judges, no matches');
select is((select count(distinct country_code)::int from btc_teams where event_id = '00000000-0000-0000-0000-0000000000e1'), 10, 'teams come from 10 countries');
select is(
  (select string_agg(distinct country_code, ',' order by country_code) from btc_teams
    where event_id = '00000000-0000-0000-0000-0000000000e1' and country_code in ('HK', 'KR', 'TW')),
  'HK,KR,TW', 'the three guest countries are in the field');
select is((select count(*)::int from btc_teams where event_id = '00000000-0000-0000-0000-0000000000e1' and country_code is null), 0, 'every team has a country');
select is((select count(*)::int from btc_judges where event_id = '00000000-0000-0000-0000-0000000000e1' and country_code is not null), 8, 'all 8 judges have a country');

-- ---------- round1_last_match ----------
select is(
  (select load_btc_demo_field('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-0000000000e1', 'round1_last_match')::text)::jsonb,
  '{"teams": 20, "judges": 8, "matches": 10, "confirmed": 9}'::jsonb, 'round1_last_match: 10 matches, 9 confirmed');
select is((select count(*)::int from btc_teams where event_id = '00000000-0000-0000-0000-0000000000e1'), 20, 'a reload leaves 20 teams, not 40');
select is((select count(*)::int from btc_matches where event_id = '00000000-0000-0000-0000-0000000000e1' and status = 'pending' and prelim_round = 1), 1, 'exactly one Round 1 match is left pending');
select is((select count(*)::int from btc_matches where event_id = '00000000-0000-0000-0000-0000000000e1' and prelim_round = 1), 10, 'all matches are numbered Round 1');
select is((select count(*)::int from btc_match_judges mj join btc_matches m on m.id = mj.match_id where m.event_id = '00000000-0000-0000-0000-0000000000e1' and m.status = 'pending'), 3, 'the pending match has its 3 judges, ready to score');
select is((select count(*)::int from btc_cup_votes cv join btc_matches m on m.id = cv.match_id where m.event_id = '00000000-0000-0000-0000-0000000000e1' and m.status = 'pending'), 0, 'the pending match has no scores yet');
select is((select count(*)::int from btc_round_draws where event_id = '00000000-0000-0000-0000-0000000000e1' and prelim_round = 1 and avoid_same_country and avoid_rematches), 1, 'Round 1 has a draw record that avoided rematches and same-country pairs');
select is((select count(*)::int from btc_round_draws where event_id = '00000000-0000-0000-0000-0000000000e1'), 1, 'and Round 2 is not drawn yet');
select is(
  pg_temp.hint_of($$ select count(*) from create_btc_round('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-0000000000e1', 2::smallint, 'manual', null, '[{"team1_id":"00000000-0000-0000-0000-000000000000","team2_id":"00000000-0000-0000-0000-000000000001","judge_ids":[]}]'::jsonb, true) $$),
  'btc_prior_round_open', 'Round 2 cannot be drawn while the last Round 1 match is open');

-- ---------- round2_done ----------
select is(
  (select load_btc_demo_field('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-0000000000e1', 'round2_done')::text)::jsonb,
  '{"teams": 20, "judges": 8, "matches": 20, "confirmed": 20}'::jsonb, 'round2_done: 20 matches, all confirmed');
reset role;
-- Give the planner statistics for this transaction's fixture before reading
-- the seeding views (as in 102_btc_cut_time_rule.sql).
analyze btc_matches, btc_teams, btc_cup_votes, btc_match_bonuses, btc_seeding_tiebreaks;
set local role authenticated;
select is((select count(*)::int from btc_round_draws where event_id = '00000000-0000-0000-0000-0000000000e1'), 2, 'both rounds have a draw record');
select is((select count(*)::int from btc_bracket_slots where event_id = '00000000-0000-0000-0000-0000000000e1'), 0, 'no bracket yet: locking the top 8 is the next step');
select is(
  (select count(*)::int from btc_standings where event_id = '00000000-0000-0000-0000-0000000000e1' and played = 2), 20,
  'every team played exactly 2 matches');
select is(
  (select count(*)::int from btc_matches m
     join btc_teams t1 on t1.id = m.team1_id join btc_teams t2 on t2.id = m.team2_id
    where m.event_id = '00000000-0000-0000-0000-0000000000e1' and t1.country_code = t2.country_code), 0,
  'nobody plays a team from their own country');
select is(
  (select count(*)::int from (
     select least(team1_id, team2_id), greatest(team1_id, team2_id) from btc_matches
      where event_id = '00000000-0000-0000-0000-0000000000e1' group by 1, 2 having count(*) > 1) x), 0,
  'nobody meets the same opponent twice');
select is(
  (select count(*)::int from btc_match_judges mj
     join btc_matches m on m.id = mj.match_id
     join btc_judges j on j.id = mj.judge_id
     join btc_teams t on t.id in (m.team1_id, m.team2_id)
    where m.event_id = '00000000-0000-0000-0000-0000000000e1' and j.country_code = t.country_code), 0,
  'no judge scores a team from their own country');
select is(
  (select min(c)::int from (select count(*) c from btc_match_judges mj join btc_matches m on m.id = mj.match_id
                             where m.event_id = '00000000-0000-0000-0000-0000000000e1' group by mj.judge_id) x), 7,
  'the judging is shared out: every judge has at least 7 of the 60 places');
select is(
  (select string_agg(t.name, ', ' order by s.total_points desc) from (
     select team_id, total_points from btc_standings where event_id = '00000000-0000-0000-0000-0000000000e1'
      order by total_points desc limit 8) s join btc_teams t on t.id = s.team_id),
  'Pour Decisions, Latte Lab, Roast Republic, Grind House, Bean Scene, Crema Crew, Kopi Kings, Espresso Express',
  'the top 8 of the standings are the expected eight');
select is(
  (select (array_agg(total_points order by total_points desc))[8] - (array_agg(total_points order by total_points desc))[9]
     from btc_standings where event_id = '00000000-0000-0000-0000-0000000000e1'), 7,
  'there is no tie at the cut: 8th and 9th are 7 points apart');
select lives_ok(
  $$ select public.generate_btc_bracket('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-0000000000e1') $$,
  'the bracket generates from the loaded standings (no tiebreak decision needed)');

-- ---------- reload and isolation ----------
select lives_ok(
  $$ select public.load_btc_demo_field('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-0000000000e1', 'roster') $$,
  'loading the roster again works even after the bracket was generated');
select is(
  (select (select count(*) from btc_matches where event_id = '00000000-0000-0000-0000-0000000000e1')
        + (select count(*) from btc_round_draws where event_id = '00000000-0000-0000-0000-0000000000e1')
        + (select count(*) from btc_bracket_slots where event_id = '00000000-0000-0000-0000-0000000000e1'))::int, 0,
  'a reload leaves no matches, draw records or bracket behind');
select is((select count(*)::int from btc_teams where event_id = '00000000-0000-0000-0000-0000000000e4'), 1, 'another test event keeps its teams');
select is((select count(*)::int from btc_teams where event_id = '00000000-0000-0000-0000-0000000000e2'), 1, 'a real event keeps its team');

-- ---------- refusals ----------
select is(pg_temp.hint_of($$ select load_btc_demo_field('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-0000000000e2', 'roster') $$), 'demo_not_test', 'a real event is refused');
select is(pg_temp.hint_of($$ select load_btc_demo_field('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-0000000000e3', 'roster') $$), 'demo_not_btc', 'another format is refused');
select is(pg_temp.hint_of($$ select load_btc_demo_field('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-0000000000e1', 'everything') $$), 'demo_stage_invalid', 'an unknown stage is refused');
select is(pg_temp.hint_of($$ select load_btc_demo_field('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-0000000000e1', null) $$), 'demo_stage_invalid', 'a missing stage is refused');

set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000005';
select is(pg_temp.hint_of($$ select load_btc_demo_field('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-0000000000e1', 'roster') $$), 'demo_event_not_found', 'a non-member sees "not found"');

reset role;
set local role anon;
select throws_ok(
  $$ select public.load_btc_demo_field('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-0000000000e1', 'roster') $$,
  '42501', null, 'anon cannot execute it');

select * from finish();
rollback;
