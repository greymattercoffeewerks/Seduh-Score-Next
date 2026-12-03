-- Seduh Score Next · BTC draw record keeps the "Avoid same-country opponents" choice
-- (follows the draw option of PR 615; the pure draw is src/formats/btc/draw.js)
--
-- btc_round_draws already records HOW a round was drawn (mode, seed, avoid_rematches). The same-country box changes the
-- pairs a seed produces, so a seed alone no longer reproduces a draw unless the box is recorded too. Two changes:
--
--   1. btc_round_draws.avoid_same_country  boolean not null default false. Existing rows are false: they were drawn
--                                          before the option existed. The authenticated INSERT grant gains the column;
--                                          nothing else about the table's policies, triggers or grants changes.
--   2. create_btc_round gains a trailing p_avoid_same_country boolean default false. A signature change, so the old
--                                          function is dropped and recreated with the same body plus the new argument
--                                          (same checks, same security invoker, same grants). A caller that omits it
--                                          still works and records false.
--
-- rollback:
--   (in this order, in one transaction)
--   drop function if exists public.create_btc_round(uuid, uuid, smallint, text, text, jsonb, boolean, boolean);
--   -- recreate the 7-argument create_btc_round: run its CREATE FUNCTION and the revoke/grant statements from
--   -- 20261109100000_btc_round_draws.sql verbatim
--   revoke insert on public.btc_round_draws from authenticated;
--   grant insert (event_id, prelim_round, mode, seed, match_count, avoid_rematches, conflict_ticks)
--     on public.btc_round_draws to authenticated;
--   alter table public.btc_round_draws drop column if exists avoid_same_country;

alter table public.btc_round_draws add column avoid_same_country boolean not null default false;

revoke insert on public.btc_round_draws from authenticated;
grant insert (event_id, prelim_round, mode, seed, match_count, avoid_rematches, avoid_same_country, conflict_ticks)
  on public.btc_round_draws to authenticated;

drop function if exists public.create_btc_round(uuid, uuid, smallint, text, text, jsonb, boolean);

create function public.create_btc_round(
  p_org_id uuid,
  p_event_id uuid,
  p_prelim_round smallint,
  p_mode text,
  p_seed text,
  p_matches jsonb,
  p_avoid_rematches boolean default true,
  p_avoid_same_country boolean default false
)
returns setof public.btc_matches
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count       int;
  v_i           int;
  v_r           int;
  v_item        jsonb;
  v_t1          uuid;
  v_t2          uuid;
  v_judges      uuid[];
  v_all_teams   uuid[] := '{}';
  v_event_teams uuid[];
  v_base        timestamptz;
  v_ticks       jsonb;
  v_match       public.btc_matches;
  v_judge       uuid;
