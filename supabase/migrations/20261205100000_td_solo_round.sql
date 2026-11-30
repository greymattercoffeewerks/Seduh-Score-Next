-- Seduh Score Next - Throwdown: the solo round module (bye style), owner decisions 2026-11-30
--
-- With an odd number of brewers one of them has no opponent. Until now that seat was always a BYE: the brewer went through
-- without brewing, and because app.td_advance gives the bye to the LAST winner in match order, the same brewer could rest
-- round after round (the first live Throwdown, 27 Nov). The organiser can now choose what happens to that seat:
--   * true bye (no module: today's behaviour, nothing stored);
--   * solo round: the brewer brews alone and always goes through; the organiser records it;
--   * solo round with elimination: the organiser can mark the brewer as failing it, with a reason from the event's own
--     list ("Over time", "Rule breach", "Wrong artwork", "Wrong recipe", whatever the event sets). A failed brewer is out.
-- Nothing in the bracket knows what a reason means. The engine only sees "went through" or "failed".
--
-- What changes:
--   * td_matches gains solo (the match has one brewer and no opponent), solo_outcome ('advanced' | 'failed') and
--     solo_reason (free text from the event's list, only with 'failed'). result_kind gains 'solo' (a decided solo match).
--     An undecided solo match has result_kind null, exactly like any undecided match, so td_advance still waits for it.
--   * td_match_results gains the 'solo' arm: the brewer's slot wins when the outcome is 'advanced'; a failed solo match has
--     no winner. td_advance leaves a failed brewer out of the next round and out of the 3rd place match, and a failed
--     brewer is a redemption entrant only when the module says revive_failed.
--   * a solo match takes no vote, no score sheet and no walkover (triggers; td_confirm_match and td_record_walkover already
--     refuse a match with fewer than two competitors).
--   * td_confirm_solo(p_operation_id, p_org_id, p_match_id, p_outcome, p_reason) decides one: an organiser action, same
--     guard / advisory lock / idempotency / advance as td_confirm_match.
--   * td_add_pair_match makes a solo match instead of a bye when the event's modules hold solo_round.
--   * td_reopen_match can undo a solo result (it clears solo_outcome and solo_reason) and records it.
--   * module solo_round: stored exactly { elimination bool, reasons text[], revive_failed bool }. Without elimination the
--     reasons are [] and revive_failed false. With it: 1 to 8 reasons of 1 to 40 characters, tidied (trimmed, inner spaces
--     collapsed, no case-insensitive repeats). Off stores nothing. No entitlement key (an organiser choice, like 3rd place).
--
-- Not changed: a bye is still the default and still has its meaning; votes, scores, walkovers, redemption groups.
--
-- rollback (run in this order; the four replaced functions then go back to the definitions in the migrations named):
--   drop trigger if exists trg_td_votes_not_solo on td_votes;
--   drop trigger if exists trg_td_score_sheets_not_solo on td_score_sheets;
--   drop function if exists app.td_refuse_solo_input();
--   drop function if exists public.td_confirm_solo(uuid, uuid, uuid, text, text);
--   alter table td_settings drop constraint if exists td_settings_solo_valid;
--   drop function if exists app.td_modules_solo_ok(jsonb);
--   drop function if exists app.td_solo_config_valid(jsonb);
--   -- the view first (it reads solo_outcome): the 20261127110000_td_score_sheets.sql definition, without the solo arm
--   create or replace view td_match_results with (security_invoker = true) as
--   select m.id as match_id, m.event_id, m.result_kind, m.confirmed_at,
--     case m.result_kind
--       when 'bye' then (select s.id from td_slots s where s.match_id = m.id and s.entry_id is not null order by s.position limit 1)
--       when 'walkover' then (select s.id from td_slots s where s.match_id = m.id and s.position = m.walkover_winner_position)
--       when 'scores' then (select s.id from td_slots s where s.match_id = m.id and s.position = app.td_scored_winner(m.id))
--       when 'votes' then (select case when count(*) filter (where t.n = t.mx) = 1
--                                 then (array_agg(t.slot_id) filter (where t.n = t.mx))[1] end
--         from (select s.id as slot_id, count(v.id) as n, max(count(v.id)) over () as mx
--                 from td_slots s left join td_votes v on v.slot_id = s.id
--                where s.match_id = m.id and s.entry_id is not null group by s.id) t)
--     end as winner_slot_id
--   from td_matches m;
--   -- solo rows go (their undo records too: a reopen row keeps previous_result_kind 'solo' after its match is deleted)
--   delete from td_match_reopens where previous_result_kind = 'solo';
--   delete from td_matches where solo;
--   alter table td_match_reopens drop constraint td_match_reopens_kind_valid;
--   alter table td_match_reopens add constraint td_match_reopens_kind_valid
--     check (previous_result_kind in ('votes', 'walkover', 'scores'));
--   alter table td_matches drop constraint td_matches_solo_valid;
--   alter table td_matches drop constraint td_matches_result_kind_valid;
--   alter table td_matches add constraint td_matches_result_kind_valid
--     check (result_kind in ('votes', 'walkover', 'bye', 'scores'));
--   alter table td_matches drop column solo_reason, drop column solo_outcome, drop column solo;
--   -- then replay: td_add_pair_match (20261103120000_throwdown_rpcs.sql), td_advance, td_save_settings, td_reopen_match,
--   -- td_module_registry (20261201110000_td_redemption.sql and 20261129100000 for td_reopen_match)

-- ============ the stored facts ============
alter table td_matches
  add column solo         boolean not null default false,
  add column solo_outcome text,
  add column solo_reason  text;

alter table td_matches drop constraint td_matches_result_kind_valid;
alter table td_matches
  add constraint td_matches_result_kind_valid check (result_kind in ('votes', 'walkover', 'bye', 'scores', 'solo'));

alter table td_matches
  add constraint td_matches_solo_valid check (
    -- a decided solo match has an outcome, and only a solo match can be one; a solo match is never a bye, vote or walkover
    (coalesce(result_kind = 'solo', false) = (solo_outcome is not null))
    and (solo_outcome is null or solo_outcome in ('advanced', 'failed'))
    and (result_kind is distinct from 'solo' or solo)
    and (not solo or result_kind is null or result_kind = 'solo')
    -- a reason goes with a failure and nothing else
    and (coalesce(solo_outcome = 'failed', false) = (solo_reason is not null))
    and (solo_reason is null or char_length(solo_reason) between 1 and 40)
  );

alter table td_match_reopens drop constraint td_match_reopens_kind_valid;
alter table td_match_reopens
  add constraint td_match_reopens_kind_valid check (previous_result_kind in ('votes', 'walkover', 'scores', 'solo'));

-- ============ a solo match takes no vote and no score sheet ============
create or replace function app.td_refuse_solo_input()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.refuse_non_member(app.org_id_for_event_internal(new.event_id), tg_table_name::text);
  if exists (select 1 from public.td_matches m where m.id = new.match_id and m.solo) then
    raise exception 'a solo round takes no votes or score sheets' using errcode = '23001', hint = 'td_match_solo';
  end if;
  return new;
end;
$$;
revoke all on function app.td_refuse_solo_input() from public, anon, authenticated, service_role;
create trigger trg_td_votes_not_solo
  before insert on td_votes
  for each row execute function app.td_refuse_solo_input();
create trigger trg_td_score_sheets_not_solo
  before insert on td_score_sheets
  for each row execute function app.td_refuse_solo_input();

-- ============ derived: the winner of a decided match gains the solo arm ============
create or replace view td_match_results
  with (security_invoker = true) as
select
  m.id as match_id,
  m.event_id,
  m.result_kind,
  m.confirmed_at,
  case m.result_kind
    when 'bye' then (
      select s.id from td_slots s where s.match_id = m.id and s.entry_id is not null order by s.position limit 1)
    -- a solo match: the brewer's slot wins when they went through, and nobody wins when they failed
    when 'solo' then (
      select s.id from td_slots s
       where s.match_id = m.id and s.entry_id is not null and m.solo_outcome = 'advanced'
       order by s.position limit 1)
    when 'walkover' then (
      select s.id from td_slots s where s.match_id = m.id and s.position = m.walkover_winner_position)
    when 'scores' then (
      select s.id from td_slots s where s.match_id = m.id and s.position = app.td_scored_winner(m.id))
    when 'votes' then (
      select case when count(*) filter (where t.n = t.mx) = 1
                  then (array_agg(t.slot_id) filter (where t.n = t.mx))[1] end
        from (
          select s.id as slot_id,
                 count(v.id) as n,
                 max(count(v.id)) over () as mx
            from td_slots s left join td_votes v on v.slot_id = s.id
           where s.match_id = m.id and s.entry_id is not null
           group by s.id
        ) t)
  end as winner_slot_id
from td_matches m;

-- ============ the module's stored shape ============
create or replace function app.td_solo_config_valid(p_cfg jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_n int;
begin
  if jsonb_typeof(p_cfg) is distinct from 'object'
     or (select count(*) from jsonb_object_keys(p_cfg)) <> 3
     or not (p_cfg ? 'elimination' and p_cfg ? 'reasons' and p_cfg ? 'revive_failed') then
    return false;
  end if;
  if jsonb_typeof(p_cfg -> 'elimination') is distinct from 'boolean'
     or jsonb_typeof(p_cfg -> 'revive_failed') is distinct from 'boolean'
     or jsonb_typeof(p_cfg -> 'reasons') is distinct from 'array' then
    return false;
  end if;
  v_n := jsonb_array_length(p_cfg -> 'reasons');
  if (p_cfg -> 'elimination') = 'false'::jsonb then
    -- without elimination nothing can fail: no reasons, nothing to revive
    return v_n = 0 and (p_cfg -> 'revive_failed') = 'false'::jsonb;
  end if;
  if v_n not between 1 and 8 then
    return false;
  end if;
  -- each a tidy string of 1 to 40 characters, no repeats ignoring case
  return not exists (
           select 1 from jsonb_array_elements(p_cfg -> 'reasons') r
            where jsonb_typeof(r) is distinct from 'string'
               or char_length(r #>> '{}') not between 1 and 40
               or (r #>> '{}') <> regexp_replace(regexp_replace(r #>> '{}', '\s+', ' ', 'g'), '^ | $', '', 'g'))
         and (select count(distinct lower(r #>> '{}')) from jsonb_array_elements(p_cfg -> 'reasons') r) = v_n;
end;
$$;
revoke all on function app.td_solo_config_valid(jsonb) from public, anon, authenticated, service_role;

create or replace function app.td_modules_solo_ok(p_modules jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select not (p_modules ? 'solo_round') or app.td_solo_config_valid(p_modules -> 'solo_round')
$$;
revoke all on function app.td_modules_solo_ok(jsonb) from public, anon, authenticated, service_role;

alter table td_settings
  add constraint td_settings_solo_valid check (app.td_modules_solo_ok(modules));

-- ============ the registry: a third module, with no entitlement key ============
create or replace function app.td_module_registry()
returns table (module text, requires text[], entitlement_key text)
language sql
immutable
set search_path = ''
as $$
  select 'scoresheet'::text, '{}'::text[], 'throwdown_scoresheet'::text
  union all
  select 'redemption'::text, '{}'::text[], 'throwdown_redemption'::text
  union all
  select 'solo_round'::text, '{}'::text[], null::text;
$$;
revoke all on function app.td_module_registry() from public, anon, authenticated, service_role;

create or replace function public.td_save_settings(
  p_org_id uuid, p_event_id uuid, p_judge_count int, p_third_place boolean, p_seeding_mode text, p_modules jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_modules jsonb := coalesce(p_modules, '{}'::jsonb);
  k         text;
  req       text;
  reg       record;
  v_preset  text;
  v_red     jsonb;
  v_feed    jsonb;
  v_solo    jsonb;
  v_elim    boolean;
  v_reasons jsonb;
begin
  perform app.td_guard('td_save_settings', p_org_id, p_event_id);
  perform pg_advisory_xact_lock(hashtext('td:' || p_event_id::text));

  if exists (select 1 from public.td_rounds r where r.event_id = p_event_id) then
    raise exception 'td_save_settings: setup is locked, Round 1 has started'
      using errcode = '23001', hint = 'td_setup_locked';
  end if;
  if p_judge_count is null or p_judge_count not between 1 and 15 then
    raise exception 'td_save_settings: the judge count must be between 1 and 15' using hint = 'td_judge_count_invalid';
  end if;
  if p_seeding_mode is null or p_seeding_mode not in ('random', 'manual') then
    raise exception 'td_save_settings: the seeding mode must be random or manual' using hint = 'td_seeding_invalid';
  end if;
  if jsonb_typeof(v_modules) <> 'object' then
    raise exception 'td_save_settings: modules must be an object' using hint = 'td_module_invalid';
  end if;

  -- the module toggle mechanism: every enabled key must be a known module, its declared dependencies must be enabled
  -- too (a refusal with the reason, never a silent no-op), and its entitlement key slot must allow it.
  for k in select jsonb_object_keys(v_modules) loop
    if v_modules -> k in ('false'::jsonb, 'null'::jsonb) then
      continue;
    end if;
    select * into reg from app.td_module_registry() r where r.module = k;
    if not found then
      raise exception 'td_save_settings: unknown module %', k using hint = 'td_module_unknown';
    end if;
    foreach req in array coalesce(reg.requires, '{}'::text[]) loop
      if coalesce(v_modules -> req, 'false'::jsonb) in ('false'::jsonb, 'null'::jsonb) then
        raise exception 'td_save_settings: module % needs module % to be on', k, req
          using hint = 'td_module_dependency', detail = req;
      end if;
    end loop;
    if reg.entitlement_key is not null and not app.has_entitlement(p_org_id, reg.entitlement_key, p_event_id) then
      raise exception 'entitlement_required'
        using errcode = '42501', hint = 'entitlement_required', detail = reg.entitlement_key;
    end if;
  end loop;

  -- the scoresheet module: a preset and the cups per round role; the preset's lines are copied in here
  if v_modules ? 'scoresheet' and v_modules -> 'scoresheet' not in ('false'::jsonb, 'null'::jsonb) then
    if jsonb_typeof(v_modules -> 'scoresheet') <> 'object'
       or jsonb_typeof(v_modules -> 'scoresheet' -> 'preset') is distinct from 'string'
       or jsonb_typeof(v_modules -> 'scoresheet' -> 'cups') is distinct from 'object' then
      raise exception 'td_save_settings: the scoresheet module needs a preset and the cups per round'
        using hint = 'td_scoresheet_invalid';
    end if;
    v_preset := v_modules -> 'scoresheet' ->> 'preset';
    if app.td_scoresheet_preset_lines(v_preset) is null then
      raise exception 'td_save_settings: unknown scoresheet preset' using hint = 'td_scoresheet_invalid';
    end if;
    v_modules := jsonb_set(v_modules, '{scoresheet}', jsonb_build_object(
      'preset', v_preset,
      'lines', app.td_scoresheet_preset_lines(v_preset),
      'cups', v_modules -> 'scoresheet' -> 'cups'));
    if not app.td_scoresheet_config_valid(v_modules -> 'scoresheet') then
      raise exception 'td_save_settings: the scoresheet needs 1 to 3 cups for at least one of final, third_place, semi_final, quarter_final'
        using hint = 'td_scoresheet_invalid';
    end if;
  end if;

  -- the redemption module: group size, the cap on winners that return (0 = no limit) and the feeding rounds
  if v_modules ? 'redemption' and v_modules -> 'redemption' not in ('false'::jsonb, 'null'::jsonb) then
    v_red := v_modules -> 'redemption';
    if jsonb_typeof(v_red) <> 'object' or jsonb_typeof(v_red -> 'feed') is distinct from 'array' then
      raise exception 'td_save_settings: redemption needs a group size, a cap and the rounds that feed it'
        using hint = 'td_redemption_invalid';
    end if;
    -- sorted and distinct, so the same choice is stored one way
    select coalesce(jsonb_agg(f order by f), '[]'::jsonb) into v_feed
      from (select distinct x as f from jsonb_array_elements(v_red -> 'feed') x) d;
    v_modules := jsonb_set(v_modules, '{redemption}', jsonb_build_object(
      'group_size', coalesce(v_red -> 'group_size', '3'::jsonb),
      'cap', coalesce(v_red -> 'cap', '0'::jsonb),
      'feed', v_feed));
    if not app.td_redemption_config_valid(v_modules -> 'redemption') then
      raise exception 'td_save_settings: redemption needs groups of 2 to 4, a cap of 0 or more, and 1 to 4 feeding rounds'
        using hint = 'td_redemption_invalid';
    end if;
  end if;

  -- the solo round module (bye style): rebuilt as { elimination, reasons, revive_failed }. Reasons are tidied (trimmed,
  -- inner spaces collapsed, repeats ignoring case dropped, first 8 kept); without elimination there are none to keep.
  if v_modules ? 'solo_round' and v_modules -> 'solo_round' not in ('false'::jsonb, 'null'::jsonb) then
    v_solo := v_modules -> 'solo_round';
    if jsonb_typeof(v_solo) <> 'object' then
      raise exception 'td_save_settings: the solo round module needs its settings' using hint = 'td_solo_invalid';
    end if;
    v_elim := coalesce(v_solo -> 'elimination' = 'true'::jsonb, false);
    if v_elim then
      select coalesce(jsonb_agg(to_jsonb(d.r) order by d.ord), '[]'::jsonb) into v_reasons
        from (select z.r, z.ord
                from (select distinct on (lower(q.r)) q.r, q.ord
                        from (select regexp_replace(regexp_replace(x.value #>> '{}', '\s+', ' ', 'g'), '^ | $', '', 'g') as r,
                                     x.ord
                                from jsonb_array_elements(
                                       case when jsonb_typeof(v_solo -> 'reasons') = 'array' then v_solo -> 'reasons' else '[]'::jsonb end)
                                     with ordinality as x(value, ord)
                               where jsonb_typeof(x.value) = 'string') q
                       where q.r <> ''
                       order by lower(q.r), q.ord) z
               order by z.ord limit 8) d;
    else
      v_reasons := '[]'::jsonb;
    end if;
    v_modules := jsonb_set(v_modules, '{solo_round}', jsonb_build_object(
      'elimination', v_elim,
      'reasons', v_reasons,
      'revive_failed', v_elim and coalesce(v_solo -> 'revive_failed' = 'true'::jsonb, false)));
    if not app.td_solo_config_valid(v_modules -> 'solo_round') then
      raise exception 'td_save_settings: a solo round that can be failed needs 1 to 8 reasons of up to 40 characters'
        using hint = 'td_solo_invalid';
    end if;
  end if;

  -- stored with the switched-off toggles removed, so a module that is off leaves no trace
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into v_modules
    from jsonb_each(v_modules) where value not in ('false'::jsonb, 'null'::jsonb);

  insert into public.td_settings (event_id, judge_count, third_place, seeding_mode, modules)
  values (p_event_id, p_judge_count, coalesce(p_third_place, true), p_seeding_mode, v_modules)
  on conflict (event_id) do update
    set judge_count = excluded.judge_count, third_place = excluded.third_place,
        seeding_mode = excluded.seeding_mode, modules = excluded.modules;
end;
$$;
revoke all on function public.td_save_settings(uuid, uuid, int, boolean, text, jsonb) from public, anon;
grant execute on function public.td_save_settings(uuid, uuid, int, boolean, text, jsonb) to authenticated;

-- ============ one match of a pair round: the odd seat (no opponent) is a bye, or a solo round when the event has the module ============
create or replace function app.td_add_pair_match(
  p_event_id uuid, p_round_id uuid, p_position int,
  p_entry_1 uuid, p_entry_2 uuid, p_feeder_1 uuid, p_feeder_2 uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_match uuid;
  v_solo  boolean;
begin
  -- a solo round replaces the bye; it waits for the organiser (result_kind null) like any undecided match
  v_solo := p_entry_2 is null
            and coalesce((select s.modules ? 'solo_round' from public.td_settings s where s.event_id = p_event_id), false);
  insert into public.td_matches (event_id, round_id, position, solo, result_kind, confirmed_at)
  values (p_event_id, p_round_id, p_position, v_solo,
          case when p_entry_2 is null and not v_solo then 'bye' end,
          case when p_entry_2 is null and not v_solo then now() end)
  returning id into v_match;
  insert into public.td_slots (event_id, match_id, position, entry_id, feeder_match_id) values
    (p_event_id, v_match, 1, p_entry_1, p_feeder_1),
    (p_event_id, v_match, 2, p_entry_2, p_feeder_2);
  return v_match;
end;
$$;
revoke all on function app.td_add_pair_match(uuid, uuid, int, uuid, uuid, uuid, uuid) from public, anon, authenticated, service_role;

create or replace function app.td_advance(p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_round       public.td_rounds;
  v_winners     uuid[];
  v_feeders     uuid[];
  v_losers      uuid[];
  v_n           int;
  v_pos         int;
  v_new_round   uuid;
  v_third       boolean;
  v_cfg         jsonb;
  v_main_index  int;
  v_pool        uuid[];
  v_pool_from   uuid[];
  v_sizes       int[];
  v_seed        text;
  v_revived     uuid[];
  v_rev_from    uuid[];
  v_cap         int;
  v_revive      boolean;
  v_decided_n   int;
  v_at          int;
  v_group       int;
  i             int;
begin
  loop
    -- the latest round that decides who goes on: a main round or a redemption round (the 3rd place round never does)
    select * into v_round from public.td_rounds
     where event_id = p_event_id and phase in ('main', 'redemption')
     order by position desc limit 1;
    exit when not found;
    -- it must be fully decided before anything follows it
    exit when exists (select 1 from public.td_matches m where m.round_id = v_round.id and m.result_kind is null);

    if v_round.phase = 'main' then
      -- every winner (the decided winner's slot, whatever the number of slots) and, for a pair, the one loser
      select array_agg(w.entry_id order by m.position), array_agg(m.id order by m.position),
             array_agg(l.entry_id order by m.position)
        into v_winners, v_feeders, v_losers
        from public.td_matches m
        join public.td_match_results r on r.match_id = m.id
        join public.td_slots w on w.id = r.winner_slot_id
        left join public.td_slots l on l.match_id = m.id and l.id <> w.id
       where m.round_id = v_round.id;

      v_n := coalesce(array_length(v_winners, 1), 0);
      -- every match has a winner, except a solo round the organiser marked as failed: that brewer is out
      v_decided_n := (select count(*) from public.td_matches m
                       where m.round_id = v_round.id and not (m.solo and m.solo_outcome = 'failed'));
      if v_n <> v_decided_n then
        raise exception 'td_advance: a decided match has no winner';
      end if;
      -- one winner left: the champion. Nothing follows.
      exit when v_n <= 1;

      -- A redemption round follows this main round when the organiser chose it as a feeding round and it still leaves
      -- more than four winners (so the brewers who come back rejoin at the quarter-finals at the latest). Its entrants
      -- are the ACTIVE losers, drawn at random into groups. Fewer than two losers: no round, the bracket goes on.
      v_cfg := (select s.modules -> 'redemption' from public.td_settings s where s.event_id = p_event_id);
      -- a brewer who failed a solo round joins the pool only when the event's solo setting says so
      v_revive := coalesce((select s.modules -> 'solo_round' -> 'revive_failed' = 'true'::jsonb
                              from public.td_settings s where s.event_id = p_event_id), false);
      if v_cfg is not null and v_n > 4 then
        v_main_index := (select count(*) from public.td_rounds r
                          where r.event_id = p_event_id and r.phase = 'main' and r.position <= v_round.position);
        if (v_cfg -> 'feed') @> to_jsonb(v_main_index) then
          -- the draw code: the pool is ordered by md5(code || competitor id), so the draw can be replayed from the code
          v_seed := gen_random_uuid()::text;
          select array_agg(t.entry_id order by t.rnd), array_agg(t.match_id order by t.rnd)
            into v_pool, v_pool_from
            from (select l.entry_id, m.id as match_id, md5(v_seed || l.entry_id::text) as rnd
                    from public.td_matches m
                    join public.td_match_results r on r.match_id = m.id
                    join public.td_slots l on l.match_id = m.id and l.entry_id is not null
                         and (l.id <> r.winner_slot_id or (v_revive and m.solo and m.solo_outcome = 'failed'))
                    join public.event_entries e on e.id = l.entry_id and not e.withdrawn
                   where m.round_id = v_round.id) t;
          if coalesce(array_length(v_pool, 1), 0) >= 2 then
            v_sizes := app.td_group_sizes(array_length(v_pool, 1), (v_cfg ->> 'group_size')::int);
            insert into public.td_rounds (event_id, position, kind, phase, draw_seed)
              values (p_event_id, v_round.position + 1, 'pool', 'redemption', v_seed) returning id into v_new_round;
            v_at := 1;
            for v_group in 1 .. array_length(v_sizes, 1) loop
              perform app.td_add_pool_match(
                p_event_id, v_new_round, v_group,
                v_pool[v_at : v_at + v_sizes[v_group] - 1], v_pool_from[v_at : v_at + v_sizes[v_group] - 1]);
              v_at := v_at + v_sizes[v_group];
            end loop;
            -- the redemption round is now the latest round and undecided: the loop ends on the next pass
            continue;
          end if;
        end if;
      end if;
    else
      -- a decided redemption round: its group winners (cap-limited) rejoin the winners of the main round before it
      v_cap := coalesce(((select s.modules -> 'redemption' ->> 'cap' from public.td_settings s
                           where s.event_id = p_event_id))::int, 0);
      select array_agg(w.entry_id order by m.position), array_agg(m.id order by m.position)
        into v_winners, v_feeders
        from public.td_matches m
        join public.td_match_results r on r.match_id = m.id
        join public.td_slots w on w.id = r.winner_slot_id
       where m.round_id = (select fr.id from public.td_rounds fr
                            where fr.event_id = p_event_id and fr.phase = 'main' and fr.position < v_round.position
                            order by fr.position desc limit 1);
      -- the group winners that return: all of them, or (with a cap) the ones with the most votes, ties by group order
      select array_agg(t.entry_id order by t.gpos), array_agg(t.match_id order by t.gpos)
        into v_revived, v_rev_from
        from (select w.entry_id, m.id as match_id, m.position as gpos,
                     row_number() over (order by
                       (select count(*) from public.td_votes v where v.slot_id = w.id) desc, m.position) as rn
                from public.td_matches m
                join public.td_match_results r on r.match_id = m.id
                join public.td_slots w on w.id = r.winner_slot_id
               where m.round_id = v_round.id) t
       where v_cap = 0 or t.rn <= v_cap;
      if (select count(*) from public.td_matches m
            join public.td_match_results r on r.match_id = m.id and r.winner_slot_id is not null
           where m.round_id = v_round.id)
         <> (select count(*) from public.td_matches m where m.round_id = v_round.id) then
        raise exception 'td_advance: a decided group has no winner';
      end if;
      v_winners := v_winners || coalesce(v_revived, '{}'::uuid[]);
      v_feeders := v_feeders || coalesce(v_rev_from, '{}'::uuid[]);
      v_losers := '{}'::uuid[];
      v_n := coalesce(array_length(v_winners, 1), 0);
    end if;

    v_pos := v_round.position + 1;
    -- The 3rd place match is made when the event has it on and BOTH semi-final losers exist and are still active
    -- (owner decision 2026-11-03). A walkover does not block it; a bye does (no loser); a withdrawn loser does. Only a
    -- main round of exactly two matches has semi-final losers (a redemption round never leads straight to a final).
    -- a round with a solo match never leads to a 3rd place match (there is no semi-final loser for it, as with a bye)
    v_third := v_round.phase = 'main'
               and coalesce((select s.third_place from public.td_settings s where s.event_id = p_event_id), true)
               and v_n = 2
               and not exists (select 1 from public.td_matches m where m.round_id = v_round.id and m.solo)
               and v_losers[1] is not null and v_losers[2] is not null
               and not exists (select 1 from public.event_entries e
                                where e.id in (v_losers[1], v_losers[2]) and e.withdrawn);
    if v_third then
      insert into public.td_rounds (event_id, position, kind, phase)
        values (p_event_id, v_pos, 'pair', 'third_place') returning id into v_new_round;
      perform app.td_add_pair_match(p_event_id, v_new_round, 1, v_losers[1], v_losers[2], v_feeders[1], v_feeders[2]);
      v_pos := v_pos + 1;
    end if;

    insert into public.td_rounds (event_id, position, kind, phase)
      values (p_event_id, v_pos, 'pair', 'main') returning id into v_new_round;
    i := 1;
    while i <= v_n loop
      perform app.td_add_pair_match(
        p_event_id, v_new_round, (i + 1) / 2,
        v_winners[i], case when i + 1 <= v_n then v_winners[i + 1] end,
        v_feeders[i], case when i + 1 <= v_n then v_feeders[i + 1] end);
      i := i + 2;
    end loop;
    -- a new round can only hold byes plus real matches (v_n >= 2), so it is never complete: the loop ends next pass
  end loop;
end;
$$;
revoke all on function app.td_advance(uuid) from public, anon, authenticated, service_role;

-- ============ the organiser decides a solo round ============
-- p_outcome 'advanced' (the brewer goes through; no reason) or 'failed' (needs the module's elimination and one of the
-- event's own reasons). Refusals (hints): td_match_not_solo, td_match_decided is NOT raised (a decided match is a no-op, as
-- td_confirm_match), td_solo_outcome_invalid, td_solo_elimination_off, td_solo_reason_invalid.
create or replace function public.td_confirm_solo(
  p_operation_id uuid, p_org_id uuid, p_match_id uuid, p_outcome text, p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event  uuid;
  v_cfg    jsonb;
  v_reason text;
begin
  v_event := app.td_guard_match('td_confirm_solo', p_org_id, p_match_id);
  perform pg_advisory_xact_lock(hashtext('td:' || v_event::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return;
  end if;
  -- already decided (a double tap with a fresh operation id): nothing to do
  if (select m.confirmed_at from public.td_matches m where m.id = p_match_id) is not null then
    return;
  end if;
  if not (select m.solo from public.td_matches m where m.id = p_match_id) then
    raise exception 'td_confirm_solo: this match is not a solo round' using hint = 'td_match_not_solo';
  end if;
  if p_outcome is null or p_outcome not in ('advanced', 'failed') then
    raise exception 'td_confirm_solo: the outcome must be advanced or failed' using hint = 'td_solo_outcome_invalid';
  end if;
  if p_outcome = 'failed' then
    v_cfg := (select s.modules -> 'solo_round' from public.td_settings s where s.event_id = v_event);
    if v_cfg is null or (v_cfg -> 'elimination') <> 'true'::jsonb then
      raise exception 'td_confirm_solo: this event does not eliminate on a solo round' using hint = 'td_solo_elimination_off';
    end if;
    -- the reason must be one of the event's own list (the stored spelling is kept)
    select r #>> '{}' into v_reason
      from jsonb_array_elements(v_cfg -> 'reasons') r
     where lower(r #>> '{}') = lower(btrim(coalesce(p_reason, '')))
     limit 1;
    if v_reason is null then
      raise exception 'td_confirm_solo: choose one of the reasons set for this event' using hint = 'td_solo_reason_invalid';
    end if;
  elsif p_reason is not null and btrim(p_reason) <> '' then
    raise exception 'td_confirm_solo: a brewer who goes through has no reason' using hint = 'td_solo_reason_invalid';
  end if;

  update public.td_matches
     set result_kind = 'solo', confirmed_at = now(), solo_outcome = p_outcome, solo_reason = v_reason
   where id = p_match_id;
  perform app.td_advance(v_event);
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'td_confirm_solo');
end;
$$;
revoke all on function public.td_confirm_solo(uuid, uuid, uuid, text, text) from public, anon;
grant execute on function public.td_confirm_solo(uuid, uuid, uuid, text, text) to authenticated;

-- ============ undo: a solo result goes back to open too ============
create or replace function public.td_reopen_match(
  p_operation_id uuid, p_org_id uuid, p_match_id uuid, p_expected_winner_slot_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event     uuid;
  v_match     public.td_matches;
  v_round     public.td_rounds;
  v_winner    uuid;
  v_winner_entry uuid;
  v_removed   int := 0;
  v_losers    uuid[];
  v_would     boolean;
begin
  v_event := app.td_guard_match('td_reopen_match', p_org_id, p_match_id);
  perform pg_advisory_xact_lock(hashtext('td:' || v_event::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return;
  end if;
  select * into v_match from public.td_matches where id = p_match_id;
  -- not decided (a double tap with a fresh operation id): nothing to undo
  if v_match.confirmed_at is null then
    return;
  end if;
  if v_match.result_kind = 'bye' then
    raise exception 'td_reopen_match: a bye has no result to undo' using hint = 'td_match_bye';
  end if;
  select * into v_round from public.td_rounds where id = v_match.round_id;

  select r.winner_slot_id into v_winner from public.td_match_results r where r.match_id = p_match_id;
  -- the organiser undoes the result they saw: if another device has already undone and re-confirmed it differently, stop
  if p_expected_winner_slot_id is not null and p_expected_winner_slot_id is distinct from v_winner then
    raise exception 'td_reopen_match: the result changed since you looked' using hint = 'td_leader_changed';
  end if;
  select s.entry_id into v_winner_entry from public.td_slots s where s.id = v_winner;

  -- what follows a main or redemption round's match: every later round of the event (the redemption round or the next
  -- main round, and from the semi-finals the 3rd place match and the Final). A 3rd place match has nothing after it.
  if v_round.phase in ('main', 'redemption') then
    if exists (
      select 1 from public.td_matches m join public.td_rounds r on r.id = m.round_id
       where r.event_id = v_event and r.position > v_round.position
         and (coalesce(m.result_kind <> 'bye', false)
              or exists (select 1 from public.td_votes v where v.match_id = m.id)
              or exists (select 1 from public.td_score_sheets ss where ss.match_id = m.id))
    ) then
      raise exception 'td_reopen_match: the next round has already started' using hint = 'td_next_round_started';
    end if;
    -- a semi-final round (exactly two matches) with rounds after it: the 3rd place match must come back as it is now
    if v_round.phase = 'main'
       and (select count(*) from public.td_matches m where m.round_id = v_round.id) = 2
       and exists (select 1 from public.td_rounds r where r.event_id = v_event and r.position > v_round.position) then
      select array_agg(l.entry_id order by m.position) into v_losers
        from public.td_matches m
        join public.td_match_results x on x.match_id = m.id
        left join public.td_slots l on l.match_id = m.id and l.id <> x.winner_slot_id and l.entry_id is not null
       where m.round_id = v_round.id;
      v_would := coalesce((select s.third_place from public.td_settings s where s.event_id = v_event), true)
                 and v_losers[1] is not null and v_losers[2] is not null
                 and not exists (select 1 from public.event_entries e where e.id = any (v_losers) and e.withdrawn);
      if v_would is distinct from exists (
           select 1 from public.td_rounds r
            where r.event_id = v_event and r.position > v_round.position and r.phase = 'third_place') then
        raise exception 'td_reopen_match: a semi-final loser was withdrawn or restored since; undoing would change the 3rd place match'
          using hint = 'td_third_place_changed';
      end if;
    end if;
    delete from public.td_rounds r where r.event_id = v_event and r.position > v_round.position;
    get diagnostics v_removed = row_count;
  end if;

  insert into public.td_match_reopens (
    event_id, match_id, round_position, round_phase, match_position, previous_result_kind, previous_winner_entry_id,
    previous_confirmed_at, rounds_removed, reopened_by)
  values (
    v_event, p_match_id, v_round.position, v_round.phase, v_match.position, v_match.result_kind, v_winner_entry,
    v_match.confirmed_at, v_removed, auth.uid());

  delete from public.td_score_decisions where match_id = p_match_id;
  update public.td_matches
     set result_kind = null, confirmed_at = null, walkover_winner_position = null,
         solo_outcome = null, solo_reason = null
   where id = p_match_id;
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'td_reopen_match');
end;
$$;
revoke all on function public.td_reopen_match(uuid, uuid, uuid, uuid) from public, anon;
grant execute on function public.td_reopen_match(uuid, uuid, uuid, uuid) to authenticated;

