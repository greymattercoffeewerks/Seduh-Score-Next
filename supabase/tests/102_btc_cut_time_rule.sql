-- BTC cut: the committee's time rule is applied by the database (migration 20261211100000).
-- Teams level on points: the shortest sum of the round 1 and round 2 typed finish times takes the better seed, when
-- EVERY team in the group has exactly one well-formed time in each round and no two sums are equal. Otherwise nothing
-- is guessed: the group stays unresolved and the organiser records the order (the override and the way out of a tie).
--   * ordered by sum, decided_by 'time_rule', tiebreak_rank 1.., the fixed reason, time_sum_secs shown
--   * a tie across the 8th/9th places that the rule resolves no longer blocks generate_btc_bracket, and the bracket
--     seeds follow the rule
--   * equal sums, a missing time, a malformed time and two times in one round each leave the group UNRESOLVED and
--     the bracket still refuses
--   * a recorded order wins over the rule (decided_by 'organiser'); a partly recorded one does not
--   * a re-confirmed match moves the order (live, never stored); a non-member reads zero rows; anon is refused
--   * the migration's rollback restores the previous view (run here, inside the transaction)
-- Fixture ids are 102-specific (prefix 0e10 .. 0e60) so a parallel reviewer's database work cannot collide.
begin;
-- These small fixtures repeatedly plan complex views. Avoid compiling each short query.
set local jit = off;
select plan(36);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000001021', 'member102@test.seduh-next'),
  ('00000000-0000-0000-0000-000000001022', 'outsider102@test.seduh-next');
insert into orgs (id, name, slug) values
  ('00000000-0000-0000-0000-000000001031', 'Org 102', 'org-102'),
  ('00000000-0000-0000-0000-000000001032', 'Other Org 102', 'other-org-102');
insert into org_members (org_id, user_id, role) values
  ('00000000-0000-0000-0000-000000001031', '00000000-0000-0000-0000-000000001021', 'organiser'),
  ('00000000-0000-0000-0000-000000001032', '00000000-0000-0000-0000-000000001022', 'organiser');
insert into events (id, org_id, format, name) values
  ('00000000-0000-0000-0000-0000000e1102', '00000000-0000-0000-0000-000000001031', 'btc', 'Rule resolves'),
  ('00000000-0000-0000-0000-0000000e2102', '00000000-0000-0000-0000-000000001031', 'btc', 'Equal sums'),
  ('00000000-0000-0000-0000-0000000e3102', '00000000-0000-0000-0000-000000001031', 'btc', 'Missing time'),
  ('00000000-0000-0000-0000-0000000e4102', '00000000-0000-0000-0000-000000001031', 'btc', 'Malformed time'),
  ('00000000-0000-0000-0000-0000000e5102', '00000000-0000-0000-0000-000000001031', 'btc', 'Two times in a round'),
  ('00000000-0000-0000-0000-0000000e6102', '00000000-0000-0000-0000-000000001031', 'btc', 'Organiser override'),
  ('00000000-0000-0000-0000-0000000e7102', '00000000-0000-0000-0000-000000001031', 'btc', 'Rollback event');

-- team id: prefix p and an index (Ti is i*10; Xi is 100+i*10; the filler is 99*10).
create function pg_temp.tid(p text, i int) returns uuid language sql as $f$
  select ('00000000-0000-0000-' || p || '-' || lpad((i * 10)::text, 12, '0'))::uuid
$f$;
create function pg_temp.mid(p text, i int) returns uuid language sql as $f$
  select ('00000000-0000-0000-' || p || '-1' || lpad(i::text, 11, '0'))::uuid
$f$;

-- Teams: F (filler: plays everybody, tops the table), T1..T6 (40..31 tokens, seeds 2..7), X1..X3 (20 tokens in
-- BOTH rounds, so identical points: seeds 8 to 10 in some order, a tie ACROSS the 8th/9th places).
-- x_notes: the time notes of X1..X3 as {r1, r2} pairs flattened: {x1r1, x1r2, x2r1, x2r2, x3r1, x3r2}; '' is no time.
create function pg_temp.mk(p text, ev uuid, x_notes text[]) returns void language plpgsql as $f$
declare
  i int; r int; m uuid; c int; tok int; idx int; mi int := 0;
  toks int[] := array[40, 38, 36, 34, 32, 31];