begin
  -- 1. Same not-found shape as generate_btc_bracket, plus an explicit membership test. Since 20261011130000
  -- org_id_for_event itself answers NULL for a non-member, so the test is belt and braces (kept so the not-found shape
  -- survives a loosened resolver): p_org_id must equal the event's organisation and the caller must belong to it.
  if p_org_id is distinct from app.org_id_for_event(p_event_id) or not app.is_org_member(p_org_id) then
    raise exception 'create_btc_round: event not found' using hint = 'btc_round_event_not_found';
  end if;

  -- cheap argument checks first (the caller is a member now, so these say nothing about other organisations)
  if p_prelim_round is null or p_prelim_round < 1 then
    raise exception 'create_btc_round: the round number must be 1 or more' using hint = 'btc_round_invalid';
  end if;
  if p_mode is null or p_mode not in ('random', 'by_results', 'manual') then
    raise exception 'create_btc_round: the mode must be random, by_results or manual' using hint = 'btc_round_invalid';
  end if;
  if (p_mode in ('random', 'by_results')) <> (p_seed is not null and p_seed <> '')
     or (p_seed is not null and p_seed = '') then
    raise exception 'create_btc_round: a random or by-results draw records its seed, a manual draw has none'
      using hint = 'btc_round_seed_mode';
  end if;
  if p_avoid_rematches is null then
    raise exception 'create_btc_round: say whether repeat opponents are avoided' using hint = 'btc_round_invalid';
  end if;
  if p_avoid_same_country is null then
    raise exception 'create_btc_round: say whether same-country opponents are avoided' using hint = 'btc_round_invalid';
  end if;
  if p_matches is null or jsonb_typeof(p_matches) <> 'array' or jsonb_array_length(p_matches) = 0 then
    raise exception 'create_btc_round: the round needs a list of matches' using hint = 'btc_round_matches_invalid';
  end if;
  v_count := jsonb_array_length(p_matches);

  -- Serialises with generate_btc_bracket and record_btc_seeding_tiebreak (same key) and with a second draw for the
  -- same event: two taps on "Create" cannot both pass the checks below.
  perform pg_advisory_xact_lock(hashtext(p_event_id::text));

  if exists (select 1 from public.btc_bracket_slots where event_id = p_event_id) then
    raise exception 'create_btc_round: the bracket already exists, so the preliminary rounds are closed'
      using hint = 'btc_round_bracket_exists';
  end if;

  -- 2. an unnumbered preliminary match (older and demo events) is round 1
  if exists (
       select 1 from public.btc_matches
        where event_id = p_event_id and round = 'preliminary' and coalesce(prelim_round, 1) = p_prelim_round
     )
     or exists (
       select 1 from public.btc_round_draws where event_id = p_event_id and prelim_round = p_prelim_round
     ) then
    raise exception 'create_btc_round: round % has already been drawn', p_prelim_round
      using hint = 'btc_round_exists';
  end if;

  -- 3 (spec step 4, run before the match checks because it is cheap): every earlier round must exist and be confirmed
  for v_r in 1 .. p_prelim_round - 1 loop
    if not exists (
         select 1 from public.btc_matches
          where event_id = p_event_id and round = 'preliminary' and coalesce(prelim_round, 1) = v_r
       ) then
      raise exception 'create_btc_round: round % has not been drawn yet', v_r using hint = 'btc_prior_round_open';
    end if;
    if exists (
         select 1 from public.btc_matches
          where event_id = p_event_id and round = 'preliminary' and coalesce(prelim_round, 1) = v_r
            and status <> 'confirmed'
       ) then
      raise exception 'create_btc_round: round % is not fully confirmed yet', v_r using hint = 'btc_prior_round_open';
    end if;
  end loop;

  -- 4 (spec step 3): validate the matches
  for v_i in 0 .. v_count - 1 loop
    v_item := p_matches -> v_i;
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'create_btc_round: match % is not an object', v_i + 1 using hint = 'btc_round_matches_invalid';
    end if;
    begin
      v_t1 := (v_item ->> 'team1_id')::uuid;
      v_t2 := (v_item ->> 'team2_id')::uuid;
      v_judges := array(select j::uuid from jsonb_array_elements_text(v_item -> 'judge_ids') as j);
    exception when invalid_text_representation or invalid_parameter_value or datatype_mismatch then
      raise exception 'create_btc_round: match % has an id that is not valid', v_i + 1
        using hint = 'btc_round_matches_invalid';
    end;
    if v_t1 is null or v_t2 is null then
      raise exception 'create_btc_round: match % needs two teams', v_i + 1 using hint = 'btc_round_matches_invalid';
    end if;
    if v_t1 = v_t2 then
      raise exception 'create_btc_round: match % has a team playing itself', v_i + 1
        using hint = 'btc_round_matches_invalid';
    end if;
    if coalesce(array_length(v_judges, 1), 0) <> 3
       or (select count(distinct j) from unnest(v_judges) as j) <> 3 then
      raise exception 'create_btc_round: match % needs exactly 3 distinct judges', v_i + 1
        using hint = 'btc_round_matches_invalid';
    end if;
    v_all_teams := v_all_teams || v_t1 || v_t2;
  end loop;

  -- every team of the event exactly once
  select coalesce(array_agg(t.id), '{}') into v_event_teams from public.btc_teams t where t.event_id = p_event_id;
  if exists (select 1 from unnest(v_all_teams) as x where x <> all (v_event_teams)) then
    raise exception 'create_btc_round: a team in the draw does not belong to this event'
      using hint = 'btc_round_matches_invalid';
  end if;
  if (select count(distinct x) from unnest(v_all_teams) as x) <> cardinality(v_all_teams)
     or cardinality(v_all_teams) <> cardinality(v_event_teams) then
    raise exception 'create_btc_round: every team of the event must play exactly once in the round (% teams, % places)',
      cardinality(v_event_teams), cardinality(v_all_teams)
      using hint = 'btc_round_incomplete';
  end if;

  if exists (
       select 1
         from jsonb_array_elements(p_matches) as m(e),
              lateral jsonb_array_elements_text(m.e -> 'judge_ids') as j(id)
        where not exists (select 1 from public.btc_judges bj where bj.id = j.id::uuid and bj.event_id = p_event_id)
     ) then
    raise exception 'create_btc_round: all judges must belong to this event' using hint = 'btc_round_matches_invalid';
  end if;

  -- the judge-country conflicts that are present (never refused: a committee may need an exception)
  select coalesce(jsonb_agg(
           jsonb_build_object('match', m.n, 'judge_id', bj.id, 'team_id', bt.id, 'country_code', bj.country_code)
           order by m.n, bj.id, bt.id), '[]'::jsonb)
    into v_ticks
    from (select x.ord::int as n, (x.e ->> 'team1_id')::uuid as t1, (x.e ->> 'team2_id')::uuid as t2, x.e -> 'judge_ids' as ids
            from jsonb_array_elements(p_matches) with ordinality as x(e, ord)) m
    cross join lateral jsonb_array_elements_text(m.ids) as j(id)
    join public.btc_judges bj on bj.id = j.id::uuid
    join public.btc_teams bt on bt.id in (m.t1, m.t2)
   where bj.country_code is not null and bj.country_code = bt.country_code;

  -- 5. write: the matches in draw order, their judges, then the record
  v_base := clock_timestamp();
  for v_i in 0 .. v_count - 1 loop
    v_item := p_matches -> v_i;
    insert into public.btc_matches (event_id, round, prelim_round, team1_id, team2_id, created_at)
    values (p_event_id, 'preliminary', p_prelim_round,
            (v_item ->> 'team1_id')::uuid, (v_item ->> 'team2_id')::uuid,
            v_base + (v_i * interval '1 millisecond'))
    returning * into v_match;
    for v_judge in select j::uuid from jsonb_array_elements_text(v_item -> 'judge_ids') as j loop
      insert into public.btc_match_judges (match_id, judge_id) values (v_match.id, v_judge);
    end loop;
    return next v_match;
  end loop;

  insert into public.btc_round_draws (event_id, prelim_round, mode, seed, match_count, avoid_rematches, avoid_same_country, conflict_ticks)
  values (p_event_id, p_prelim_round, p_mode, p_seed, v_count, p_avoid_rematches, p_avoid_same_country, v_ticks);

  return;
end;
$$;

revoke execute on function public.create_btc_round(uuid, uuid, smallint, text, text, jsonb, boolean, boolean) from public, anon;
grant execute on function public.create_btc_round(uuid, uuid, smallint, text, text, jsonb, boolean, boolean) to authenticated;
grant execute on function public.create_btc_round(uuid, uuid, smallint, text, text, jsonb, boolean, boolean) to service_role;
