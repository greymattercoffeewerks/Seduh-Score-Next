-- Seduh Score Next - Liga Seduh stage 2.3: the rules in SQL (results, table, finalists, draw checks) and the views
--
-- The database is the authority; the browser previews with src/formats/liga-seduh/ (resolveMatch.js, standings.js,
-- finalists.js, schedule.js), and ONE shared fixture (supabase/tests/fixtures/liga-parity.json, played by Vitest and by
-- pgTAP 135) holds the two together. A change to a rule here or there fails one side.
--
--   * app.liga_resolve(match): the vote counts of one match in, its stage and (when decided) placings, points and recorded votes
--     out. A port of resolveMatch.js: points 3/1/0 (a duo 3/1); a revote only ORDERS, it never adds to the votes recorded;
--     triad 2-1-0 clean, 3-0-0 sweep (the other two revote), 1-1-1 the tiebreaker judge picks the winner (+1 vote) and the
--     other two revote; duo 2-0 clean, 1-1 judge (+1 vote); a Final of 5 votes (3 brewers + 2 external judges): 5-0-0,
--     4-1-0, 3-2-0 clean, 2-2-1 revote between the level pair (third out), 3-1-1 revote between the level pair for 2nd
--     and 3rd (the legacy app ordered them by list position); a Final of two brewers has 4 votes and a 2-2 goes to the judge.
--   * app.liga_walkover_rule(): THE one place the walkover's points and recorded votes are written (3 and 0). The owner has
--     not confirmed the value (spec Q1); change it here and in WALKOVER_POINTS / WALKOVER_VOTES (resolveMatch.js), nowhere else.
--   * liga_match_results (view, security_invoker): one row per brewer per match that has a result. liga_standings (view,
--     security_invoker): the league table, derived from CONFIRMED regular matches only (the Final never feeds it). Level
--     brewers share a position (rank), as src/core/ranking does; ordered by points, 1st places, votes received.
--   * app.liga_pick_finalists(event): the port of finalists.js: brewers clearly inside the cut are locked in, a group level
--     on every key across the cut line is contested; a withdrawn brewer is skipped.
--   * app.liga_check_draw(...): the server's re-check of ANY draw it is handed (validateSchedule): everyone exactly once per
--     round, group sizes the field needs, nobody meets the same opponent twice. It never trusts the client.
--
-- rollback:
--   drop view if exists liga_standings;
--   drop view if exists liga_match_results;
--   drop function if exists app.liga_check_draw(jsonb, uuid[], text[], uuid, boolean);
--   drop function if exists app.liga_pair_key(uuid, uuid);
--   drop function if exists app.liga_pairs_played(uuid);
--   drop function if exists app.liga_mid_round(uuid);
--   drop function if exists app.liga_rounds_played(uuid);
--   drop function if exists app.liga_pick_finalists(uuid, int);
--   drop view if exists liga_final_judges;
--   drop function if exists app.liga_resolve(uuid);
--   drop function if exists app.liga_order_revote(uuid, uuid[], int);
--   drop function if exists app.liga_max_rounds(int);
--   drop function if exists app.liga_group_sizes(int);
--   drop function if exists app.liga_points(text, int);
--   drop function if exists app.liga_walkover_rule();

-- ============ constants: the walkover, the points ============

create or replace function app.liga_walkover_rule()
returns table (points int, votes int)
language sql
immutable
set search_path = ''
as $$
  select 3, 0;
$$;

create or replace function app.liga_points(p_type text, p_place int)
returns int
language sql
immutable
set search_path = ''
as $$
  select case p_type
    when 'triad' then (array[3, 1, 0])[p_place]
    when 'duo' then (array[3, 1])[p_place]
  end;
$$;

-- ============ the shape of a round (mirrors schedule.js groupSizes / maxRounds) ============

-- Groups of three, with duos where the field does not divide by 3: n mod 3 = 2 is one duo, n mod 3 = 1 is two duos.
create or replace function app.liga_group_sizes(p_n int)
returns int[]
language sql
immutable
set search_path = ''
as $$
  select case when p_n is null or p_n < 2 then '{}'::int[]
    else array_fill(2, array[d]) || array_fill(3, array[case when p_n = 2 then 0 else (p_n - d * 2) / 3 end])
  end
  from (select case when p_n % 3 = 0 then 0 when p_n % 3 = 2 then 1 else 2 end as d) x;