begin
  insert into btc_teams (id, event_id, name) values (pg_temp.tid(p, 99), ev, 'Filler');
  insert into btc_teams (id, event_id, name) select pg_temp.tid(p, g), ev, 'T' || g from generate_series(1, 6) g;
  insert into btc_teams (id, event_id, name) select pg_temp.tid(p, 10 + g), ev, 'X' || g from generate_series(1, 3) g;
  insert into btc_judges (id, event_id, name)
    select pg_temp.tid(p, 900 + g), ev, 'J' || g from generate_series(1, 3) g;
  for i in 1..9 loop
    idx := case when i <= 6 then i else 10 + (i - 6) end;
    tok := case when i <= 6 then toks[i] else 20 end;
    for r in 1..2 loop
      mi := mi + 1;
      insert into btc_matches (id, event_id, round, team1_id, team2_id, status, prelim_round, team1_time_note, team2_time_note)
      values (pg_temp.mid(p, mi), ev, 'preliminary', pg_temp.tid(p, idx), pg_temp.tid(p, 99), 'confirmed', r,
              case when i <= 6 then '8:0' || i else nullif(x_notes[(i - 7) * 2 + r], '') end, '9:59')
      returning id into m;
      insert into btc_match_judges (match_id, judge_id) select m, pg_temp.tid(p, 900 + j) from generate_series(1, 3) j;
      for c in 1..15 loop
        insert into btc_cup_votes (match_id, cup_number, team1_tokens)
        values (m, c, least(3, greatest(0, tok - 3 * (c - 1))));
      end loop;
      insert into btc_match_bonuses (match_id, fastest_team_id) values (m, null);
    end loop;
  end loop;
end $f$;

--   X1 = 8:00 + 8:30 = 16:30   X2 = 7:50 + 8:20 = 16:10   X3 = 9:00 + 8:00 = 17:00   -> X2, X1, X3
select pg_temp.mk('0e10', '00000000-0000-0000-0000-0000000e1102', array['8:00','8:30','7:50','8:20','9:00','8:00']);
--   X1 = 16:30, X2 = 16:30 (equal), X3 = 17:00
select pg_temp.mk('0e20', '00000000-0000-0000-0000-0000000e2102', array['8:00','8:30','8:10','8:20','9:00','8:00']);
--   X3 has no round 2 time
select pg_temp.mk('0e30', '00000000-0000-0000-0000-0000000e3102', array['8:00','8:30','7:50','8:20','9:00','']);
--   X2's round 1 note does not parse
select pg_temp.mk('0e40', '00000000-0000-0000-0000-0000000e4102', array['8:00','8:30','8.50','8:20','9:00','8:00']);
--   as event 1, then X1 gets a SECOND typed time in round 1 (two matches in one round)
select pg_temp.mk('0e50', '00000000-0000-0000-0000-0000000e5102', array['8:00','8:30','7:50','8:20','9:00','8:00']);
insert into btc_matches (id, event_id, round, team1_id, team2_id, status, prelim_round, team1_time_note, team2_time_note)
values (pg_temp.mid('0e50', 90), '00000000-0000-0000-0000-0000000e5102', 'preliminary',
        pg_temp.tid('0e50', 11), pg_temp.tid('0e50', 99), 'confirmed', 1, '1:00', '9:59');
select pg_temp.mk('0e60', '00000000-0000-0000-0000-0000000e6102', array['8:00','8:30','7:50','8:20','9:00','8:00']);
select pg_temp.mk('0e70', '00000000-0000-0000-0000-0000000e7102', array['8:00','8:30','7:50','8:20','9:00','8:00']);

-- fresh in-transaction rows have no statistics; without this the view's window plan can crawl
analyze btc_matches; analyze btc_teams; analyze btc_cup_votes; analyze btc_match_bonuses; analyze btc_seeding_tiebreaks;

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
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000001021';

-- ---------- 1. the rule resolves a group of three across the 8th/9th places ----------
select is((select count(*)::int from btc_seeding_order where event_id = '00000000-0000-0000-0000-0000000e1102' and tied_count = 3), 3,
  'fixture: X1, X2 and X3 are level on points');
select is((select array_agg(team_id order by seed) from btc_seeding_order where event_id = '00000000-0000-0000-0000-0000000e1102' and seed between 8 and 10),
  array[pg_temp.tid('0e10', 12), pg_temp.tid('0e10', 11), pg_temp.tid('0e10', 13)],
  'the shortest combined time takes the better seed: X2 (16:10), X1 (16:30), X3 (17:00)');
