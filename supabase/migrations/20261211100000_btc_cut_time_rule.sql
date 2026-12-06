-- Seduh Score Next · BTC cut: the committee's time rule is applied by the database
--
-- Why: the committee's rule (owner-decided 2026-12-06): teams level on score at the top-8 cut, the shortest cumulative
-- preliminary time goes through (the sum of each team's round 1 and round 2 finish times). Until now the database
-- seeded level teams by an order the organiser typed in by hand (btc_seeding_tiebreaks), with the times shown
-- "for guidance, you decide". The server is the sole authority on who qualifies, so it now applies the rule itself.
--
-- What changes (btc_seeding_order only; dropped and recreated with the same grants; nothing depends on it):
--   * a group of teams level on points is RESOLVED by the time rule when EVERY team in it has exactly one typed,
--     well-formed finish time (M:SS) in round 1 and exactly one in round 2, and no two teams have the same sum.
--     The shortest sum takes the best seed. Computed live from the confirmed preliminary matches, never stored,
--     so a re-confirmed match moves it (as the points already do). A note that does not parse, a missing time,
--     a team that played twice in a round, or two equal sums leave the group UNRESOLVED: nothing is guessed.
--   * the organiser's recorded order still wins when it is a complete decision for exactly that group (the organiser
--     confirms the cut). A recorded order is the override and the way out of a time tie.
--   * two columns are appended: time_sum_secs (the sum, null when it cannot be formed) and decided_by
--     ('organiser' | 'time_rule' | null for a team in no tie or an unresolved one). For a time-rule group
--     tiebreak_rank is 1 for the shortest sum and reason is the fixed text below.
--   * generate_btc_bracket and record_btc_seeding_tiebreak are NOT edited: they read group_resolved and points, so a
--     tie across the 8th/9th places that the rule resolves no longer blocks the bracket, and one it cannot resolve
--     still does, exactly as before. The time parse is the same as src/core/duration.js parseDuration.
--   Not touched: confirm_btc_match, btc_standings, btc_prelim_times (no new write path, no table, no grant).
--
-- rollback: drop the two appended columns by restoring the previous definition (it cannot be CREATE OR REPLACEd back
--   because that cannot drop columns):
--   drop view btc_seeding_order;
--   create view btc_seeding_order
--     with (security_invoker = true) as
--   with counted as (
--     select
--       s.event_id,
--       s.team_id,
--       s.played,
--       s.wins,
--       s.total_points,
--       count(*) over (partition by s.event_id, s.total_points) as tied_count
--     from btc_standings s
--   ),
--   joined as (
--     select
--       c.*,
--       t.tiebreak_rank,
--       t.reason,
--       count(t.tiebreak_rank) over (partition by c.event_id, c.total_points) as ranked_count
--     from counted c
--     left join btc_seeding_tiebreaks t
--       on t.event_id = c.event_id
--      and t.team_id = c.team_id
--      and t.total_points = c.total_points
--      and t.group_size = c.tied_count
--   ),
--   resolved as (
--     select
--       j.*,
--       (j.tied_count = 1 or j.ranked_count = j.tied_count) as group_resolved
--     from joined j
--   )
--   select
--     event_id,
--     team_id,
--     played,
--     wins,
--     total_points,
--     tied_count::int as tied_count,
--     -- a rank and its reason exist only as part of a COMPLETE decision for this exact group
--     case when group_resolved then tiebreak_rank end as tiebreak_rank,
--     case when group_resolved then reason end as reason,
--     group_resolved,
--     (row_number() over (
--       partition by event_id
--       order by total_points desc,
--                case when group_resolved then tiebreak_rank end asc nulls last, team_id
--     ))::int as seed
--   from resolved;
--
--   revoke all on btc_seeding_order from anon, authenticated;
--   grant select on btc_seeding_order to authenticated;

drop view btc_seeding_order;

create view btc_seeding_order
  with (security_invoker = true) as
with prelim_notes as (
  -- One row per team per confirmed preliminary match, the typed time only when there is one (blank is no time).
  select m.event_id, x.team_id, coalesce(m.prelim_round, 1) as prelim_round,
         nullif(btrim(x.note, E' \t\r\n'), '') as note
  from btc_matches m
  cross join lateral (values (m.team1_id, m.team1_time_note), (m.team2_id, m.team2_time_note)) as x(team_id, note)
  where m.round = 'preliminary' and m.status = 'confirmed'
),
team_times as (
  -- A sum exists only for exactly one typed time in round 1 and exactly one in round 2, both M:SS.
  select
    event_id,
    team_id,
    case
      when count(note) filter (where prelim_round = 1) = 1
       and count(note) filter (where prelim_round = 2) = 1
       and count(*) filter (where prelim_round in (1, 2) and note ~ '^[0-9]{1,2}:[0-5][0-9]$') = 2
      then sum(split_part(note, ':', 1)::int * 60 + split_part(note, ':', 2)::int)
             filter (where prelim_round in (1, 2) and note ~ '^[0-9]{1,2}:[0-5][0-9]$')::int
    end as time_sum_secs
  from prelim_notes
  group by event_id, team_id
),
counted as (
  select
    s.event_id,
    s.team_id,
    s.played,
    s.wins,
    s.total_points,
    count(*) over (partition by s.event_id, s.total_points) as tied_count,
    tt.time_sum_secs
  from btc_standings s
  left join team_times tt on tt.event_id = s.event_id and tt.team_id = s.team_id
),
joined as (
  select
    c.*,
    t.tiebreak_rank,
    t.reason,
    count(t.tiebreak_rank) over (partition by c.event_id, c.total_points) as ranked_count,
    count(c.time_sum_secs) over (partition by c.event_id, c.total_points) as timed_count,
    -- 1 = shortest sum; only read when every team in the group has a sum (no nulls to rank)
    dense_rank() over (partition by c.event_id, c.total_points order by c.time_sum_secs) as time_rank
  from counted c
  left join btc_seeding_tiebreaks t
    on t.event_id = c.event_id
   and t.team_id = c.team_id
   and t.total_points = c.total_points
   and t.group_size = c.tied_count
),
decided as (
  select
    j.*,
    (j.tied_count > 1 and j.ranked_count = j.tied_count) as by_organiser,
    -- every team timed, and no two sums equal (the highest dense rank is the group size)
    (j.tied_count > 1 and j.timed_count = j.tied_count
       and max(j.time_rank) over (partition by j.event_id, j.total_points) = j.tied_count) as by_time_rule
  from joined j
),
resolved as (
  select
    d.*,
    (d.tied_count = 1 or d.by_organiser or d.by_time_rule) as group_resolved
  from decided d
)
select
  event_id,
  team_id,
  played,
  wins,
  total_points,
  tied_count::int as tied_count,
  -- a rank and its reason exist only as part of a COMPLETE decision for this exact group
  case
    when by_organiser then tiebreak_rank
    when by_time_rule then time_rank::smallint
  end as tiebreak_rank,
  case
    when by_organiser then reason
    when by_time_rule then 'Shortest combined preliminary time (committee rule)'
  end as reason,
  group_resolved,
  (row_number() over (
    partition by event_id
    order by total_points desc,
             case
               when by_organiser then tiebreak_rank
               when by_time_rule then time_rank::smallint
             end asc nulls last, team_id
  ))::int as seed,
  time_sum_secs,
  case when by_organiser then 'organiser' when by_time_rule then 'time_rule' end as decided_by
from resolved;

revoke all on btc_seeding_order from anon, authenticated;
grant select on btc_seeding_order to authenticated;