$$;

-- The cautious ceiling: floor((n - 1) / 2) rounds, and exactly four brewers may play three (two duos a round).
-- A ceiling, not a promise: small fields (5 to 7 brewers) cannot actually draw two rounds.
create or replace function app.liga_max_rounds(p_n int)
returns int
language sql
immutable
set search_path = ''
as $$
  select case when p_n = 4 then 3
              when p_n < 3 then (case when p_n = 2 then 1 else 0 end)
              else (p_n - 1) / 2 end;
$$;

-- ============ a revote: the two cups in `pool`, ordered best first, or null while incomplete or level ============

create or replace function app.liga_order_revote(p_match_id uuid, p_pool uuid[], p_voters int)
returns uuid[]
language plpgsql
stable
set search_path = ''
as $$
declare
  v_n  int;
  v_a  int;
  v_b  int;
begin
  -- a revote is complete when every voter's vote is in (the counts add up to the voters) and all of it is on the two cups
  select coalesce(sum(v.votes), 0) into v_n from public.liga_vote_counts v where v.match_id = p_match_id and v.stage = 'revote';
  if v_n <> p_voters then
    return null;
  end if;
  if exists (select 1 from public.liga_vote_counts v
              where v.match_id = p_match_id and v.stage = 'revote' and v.cup_entry_id <> all (p_pool)) then
    return null;
  end if;
  select coalesce(sum(v.votes), 0) into v_a from public.liga_vote_counts v
   where v.match_id = p_match_id and v.stage = 'revote' and v.cup_entry_id = p_pool[1];
  select coalesce(sum(v.votes), 0) into v_b from public.liga_vote_counts v
   where v.match_id = p_match_id and v.stage = 'revote' and v.cup_entry_id = p_pool[2];
  if v_a = v_b then
    return null;
  end if;
  return case when v_a > v_b then p_pool else array[p_pool[2], p_pool[1]] end;
end;
$$;

-- ============ one match: its stage, and its result once it is decided ============
-- Votes are a COUNT per cup (liga_vote_counts.votes); the match has `voters` votes in all (3, 2, 5 or 4).
-- Returns jsonb:
--   { stage: 'votes' | 'judge' | 'revote' | 'ready' | 'rest' | 'incomplete', needs_judge: bool, pool?: [entry ids],
--     and when ready: kind, judge_used, placements: [entry ids best first], points: {id: n}, votes_rec: {id: n} }
-- 'votes': first-stage votes still missing; 'judge': a level top needs the tiebreaker judge's pick; 'revote': the two cups
-- in `pool` still need all voters' revote; 'ready': the result is decided (Confirm may be pressed). The Confirm button, and
-- the confirm door, accept only 'ready'. SECURITY INVOKER (default): the caller's row-level security applies.