select is((select group_resolved from btc_seeding_order where team_id = pg_temp.tid('0e10', 11)), true, 'the group is resolved by the rule');
select is((select decided_by from btc_seeding_order where team_id = pg_temp.tid('0e10', 11)), 'time_rule', 'and says it was the time rule');
select is((select time_sum_secs from btc_seeding_order where team_id = pg_temp.tid('0e10', 12)), 970, 'X2''s sum is 16:10 (970 seconds)');
select is((select tiebreak_rank from btc_seeding_order where team_id = pg_temp.tid('0e10', 12))::int, 1, 'rank 1 for the shortest sum');
select is((select reason from btc_seeding_order where team_id = pg_temp.tid('0e10', 13)), 'Shortest combined preliminary time (committee rule)', 'with the fixed reason');
select is((select decided_by from btc_seeding_order where team_id = pg_temp.tid('0e10', 1)), null, 'a team in no tie has no decided_by');
select is((select count(*)::int from btc_seeding_tiebreaks where event_id = '00000000-0000-0000-0000-0000000e1102'), 0, 'nothing is stored: the rule is derived');
select lives_ok(
  $$ select generate_btc_bracket('00000000-0000-0000-0000-000000001031', '00000000-0000-0000-0000-0000000e1102') $$,
  'the tie across the cut no longer blocks the bracket');
select is((select team2_id from btc_bracket_slots where slot_label = 'qf1' and event_id = '00000000-0000-0000-0000-0000000e1102'),
  pg_temp.tid('0e10', 12), 'seed 8 (qf1 v seed 1) is X2, the shortest time');

-- ---------- 2. what the rule cannot separate stays unresolved, and the bracket still refuses ----------
select is((select group_resolved from btc_seeding_order where team_id = pg_temp.tid('0e20', 11)), false, 'equal sums: unresolved');
select is((select decided_by from btc_seeding_order where team_id = pg_temp.tid('0e20', 11)), null, 'and nobody decided it');
select is((select time_sum_secs from btc_seeding_order where team_id = pg_temp.tid('0e20', 12)),
          (select time_sum_secs from btc_seeding_order where team_id = pg_temp.tid('0e20', 11)), 'fixture: X1 and X2 have the same sum');
select throws_ok(
  $$ select generate_btc_bracket('00000000-0000-0000-0000-000000001031', '00000000-0000-0000-0000-0000000e2102') $$,
  'P0001', 'generate_btc_bracket: teams are tied for the 8th qualifying spot — resolve the tie before generating the bracket',
  'equal sums: the bracket refuses until the organiser orders them');
select is((select group_resolved from btc_seeding_order where team_id = pg_temp.tid('0e30', 13)), false, 'a missing round 2 time: unresolved');
select is((select time_sum_secs from btc_seeding_order where team_id = pg_temp.tid('0e30', 13)), null, 'and that team has no sum');
select is((select time_sum_secs from btc_seeding_order where team_id = pg_temp.tid('0e30', 11)), 990, 'while a complete team still shows its sum');
select is((select group_resolved from btc_seeding_order where team_id = pg_temp.tid('0e40', 11)), false, 'a note that does not parse: unresolved');
select is((select group_resolved from btc_seeding_order where team_id = pg_temp.tid('0e50', 12)), false, 'two typed times in one round for one team: unresolved');
select throws_ok(
  $$ select generate_btc_bracket('00000000-0000-0000-0000-000000001031', '00000000-0000-0000-0000-0000000e3102') $$,
  'P0001', 'generate_btc_bracket: teams are tied for the 8th qualifying spot — resolve the tie before generating the bracket',
  'a missing time: the bracket refuses');

-- ---------- 3. the organiser's recorded order wins over the rule ----------
select is((select decided_by from btc_seeding_order where team_id = pg_temp.tid('0e60', 11)), 'time_rule', 'fixture: the rule decides before any record');
select lives_ok(
  $$ select record_btc_seeding_tiebreak('00000000-0000-0000-0000-000000001031', '00000000-0000-0000-0000-0000000e6102',
       array[pg_temp.tid('0e60', 13), pg_temp.tid('0e60', 11), pg_temp.tid('0e60', 12)], 'Head judge ruled a penalty') $$,
  'the organiser can still record an order for a resolved group');
select is((select array_agg(team_id order by seed) from btc_seeding_order where event_id = '00000000-0000-0000-0000-0000000e6102' and seed between 8 and 10),
  array[pg_temp.tid('0e60', 13), pg_temp.tid('0e60', 11), pg_temp.tid('0e60', 12)], 'the recorded order is the seed order');
