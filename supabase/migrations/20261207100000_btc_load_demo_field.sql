-- Seduh Score Next · BTC demo data, second generation: load_btc_demo_field(org, event, stage)
--
-- Why: the first demo (load_btc_demo, 20261009120000) is 8 teams in one round robin. The real competition (and the
-- March 2027 shadow beta) is about 20 teams in TWO preliminary rounds with a top-8 cut, judges and teams carry a
-- country, and the draw avoids rematches and same-country opponents. This loads that shape into a TEST event so a
-- presentation can start at the interesting moment instead of scoring 20 matches by hand.
--
-- Three stages (p_stage):
--   roster            20 teams and 8 judges, no matches.
--   round1_last_match Round 1 drawn and 9 of its 10 matches confirmed; the 10th is left pending, so the presenter
--                     scores it, confirms it and then draws Round 2 (random, avoiding repeat opponents and same-
--                     country pairs) live.
--   round2_done       Rounds 1 and 2 both drawn and fully confirmed, no bracket yet: "Lock the top 8" is the next tap
--                     and the cut shows who goes through.
--
-- The field (fixed, deterministic): 10 countries (BN MY SG ID TH PH VN plus the guests HK KR TW), 1 to 3 teams each,
-- playful names; 8 judges with a country each (MY SG ID TH PH VN HK KR). The two rounds were drawn offline with a fixed
-- seed so that nobody meets a same-country team, nobody meets the same opponent twice, and no judge scores a team from
-- their own country; they are listed in v_plan below as {round, team position a, team position b, judge positions}.
-- Cups follow the first demo's formula (a strength gap per place, a per-match form offset, a per-cup wobble), scaled for
-- 20 teams, so results look real and are the same on every load. After round2_done the standings have NO tie around
-- the cut (8th Espresso Express 62 points, 9th Mocha Mob 55), so the top 8 is chosen without a tiebreak decision.
-- Finish times are not typed (not needed for the demo).
--
-- Same safety as load_btc_demo, one transaction, as the CALLER (security invoker: the caller's own RLS applies):
-- refuses unless the event belongs to p_org_id, is BTC and is a TEST event (the row is locked for the call). It wipes
-- the event's BTC data first (bracket slots, matches, round draw records, judges, teams), so loading again starts over.
-- Rows are written directly, as load_btc_demo does: demo data on a test event, no ledger to keep (test events are not
-- logged, D9). Returns { teams, judges, matches, confirmed } as jsonb.
-- Refusals carry a hint: demo_event_not_found, demo_not_btc, demo_not_test, demo_stage_invalid.
--
-- The client mirrors the counts in src/formats/btc/demo.js (DEMO_FIELD_*): change both.
--
-- rollback:
--   drop function if exists public.load_btc_demo_field(uuid, uuid, text);
--   (data already loaded stays; delete it from the event like any other test data)

create or replace function public.load_btc_demo_field(
  p_org_id uuid,
  p_event_id uuid,
  p_stage text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_format text;
  v_is_test boolean;
  v_team_ids uuid[];
  v_judge_ids uuid[];
  v_team_names constant text[] := array[
    'Bean Scene', 'Pour Decisions', 'Roast Republic', 'Latte Lab', 'Espresso Express',
    'Flat White Fury', 'Crema Crew', 'Mocha Mob', 'Phin Phreaks', 'Drip Society',
    'Grind House', 'Kopi Kings', 'Steam Team', 'Filter Fiends', 'Siphon Society',
    'Portafilter Pals', 'Cherry Pickers', 'Cold Brew Crew', 'Tamper Tantrum', 'Single Origin Squad'
  ];
  v_team_countries constant text[] := array[
    'BN', 'MY', 'SG', 'ID', 'TH',
    'HK', 'MY', 'PH', 'VN', 'MY',
    'SG', 'BN', 'ID', 'TH', 'TW',
    'PH', 'VN', 'ID', 'HK', 'KR'
  ];
  v_judge_countries constant text[] := array['MY', 'SG', 'ID', 'TH', 'PH', 'VN', 'HK', 'KR'];
  v_team_count constant int := array_length(v_team_names, 1);
  v_judge_count constant int := array_length(v_judge_countries, 1);
  -- {r: preliminary round, a/b: team positions, j: judge positions}, in draw order
  v_plan constant jsonb := '[
    {"r":1,"a":17,"b":3,"j":[1,3,4]},{"r":1,"a":19,"b":15,"j":[2,5,6]},{"r":1,"a":2,"b":6,"j":[2,3,8]},
    {"r":1,"a":8,"b":18,"j":[1,4,7]},{"r":1,"a":20,"b":12,"j":[5,6,7]},{"r":1,"a":9,"b":7,"j":[2,3,8]},
    {"r":1,"a":4,"b":16,"j":[1,4,6]},{"r":1,"a":10,"b":1,"j":[5,7,8]},{"r":1,"a":14,"b":11,"j":[1,3,5]},
    {"r":1,"a":13,"b":5,"j":[2,6,7]},
    {"r":2,"a":5,"b":6,"j":[1,2,8]},{"r":2,"a":2,"b":17,"j":[3,4,5]},{"r":2,"a":13,"b":16,"j":[4,6,7]},
    {"r":2,"a":1,"b":8,"j":[1,2,8]},{"r":2,"a":18,"b":19,"j":[4,5,6]},{"r":2,"a":3,"b":10,"j":[3,7,8]},
    {"r":2,"a":9,"b":12,"j":[1,2,3]},{"r":2,"a":20,"b":11,"j":[4,5,6]},{"r":2,"a":4,"b":15,"j":[1,7,8]},
    {"r":2,"a":14,"b":7,"j":[2,3,5]}
  ]'::jsonb;
  v_last_rounds int;
  v_item jsonb;
  v_n int := 0;
  v_round int;
  v_a int;
  v_b int;
  v_match_id uuid;
  v_status text;
  v_matches int := 0;
  v_confirmed int := 0;
  v_base timestamptz := clock_timestamp();
begin
  if p_org_id is distinct from app.org_id_for_event(p_event_id) then
    raise exception 'load_btc_demo_field: event not found' using hint = 'demo_event_not_found';
  end if;

  select format, is_test into v_format, v_is_test
  from public.events where id = p_event_id
  for update;

  if v_format is null then
    raise exception 'load_btc_demo_field: event not found' using hint = 'demo_event_not_found';
  end if;
  if v_format <> 'btc' then
    raise exception 'load_btc_demo_field: demo data is only available for BTC events' using hint = 'demo_not_btc';
  end if;
  if v_is_test is not true then
    raise exception 'load_btc_demo_field: demo data can only be loaded into a test event' using hint = 'demo_not_test';
  end if;
  if p_stage is null or p_stage not in ('roster', 'round1_last_match', 'round2_done') then
    raise exception 'load_btc_demo_field: the stage must be roster, round1_last_match or round2_done'
      using hint = 'demo_stage_invalid';
  end if;

  -- Wipe, children first. Draw records and seeding decisions belong to the event too.
  delete from public.btc_bracket_slots where event_id = p_event_id;
  delete from public.btc_matches where event_id = p_event_id;
  delete from public.btc_round_draws where event_id = p_event_id;
  delete from public.btc_seeding_tiebreaks where event_id = p_event_id;
  delete from public.btc_judges where event_id = p_event_id;
  delete from public.btc_teams where event_id = p_event_id;

  v_team_ids := array(select gen_random_uuid() from generate_series(1, v_team_count));
  v_judge_ids := array(select gen_random_uuid() from generate_series(1, v_judge_count));

  insert into public.btc_teams (id, event_id, name, country_code)
  select v_team_ids[i], p_event_id, v_team_names[i], v_team_countries[i] from generate_series(1, v_team_count) i;

  insert into public.btc_judges (id, event_id, name, country_code)
  select v_judge_ids[i], p_event_id, 'Judge ' || i, v_judge_countries[i] from generate_series(1, v_judge_count) i;

  if p_stage <> 'roster' then
    v_last_rounds := case p_stage when 'round1_last_match' then 1 else 2 end;

    for v_item in select value from jsonb_array_elements(v_plan) loop
      v_round := (v_item ->> 'r')::int;
      continue when v_round > v_last_rounds;
      v_n := v_n + 1;
      v_a := (v_item ->> 'a')::int;
      v_b := (v_item ->> 'b')::int;
      v_match_id := gen_random_uuid();
      -- The very last match of round 1 stays open in the first stage: the presenter scores it live.
      v_status := case when p_stage = 'round1_last_match' and v_n = 10 then 'pending' else 'confirmed' end;

      -- created_at one millisecond apart, so "match number" (created_at order) follows the draw order.
      insert into public.btc_matches (id, event_id, round, prelim_round, team1_id, team2_id, status, created_at)
      values (v_match_id, p_event_id, 'preliminary', v_round, v_team_ids[v_a], v_team_ids[v_b], v_status,
              v_base + (v_n * interval '1 millisecond'));
      v_matches := v_matches + 1;

      insert into public.btc_match_judges (match_id, judge_id)
      select v_match_id, v_judge_ids[j::int]
      from jsonb_array_elements_text(v_item -> 'j') j;

      if v_status = 'confirmed' then
        v_confirmed := v_confirmed + 1;
        -- 15 cups. Same shape as load_btc_demo's formula; the strength gap per place is 0.12 for 20 teams.
        insert into public.btc_cup_votes (match_id, cup_number, team1_tokens)
        select v_match_id, c,
               greatest(0, least(3, round(
                 1.5
                 + (v_b - v_a) * 0.12
                 + (((v_a * 5 + v_b * 11) % 7) - 3) * 0.12
                 + (((v_a * 2 + v_b * 3 + c * c + 3 * c) % 7) - 3) * 0.3
               )::int))
        from generate_series(1, 15) c;

        insert into public.btc_match_bonuses (match_id, fastest_team_id)
        values (v_match_id, case when (v_a + v_b) % 2 = 0 then v_team_ids[v_a] else v_team_ids[v_b] end);
      end if;
    end loop;

    -- How each round was drawn: random, no repeat opponents, no same-country pairs (the plan above honours both).
    insert into public.btc_round_draws
      (event_id, prelim_round, mode, seed, match_count, avoid_rematches, avoid_same_country, conflict_ticks)
    select p_event_id, r, 'random', 'demo-round-' || r, 10, true, true, '[]'::jsonb
    from generate_series(1, v_last_rounds) r;
  end if;

  return jsonb_build_object('teams', v_team_count, 'judges', v_judge_count,
                            'matches', v_matches, 'confirmed', v_confirmed);
end;
$$;

revoke execute on function public.load_btc_demo_field(uuid, uuid, text) from public, anon;
grant execute on function public.load_btc_demo_field(uuid, uuid, text) to authenticated;
grant execute on function public.load_btc_demo_field(uuid, uuid, text) to service_role;