create or replace function app.liga_resolve(p_match_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  m          public.liga_matches;
  v_ids      uuid[];
  v_k        int;
  v_total    int;
  v_voted    int;
  c          int[] := '{}';
  v_idx      int[];
  v_top      int;
  v_mid      int;
  v_bot      int;
  v_pool     uuid[];
  v_ord      uuid[];
  v_judge    uuid;
  v_place    uuid[];
  v_kind     text;
  v_judged   boolean := false;
  v_needs    boolean := false;
  v_votes    jsonb;
  v_points   jsonb;
  v_walk     record;
  v_abs      uuid;
  v_eff      text;
  v_win      uuid;
  v_lose     uuid;
  v_want     int;
  i          int;
begin
  select * into m from public.liga_matches x where x.id = p_match_id;
  if not found then
    return null;
  end if;
  if m.type = 'rest' then
    return jsonb_build_object('stage', 'rest', 'needs_judge', false);
  end if;
  v_ids := array(select s.entry_id from public.liga_seats s where s.match_id = p_match_id order by s.position);
  v_k := cardinality(v_ids);
  v_want := case m.type when 'triad' then 3 else 2 end;
  if v_k <> v_want then
    return jsonb_build_object('stage', 'incomplete', 'needs_judge', false);
  end if;
  -- a brewer who did not come to this match: the other two play it as a duo; the absent one is returned apart
  v_abs := m.absent_entry_id;
  v_eff := m.type;
  if v_abs is not null then
    v_ids := array_remove(v_ids, v_abs);
    v_k := cardinality(v_ids);
    v_eff := 'duo';
  end if;

  if m.type = 'walkover' then
    select * into v_walk from app.liga_walkover_rule();
    return jsonb_build_object(
      'stage', 'ready', 'needs_judge', false, 'kind', 'walkover', 'judge_used', false,
      'placements', to_jsonb(v_ids),
      'points', jsonb_build_object(v_ids[1]::text, v_walk.points, v_ids[2]::text, 0),
      'votes_rec', jsonb_build_object(v_ids[1]::text, v_walk.votes, v_ids[2]::text, 0));
  end if;

  -- the voters: the brewers of the match, and in a Final the two external judges as well
  v_total := v_k + case when m.is_final then 2 else 0 end;
  select coalesce(sum(v.votes), 0) into v_voted from public.liga_vote_counts v where v.match_id = p_match_id and v.stage = 'first';
  if v_voted < v_total then
    return jsonb_build_object('stage', 'votes', 'needs_judge', false);
  end if;
  for i in 1 .. v_k loop
    c[i] := coalesce((select v.votes::int from public.liga_vote_counts v
                       where v.match_id = p_match_id and v.stage = 'first' and v.cup_entry_id = v_ids[i]), 0);
  end loop;
  v_judge := m.judge_vote_entry_id;

  if v_eff = 'duo' then
    if c[1] <> c[2] then
      v_place := case when c[1] > c[2] then array[v_ids[1], v_ids[2]] else array[v_ids[2], v_ids[1]] end;
      v_kind := 'clean';
      v_votes := jsonb_build_object(
        v_place[1]::text, c[array_position(v_ids, v_place[1])], v_place[2]::text, c[array_position(v_ids, v_place[2])]);
    else
      v_needs := true;
      if v_judge is null or v_judge <> all (v_ids) then
        return jsonb_build_object('stage', 'judge', 'needs_judge', true);
      end if;
      v_win := v_judge;
      v_lose := case when v_ids[1] = v_win then v_ids[2] else v_ids[1] end;
      v_place := array[v_win, v_lose];
      v_kind := 'judge';
      v_judged := true;
      v_votes := jsonb_build_object(
        v_win::text, c[array_position(v_ids, v_win)] + 1, v_lose::text, c[array_position(v_ids, v_lose)]);
    end if;
  else
    -- seat indexes, most votes first; level seats keep seat order (as the browser's stable sort does)
    v_idx := array(select g from generate_series(1, v_k) g order by c[g] desc, g);
    v_top := v_idx[1];
    v_mid := v_idx[2];
    v_bot := v_idx[3];
    if c[v_top] = v_total then
      -- sweep: the other two cups are ordered by a revote
      v_pool := array[v_ids[v_mid], v_ids[v_bot]];
      v_ord := app.liga_order_revote(p_match_id, v_pool, v_total);
      if v_ord is null then
        return jsonb_build_object('stage', 'revote', 'needs_judge', false, 'pool', to_jsonb(v_pool));
      end if;
      v_place := array[v_ids[v_top]] || v_ord;
      v_kind := 'sweep';
      v_votes := jsonb_build_object(v_place[1]::text, c[v_top], v_place[2]::text, 0, v_place[3]::text, 0);
    elsif c[v_top] = c[v_mid] and c[v_mid] = c[v_bot] then
      -- deadlock: the tiebreaker judge picks the winner (+1 vote), then the other two are ordered by a revote
      v_needs := true;
      if v_judge is null or v_judge <> all (v_ids) then
        return jsonb_build_object('stage', 'judge', 'needs_judge', true);
      end if;
      v_pool := array(select x from unnest(v_ids) x where x <> v_judge);
      v_ord := app.liga_order_revote(p_match_id, v_pool, v_total);
      if v_ord is null then
        return jsonb_build_object('stage', 'revote', 'needs_judge', true, 'pool', to_jsonb(v_pool));
      end if;
      v_place := array[v_judge] || v_ord;
      v_kind := 'judge';
      v_judged := true;
      v_votes := jsonb_build_object(
        v_place[1]::text, c[array_position(v_ids, v_place[1])] + 1,
        v_place[2]::text, c[array_position(v_ids, v_place[2])],
        v_place[3]::text, c[array_position(v_ids, v_place[3])]);
    elsif c[v_top] = c[v_mid] then
      v_pool := array[v_ids[v_top], v_ids[v_mid]];
      v_ord := app.liga_order_revote(p_match_id, v_pool, v_total);
      if v_ord is null then
        return jsonb_build_object('stage', 'revote', 'needs_judge', false, 'pool', to_jsonb(v_pool));
      end if;
      v_place := v_ord || v_ids[v_bot];
      v_kind := 'level_top';
    elsif c[v_mid] = c[v_bot] then
      v_pool := array[v_ids[v_mid], v_ids[v_bot]];
      v_ord := app.liga_order_revote(p_match_id, v_pool, v_total);
      if v_ord is null then
        return jsonb_build_object('stage', 'revote', 'needs_judge', false, 'pool', to_jsonb(v_pool));
      end if;
      v_place := array[v_ids[v_top]] || v_ord;
      v_kind := 'level_bottom';
    else
      v_place := array[v_ids[v_top], v_ids[v_mid], v_ids[v_bot]];
      v_kind := 'clean';
    end if;
    if v_votes is null then
      -- clean, level_top, level_bottom: every brewer keeps the votes counted
      v_votes := (select jsonb_object_agg(x::text, c[array_position(v_ids, x)]) from unnest(v_ids) x);
    end if;
  end if;

  v_points := (select jsonb_object_agg(p::text, app.liga_points(v_eff, o::int)) from unnest(v_place) with ordinality t(p, o));
  return jsonb_build_object(
           'stage', 'ready', 'needs_judge', v_needs, 'kind', v_kind, 'judge_used', v_judged,
           'placements', to_jsonb(v_place), 'points', v_points, 'votes_rec', v_votes)
         || case when v_pool is null then '{}'::jsonb else jsonb_build_object('pool', to_jsonb(v_pool)) end
         || case when v_abs is null then '{}'::jsonb else jsonb_build_object('absent', v_abs) end;
end;
$$;

-- ============ the views ============

-- One row per brewer per match that has a result (decided by votes, or a walkover). Confirmed or not: the screens preview
-- an unconfirmed result; the table and the Final use confirmed_at is not null.
-- The two external Final judges, as rows (slot 1 and 2). Their votes are only counted in the Final's total.
create view liga_final_judges
  with (security_invoker = true) as
select s.event_id, j.slot::int as slot, j.name
from public.liga_settings s
cross join lateral unnest(s.final_judges) with ordinality as j(name, slot);

create view liga_match_results
  with (security_invoker = true) as
select
  m.id as match_id,
  m.event_id,
  m.round,
  m.position as match_position,
  m.type,
  m.is_final,
  m.confirmed_at,
  r.res ->> 'kind' as kind,
  coalesce((r.res ->> 'judge_used')::boolean, false) as judge_used,
  p.entry_id::uuid as entry_id,
  p.place::int as place,
  (r.res -> 'points' ->> p.entry_id)::int as points,
  (r.res -> 'votes_rec' ->> p.entry_id)::int as votes_rec,
  false as absent
from public.liga_matches m
cross join lateral (select app.liga_resolve(m.id) as res) r
cross join lateral jsonb_array_elements_text(r.res -> 'placements') with ordinality as p(entry_id, place)
union all
-- the brewer who did not come to a group of three: no place, 0 points and 0 votes, counted as missed
select
  m.id, m.event_id, m.round, m.position, m.type, m.is_final, m.confirmed_at,
  r.res ->> 'kind', coalesce((r.res ->> 'judge_used')::boolean, false),
  m.absent_entry_id, null::int, 0, 0, true
from public.liga_matches m
cross join lateral (select app.liga_resolve(m.id) as res) r
where m.absent_entry_id is not null and r.res ->> 'stage' = 'ready';

-- The league table. Counts CONFIRMED regular matches only. A walkover the brewer did not come to is not a match played
-- (played, points and votes stay 0) but is counted in walkovers_missed so the table can mark it; a walkover won is a win
-- of 3 points and is counted in walkovers_won. withdrawn: the brewer left (or their roster entry is withdrawn). Level
-- brewers share a position (rank: 1, 2, 2, 4).
create view liga_standings
  with (security_invoker = true) as
select
  s.*,
  rank() over (partition by s.event_id order by s.points desc, s.wins desc, s.votes desc)::int as position
from (
  select
    b.event_id,
    b.entry_id,
    b.joined_from_round,
    b.withdrawn_after_round,
    (b.withdrawn_after_round is not null or e.withdrawn) as withdrawn,
    coalesce(a.played, 0) as played,
    coalesce(a.wins, 0) as wins,
    coalesce(a.seconds, 0) as seconds,
    coalesce(a.thirds, 0) as thirds,
    coalesce(a.votes, 0) as votes,
    coalesce(a.points, 0) as points,
    coalesce(a.walkovers_won, 0) as walkovers_won,
    coalesce(a.walkovers_missed, 0) as walkovers_missed,
    coalesce(a.absences, 0) as absences
  from public.liga_brewers b
  join public.event_entries e on e.id = b.entry_id
  left join (
    select
      r.event_id,
      r.entry_id,
      count(*) filter (where not r.absent and not (r.kind = 'walkover' and r.place = 2))::int as played,
      count(*) filter (where r.place = 1)::int as wins,
      count(*) filter (where r.place = 2 and r.kind <> 'walkover')::int as seconds,
      count(*) filter (where r.place = 3)::int as thirds,
      coalesce(sum(r.votes_rec) filter (where not r.absent and not (r.kind = 'walkover' and r.place = 2)), 0)::int as votes,
      coalesce(sum(r.points) filter (where not r.absent and not (r.kind = 'walkover' and r.place = 2)), 0)::int as points,
      count(*) filter (where r.kind = 'walkover' and r.place = 1)::int as walkovers_won,
      count(*) filter (where r.kind = 'walkover' and r.place = 2)::int as walkovers_missed,
      count(*) filter (where r.absent)::int as absences
    from public.liga_match_results r
    where r.confirmed_at is not null and not r.is_final
    group by r.event_id, r.entry_id
  ) a on a.event_id = b.event_id and a.entry_id = b.entry_id
) s;

-- ============ who plays the Final (port of finalists.js pickFinalists) ============
-- { locked: [ids], contested: [ids], places, settled, short }. Brewers clearly inside the cut are locked in; a group level
-- on points, 1st places and votes that straddles the cut is contested and the organiser picks `places` of them.

create or replace function app.liga_pick_finalists(p_event_id uuid, p_size int default 3)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  g       record;
  v_lock  uuid[] := '{}';
begin
  for g in
    select s.points, s.wins, s.votes, array_agg(s.entry_id order by s.entry_id) as ids
      from public.liga_standings s
     where s.event_id = p_event_id and not s.withdrawn
     group by s.points, s.wins, s.votes
     order by s.points desc, s.wins desc, s.votes desc
  loop
    exit when cardinality(v_lock) = p_size;
    if cardinality(v_lock) + cardinality(g.ids) <= p_size then
      v_lock := v_lock || g.ids;
      continue;
    end if;
    return jsonb_build_object('locked', to_jsonb(v_lock), 'contested', to_jsonb(g.ids),
                              'places', p_size - cardinality(v_lock), 'settled', false, 'short', false);
  end loop;
  return jsonb_build_object('locked', to_jsonb(v_lock), 'contested', '[]'::jsonb, 'places', 0,
                            'settled', true, 'short', cardinality(v_lock) < p_size);
end;
$$;

-- ============ which rounds are played ============

-- The rounds fully confirmed from round 1 on, without a gap (a round of only rests is not a round that was played).
create or replace function app.liga_rounds_played(p_event_id uuid)
returns int
language plpgsql
stable
set search_path = ''
as $$
declare
  n int := 0;
begin
  loop
    exit when not exists (select 1 from public.liga_matches m
                           where m.event_id = p_event_id and m.round = n + 1 and m.type <> 'rest')
           or exists (select 1 from public.liga_matches m
                       where m.event_id = p_event_id and m.round = n + 1 and m.type <> 'rest' and m.confirmed_at is null);
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- A regular match is confirmed in a round that is not yet fully played: a round is under way, so a brewer cannot join and
-- a withdrawal is recorded after the last completed round.
create or replace function app.liga_mid_round(p_event_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.liga_matches m
     where m.event_id = p_event_id and not m.is_final and m.type <> 'rest' and m.confirmed_at is not null
       and m.round > app.liga_rounds_played(p_event_id));
$$;

-- ============ the pairs that have met (confirmed triads and duos): they may never be drawn together again ============

create or replace function app.liga_pair_key(p_a uuid, p_b uuid)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_a < p_b then p_a::text || '|' || p_b::text else p_b::text || '|' || p_a::text end;
$$;

create or replace function app.liga_pairs_played(p_event_id uuid)
returns text[]
language sql
stable
set search_path = ''
as $$
  select coalesce(array_agg(distinct app.liga_pair_key(a.entry_id, b.entry_id)), '{}'::text[])
    from public.liga_matches m
    join public.liga_seats a on a.match_id = m.id
    join public.liga_seats b on b.match_id = m.id and b.entry_id > a.entry_id
   where m.event_id = p_event_id and not m.is_final and m.type in ('triad', 'duo') and m.confirmed_at is not null;
$$;

-- ============ the server's check of a draw (port of validateSchedule + the group sizes the field needs) ============
-- p_rounds: [[{ "type": "triad" | "duo" | "rest", "brewerIds": [entry ids] }, ...], ...] (the browser's shape).
-- p_field: the brewers the draw is for. p_played: pair keys already played, never to be drawn again. p_newcomer: the late
-- arrival, the only brewer who may rest (null: no rests); rests apply to a late arrival only. A walkover is never part of a
-- draw handed in (it is made only by a withdrawal). Every refusal carries a stable hint.
create or replace function app.liga_check_draw(
  p_rounds jsonb, p_field uuid[], p_played text[], p_newcomer uuid, p_allow_rest boolean
)
returns void
language plpgsql
stable
set search_path = ''
as $$
declare
  v_met    text[] := coalesce(p_played, '{}'::text[]);
  v_seen   uuid[];
  v_sizes  int[];
  v_group  jsonb;
  v_ids    uuid[];
  v_type   text;
  v_key    text;
  r        int;
  g        int;
  i        int;
  j        int;
begin
  if p_rounds is null or jsonb_typeof(p_rounds) <> 'array' or jsonb_array_length(p_rounds) = 0 then
    raise exception 'the draw has no rounds' using hint = 'liga_draw_shape';
  end if;
  for r in 0 .. jsonb_array_length(p_rounds) - 1 loop
    if jsonb_typeof(p_rounds -> r) <> 'array' or jsonb_array_length(p_rounds -> r) = 0 then
      raise exception 'a round has no groups' using hint = 'liga_draw_shape';
    end if;
    v_seen := '{}';
    v_sizes := '{}';
    for g in 0 .. jsonb_array_length(p_rounds -> r) - 1 loop
      v_group := p_rounds -> r -> g;
      if jsonb_typeof(v_group) <> 'object' or jsonb_typeof(v_group -> 'brewerIds') is distinct from 'array' then
        raise exception 'a group needs a type and brewer ids' using hint = 'liga_draw_shape';
      end if;
      v_type := v_group ->> 'type';
      begin
        v_ids := array(select x::uuid from jsonb_array_elements_text(v_group -> 'brewerIds') x);
      exception when invalid_text_representation then
        raise exception 'a brewer id is not an id' using hint = 'liga_draw_shape';
      end;
      if not ((v_type = 'triad' and cardinality(v_ids) = 3)
           or (v_type = 'duo' and cardinality(v_ids) = 2)
           or (v_type = 'rest' and cardinality(v_ids) = 1 and p_allow_rest)) then
        raise exception 'a % cannot have % brewers', coalesce(v_type, 'group'), cardinality(v_ids) using hint = 'liga_draw_shape';
      end if;
      if v_type = 'rest' and v_ids[1] is distinct from p_newcomer then
        raise exception 'only the late arrival may rest' using hint = 'liga_draw_shape';
      end if;
      for i in 1 .. cardinality(v_ids) loop
        if v_ids[i] is null or v_ids[i] <> all (p_field) then
          raise exception 'a brewer is not in the field' using hint = 'liga_draw_unknown_brewer';
        end if;
        if v_ids[i] = any (v_seen) then
          raise exception 'a brewer appears twice in a round' using hint = 'liga_draw_repeat_brewer';
        end if;
        v_seen := v_seen || v_ids[i];
      end loop;
      if v_type in ('triad', 'duo') then
        v_sizes := v_sizes || cardinality(v_ids);
        for i in 1 .. cardinality(v_ids) loop
          for j in i + 1 .. cardinality(v_ids) loop
            v_key := app.liga_pair_key(v_ids[i], v_ids[j]);
            if v_key = any (v_met) then
              raise exception 'two brewers would meet again' using hint = 'liga_draw_repeat_pair';
            end if;
            v_met := v_met || v_key;
          end loop;
        end loop;
      end if;
    end loop;
    if exists (select 1 from unnest(p_field) f where f <> all (v_seen)) then
      raise exception 'a brewer has no match in a round' using hint = 'liga_draw_missing_brewer';
    end if;
    -- the groups of a round are the sizes its field needs (rests do not count): no all-duo rounds
    if array(select x from unnest(v_sizes) x order by x) is distinct from
       array(select x from unnest(app.liga_group_sizes((select coalesce(sum(s), 0)::int from unnest(v_sizes) s))) x order by x) then
      raise exception 'the groups do not fit the field' using hint = 'liga_draw_sizes';
    end if;
  end loop;
end;
$$;

-- ============ grants ============
-- The views run as the caller (security_invoker), so the functions they call must be runnable by the caller. Nothing else
-- here is callable by an API role: these helpers are in the `app` schema, which the API does not expose, and every one that
-- reads a table does so as the caller, so row-level security still applies.

revoke all on function app.liga_walkover_rule() from public, anon, authenticated, service_role;
revoke all on function app.liga_points(text, int) from public, anon, authenticated, service_role;
revoke all on function app.liga_group_sizes(int) from public, anon, authenticated, service_role;
revoke all on function app.liga_max_rounds(int) from public, anon, authenticated, service_role;
revoke all on function app.liga_order_revote(uuid, uuid[], int) from public, anon, authenticated, service_role;
revoke all on function app.liga_resolve(uuid) from public, anon, authenticated, service_role;
revoke all on function app.liga_pick_finalists(uuid, int) from public, anon, authenticated, service_role;
revoke all on function app.liga_rounds_played(uuid) from public, anon, authenticated, service_role;
revoke all on function app.liga_mid_round(uuid) from public, anon, authenticated, service_role;
revoke all on function app.liga_pair_key(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function app.liga_pairs_played(uuid) from public, anon, authenticated, service_role;
revoke all on function app.liga_check_draw(jsonb, uuid[], text[], uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function app.liga_walkover_rule() to authenticated;
grant execute on function app.liga_points(text, int) to authenticated;
grant execute on function app.liga_order_revote(uuid, uuid[], int) to authenticated;
grant execute on function app.liga_resolve(uuid) to authenticated;

revoke all on liga_match_results, liga_standings, liga_final_judges from anon, authenticated;
grant select on liga_match_results to authenticated;
grant select on liga_standings to authenticated;
grant select on liga_final_judges to authenticated;