select is((select decided_by from btc_seeding_order where team_id = pg_temp.tid('0e60', 13)), 'organiser', 'and says it was the organiser');
select is((select reason from btc_seeding_order where team_id = pg_temp.tid('0e60', 13)), 'Head judge ruled a penalty', 'with the organiser''s own reason');
delete from btc_seeding_tiebreaks where team_id = pg_temp.tid('0e60', 11);
select is((select decided_by from btc_seeding_order where team_id = pg_temp.tid('0e60', 11)), 'time_rule',
  'a partly recorded order is ignored: the rule decides again');

-- ---------- 3b. the dispute pack records how the cut was settled ----------
select is((get_dispute_pack('00000000-0000-0000-0000-000000001031', '00000000-0000-0000-0000-0000000e1102') ->> 'pack_version')::int, 3,
  'the dispute pack is version 3 (the seed order joined it)');
select is((get_dispute_pack('00000000-0000-0000-0000-000000001031', '00000000-0000-0000-0000-0000000e1102') -> 'counts' ->> 'btc_seeding_order')::int, 10,
  'the pack counts one seed row per team with a result, this event only');
select is(
  (select string_agg(r ->> 'decided_by', ',' order by (r ->> 'seed')::int)
     from jsonb_array_elements(get_dispute_pack('00000000-0000-0000-0000-000000001031', '00000000-0000-0000-0000-0000000e1102') -> 'btc' -> 'seeding_order') r
    where r ->> 'decided_by' is not null),
  'time_rule,time_rule,time_rule', 'the pack says the three level teams were settled by the time rule, though no tiebreak row exists');
select ok(
  exists (select 1 from jsonb_array_elements_text(
    get_dispute_pack('00000000-0000-0000-0000-000000001031', '00000000-0000-0000-0000-0000000e1102') -> 'about') a
    where a like '%seeding_order%' and a like '%time_rule%'),
  'the pack''s own notes explain seeding_order and the time rule');

-- ---------- 4. it is live: re-confirming a match with a different time moves the order ----------
reset role;
update btc_matches set team1_time_note = '6:00'
 where id = pg_temp.mid('0e10', 17) and event_id = '00000000-0000-0000-0000-0000000e1102';
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000001021';
select is((select array_agg(team_id order by seed) from btc_seeding_order where event_id = '00000000-0000-0000-0000-0000000e1102' and seed between 8 and 10),
  array[pg_temp.tid('0e10', 13), pg_temp.tid('0e10', 12), pg_temp.tid('0e10', 11)],
  'X3''s round 1 time changed (9:00 to 6:00): X3 is now first');

-- ---------- 5. access ----------
reset role;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000001022';
select is((select count(*)::int from btc_seeding_order), 0, 'a non-member reads zero rows');
reset role;
set local role anon;
select throws_ok($$ select * from btc_seeding_order $$, '42501', null, 'anon is refused');
reset role;

-- ---------- 6. the migration's rollback restores the previous view ----------
drop view btc_seeding_order;
create view btc_seeding_order
  with (security_invoker = true) as
with counted as (
  select s.event_id, s.team_id, s.played, s.wins, s.total_points,
         count(*) over (partition by s.event_id, s.total_points) as tied_count
  from btc_standings s
),
joined as (
  select c.*, t.tiebreak_rank, t.reason,
         count(t.tiebreak_rank) over (partition by c.event_id, c.total_points) as ranked_count
  from counted c
  left join btc_seeding_tiebreaks t
    on t.event_id = c.event_id and t.team_id = c.team_id and t.total_points = c.total_points and t.group_size = c.tied_count
),
resolved as (
  select j.*, (j.tied_count = 1 or j.ranked_count = j.tied_count) as group_resolved from joined j
)
select event_id, team_id, played, wins, total_points, tied_count::int as tied_count,
  case when group_resolved then tiebreak_rank end as tiebreak_rank,
  case when group_resolved then reason end as reason,
  group_resolved,
  (row_number() over (partition by event_id
    order by total_points desc, case when group_resolved then tiebreak_rank end asc nulls last, team_id))::int as seed
from resolved;
revoke all on btc_seeding_order from anon, authenticated;
grant select on btc_seeding_order to authenticated;
select is((select count(*)::int from information_schema.columns where table_name = 'btc_seeding_order' and column_name in ('time_sum_secs', 'decided_by')), 0,
  'rolled back: the two columns are gone');
select is((select group_resolved from btc_seeding_order where team_id = pg_temp.tid('0e70', 11)), false,
  'rolled back: the same event is unresolved again (the organiser decides by hand)');

select * from finish();
rollback;
