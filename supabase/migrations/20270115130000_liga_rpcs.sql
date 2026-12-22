-- Seduh Score Next - Liga Seduh stage 2.4: the doors (the only writers of the liga_* tables)
--
-- The API roles hold SELECT only on the liga_* tables (20270115110000). Each public function:
--   * takes the organisation first, then the resource, and opens with app.liga_guard: a caller who is not a member of that
--     organisation, an event that is not that organisation's, an event that is not a Liga Seduh, a missing id, all answer the
--     same "<function>: event not found" (no id is confirmed or denied); a closed Per-event window answers 42501;
--   * is SECURITY DEFINER with search_path '' (it writes tables the caller cannot), so the guard IS the authorisation;
--   * serialises on one advisory lock per event, so two devices tapping at once cannot both confirm or both redraw;
--   * is idempotent: the write functions take an operation id and record it in processed_operations, so an outbox replay
--     of a vote, a confirm or a withdrawal does nothing the second time.
--
-- The doors store RAW INPUT only (votes, the tiebreaker judge's pick, the draw, who left, when). Confirm recomputes the
-- result from the raw votes with app.liga_resolve and refuses unless every vote (and the judge's pick and the revote, where
-- the rules call for them) is in: nothing behind the button trusts the browser. Standings and the Final field are derived.
--
-- Doors (hints are stable; the wording is not depended on):
--   liga_save_settings   rounds and devices. After scoring starts rounds can only go down.
--   liga_set_final_judges the two external Final judges (names only; their votes are counted in the Final's total).
--   liga_start_event     the first draw, or a redraw until the first match is scored. Stores the seed. Re-checks the draw.
--   liga_set_votes       a Stage Manager's entry of how many votes a cup got (stage first), or of a revote (stage
--                        revote); a count per cup, never per voter. Every change is kept in liga_vote_log.
--   liga_set_judge_vote    the tiebreaker judge's pick, when the rules ask for one.
--   liga_set_device      one device per brewer per match (plan key liga_devices).
--   liga_confirm_match   a regular match (including a walkover).
--   liga_reopen_match    undo a confirmed match, audit-logged; a regular match only until the Final starts (spec Q7).
--   liga_withdraw_brewer a brewer leaves: finished matches stay, their future triads become duos, future duos walkovers.
--   liga_add_late_brewer between rounds only; the unplayed rounds are redrawn with played pairs locked.
--   liga_start_final     the top three (a tie at the cut is settled and recorded), or the two-person Final.
--   liga_confirm_final   confirms the Final; ends the event (as Throwdown's Final does, 20261227100000).
--   liga_undo_final      removes the Final (and its tie settlement) so a regular match can be edited again.
--
-- rollback:
--   drop function if exists public.liga_undo_final(uuid, uuid, uuid);
--   drop function if exists public.liga_confirm_final(uuid, uuid, uuid, uuid[]);
--   drop function if exists public.liga_start_final(uuid, uuid, uuid, uuid[], jsonb);
--   drop function if exists public.liga_add_late_brewer(uuid, uuid, uuid, uuid, int, jsonb);
--   drop function if exists public.liga_withdraw_brewer(uuid, uuid, uuid, uuid, int, jsonb);
--   drop function if exists public.liga_reopen_match(uuid, uuid, uuid, uuid[]);
--   drop function if exists public.liga_confirm_match(uuid, uuid, uuid, uuid[]);
--   drop function if exists public.liga_set_device(uuid, uuid, uuid, uuid, text);
--   drop function if exists public.liga_mark_absent(uuid, uuid, uuid, boolean, uuid);
--   drop function if exists public.liga_set_judge_vote(uuid, uuid, uuid, uuid);
--   drop function if exists public.liga_set_votes(uuid, uuid, uuid, text, uuid, int);
--   drop function if exists app.liga_clear_all_votes(uuid, uuid);
--   drop function if exists app.liga_clear_dependents(uuid, uuid);
--   drop function if exists app.liga_log_vote(uuid, uuid, text, uuid, text, text);
--   drop function if exists public.liga_start_event(uuid, uuid, text, jsonb, uuid);
--   drop function if exists app.liga_draw_from_client(jsonb);
--   drop function if exists public.liga_set_final_judges(uuid, uuid, text, text, uuid);
--   drop function if exists public.liga_save_settings(uuid, uuid, int, boolean, text[], uuid);
--   drop function if exists app.liga_confirm_internal(uuid, uuid[], boolean);
--   drop function if exists app.liga_insert_groups(uuid, int, jsonb);
--   drop function if exists app.liga_guard_match(text, uuid, uuid);
--   drop function if exists app.liga_guard(text, uuid, uuid);

-- ============ guards ============

create or replace function app.liga_guard(p_fn text, p_org_id uuid, p_event_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_org_id is null or p_event_id is null
     or not app.is_org_member(p_org_id)
     or app.org_id_for_event_internal(p_event_id) is distinct from p_org_id
     or (select e.format from public.events e where e.id = p_event_id) is distinct from 'liga_seduh' then
    raise exception '%: event not found', p_fn;
  end if;
  -- these functions write as the definer, so they would walk past the Per-event window lock's row-level policies:
  -- the closed workspace is closed to them too
  if app.event_window_locked(p_event_id) then
    raise exception '%: this event is closed', p_fn using errcode = '42501', hint = 'event_window_locked';
  end if;
end;
$$;
revoke all on function app.liga_guard(text, uuid, uuid) from public, anon, authenticated, service_role;

-- A match id names its event; the guard then asks the same question. Returns the event id.
create or replace function app.liga_guard_match(p_fn text, p_org_id uuid, p_match_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_event uuid;
begin
  select m.event_id into v_event from public.liga_matches m where m.id = p_match_id;
  perform app.liga_guard(p_fn, p_org_id, v_event);
  return v_event;
end;
$$;
revoke all on function app.liga_guard_match(text, uuid, uuid) from public, anon, authenticated, service_role;

-- Inserts the matches and seats of a validated draw: round numbers start at p_first_round, positions at 1.
create or replace function app.liga_insert_groups(p_event_id uuid, p_first_round int, p_rounds jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r       int;
  g       int;
  s       int;
  v_group jsonb;
  v_match uuid;
begin
  for r in 0 .. jsonb_array_length(p_rounds) - 1 loop
    for g in 0 .. jsonb_array_length(p_rounds -> r) - 1 loop
      v_group := p_rounds -> r -> g;
      insert into public.liga_matches (event_id, round, position, type)
        values (p_event_id, p_first_round + r, g + 1, v_group ->> 'type') returning id into v_match;
      for s in 0 .. jsonb_array_length(v_group -> 'brewerIds') - 1 loop
        insert into public.liga_seats (event_id, match_id, position, entry_id)
          values (p_event_id, v_match, s + 1, (v_group -> 'brewerIds' ->> s)::uuid);
      end loop;
    end loop;
  end loop;
end;
$$;
revoke all on function app.liga_insert_groups(uuid, int, jsonb) from public, anon, authenticated, service_role;

-- ============ setup ============

create or replace function public.liga_save_settings(
  p_org_id uuid, p_event_id uuid, p_rounds int, p_devices_enabled boolean, p_devices text[], p_operation_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old     public.liga_settings;
  v_devices text[] := coalesce(p_devices, '{}');
  v_enabled boolean := coalesce(p_devices_enabled, false);
begin
  perform app.liga_guard('liga_save_settings', p_org_id, p_event_id);
  perform pg_advisory_xact_lock(hashtext('liga:' || p_event_id::text));
  if p_operation_id is not null and exists (select 1 from public.processed_operations where id = p_operation_id) then
    return;
  end if;

  if p_rounds is null or p_rounds not between 1 and 15 then
    raise exception 'liga_save_settings: rounds must be between 1 and 15' using hint = 'liga_rounds_invalid';
  end if;
  if not app.liga_names_ok(v_devices, 12, 40) then
    raise exception 'liga_save_settings: the device list is not valid' using hint = 'liga_devices_invalid';
  end if;
  if v_enabled and cardinality(v_devices) = 0 then
    raise exception 'liga_save_settings: list at least one device' using hint = 'liga_devices_invalid';
  end if;
  if v_enabled and not app.has_entitlement(p_org_id, 'liga_devices', p_event_id) then
    raise exception 'entitlement_required' using errcode = '42501', hint = 'entitlement_required', detail = 'liga_devices';
  end if;
  if not v_enabled then
    v_devices := '{}';
  end if;

  select * into v_old from public.liga_settings s where s.event_id = p_event_id;
  if found and p_rounds <> v_old.rounds then
    if exists (select 1 from public.liga_matches m where m.event_id = p_event_id and m.is_final) then
      raise exception 'liga_save_settings: the Final has started' using hint = 'final_started';
    end if;
    if exists (select 1 from public.liga_matches m where m.event_id = p_event_id and m.confirmed_at is not null) then
      if p_rounds > v_old.rounds then
        raise exception 'liga_save_settings: scoring has started, rounds can only be reduced'
          using errcode = '23001', hint = 'liga_setup_locked';
      end if;
      if exists (select 1 from public.liga_matches m
                  where m.event_id = p_event_id and m.round > p_rounds and m.confirmed_at is not null) then
        raise exception 'liga_save_settings: a round that has been played cannot be dropped' using hint = 'liga_round_played';
      end if;
    end if;
    if p_rounds < v_old.rounds then
      delete from public.liga_matches m where m.event_id = p_event_id and m.round > p_rounds and not m.is_final;
    end if;
  end if;

  insert into public.liga_settings (event_id, rounds, devices_enabled, devices)
  values (p_event_id, p_rounds, v_enabled, v_devices)
  on conflict (event_id) do update
    set rounds = excluded.rounds, devices_enabled = excluded.devices_enabled, devices = excluded.devices;

  -- a device that is no longer offered is taken off the seats that carried it
  update public.liga_seats s set device = null
   where s.event_id = p_event_id and s.device is not null and s.device <> all (v_devices);
  if p_operation_id is not null then
    insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'liga_save_settings');
  end if;
end;
$$;
revoke all on function public.liga_save_settings(uuid, uuid, int, boolean, text[], uuid) from public, anon;
grant execute on function public.liga_save_settings(uuid, uuid, int, boolean, text[], uuid) to authenticated;

-- The two external Final judges (their names are shown on the screens; their votes are only counted in the Final's total).
create or replace function public.liga_set_final_judges(
  p_org_id uuid, p_event_id uuid, p_judge_1 text, p_judge_2 text, p_operation_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_judges text[];
begin
  perform app.liga_guard('liga_set_final_judges', p_org_id, p_event_id);
  perform pg_advisory_xact_lock(hashtext('liga:' || p_event_id::text));
  if p_operation_id is not null and exists (select 1 from public.processed_operations where id = p_operation_id) then
    return;
  end if;
  if exists (select 1 from public.liga_matches m where m.event_id = p_event_id and m.is_final) then
    raise exception 'liga_set_final_judges: the Final has started' using hint = 'final_started';
  end if;
  v_judges := array[btrim(p_judge_1), btrim(p_judge_2)];
  if p_judge_1 is null or p_judge_2 is null or not app.liga_names_ok(v_judges, 2, 60) or v_judges[1] = '' or v_judges[2] = '' then
    raise exception 'liga_set_final_judges: name both Final judges' using hint = 'liga_judges_invalid';
  end if;
  insert into public.liga_settings (event_id, final_judges) values (p_event_id, v_judges)
  on conflict (event_id) do update set final_judges = excluded.final_judges;
  if p_operation_id is not null then
    insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'liga_set_final_judges');
  end if;
end;
$$;
revoke all on function public.liga_set_final_judges(uuid, uuid, text, text, uuid) from public, anon;
grant execute on function public.liga_set_final_judges(uuid, uuid, text, text, uuid) to authenticated;

-- ============ the draw (and the redraw, until the first match is scored) ============
-- p_rounds: [[{ "type": "triad" | "duo", "brewerIds": [entry ids] }, ...], ...] in round order, as the browser's
-- buildSchedule makes it. The seed is the recorded shuffle seed (the database cannot replay a browser PRNG, so it stores the
-- seed and CHECKS THE SHAPE): everyone exactly once per round, the group sizes the field needs, nobody meets twice. The
-- field is the event's active roster; the number of rounds is the one set up.

-- The client's draw: [{ round, groups: [{ position, type, entry_ids }] }] (schedule.js) -> the checker's shape:
-- [[{ type, brewerIds }, ...], ...] in round order. A malformed draw gives the one liga_draw_shape refusal.
create or replace function app.liga_draw_from_client(p_draw jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_out jsonb;
begin
  if p_draw is null or jsonb_typeof(p_draw) <> 'array' or jsonb_array_length(p_draw) = 0 then
    raise exception 'the draw has no rounds' using hint = 'liga_draw_shape';
  end if;
  begin
    select jsonb_agg(
             (select jsonb_agg(jsonb_build_object('type', g ->> 'type', 'brewerIds', g -> 'entry_ids')
                               order by (g ->> 'position')::int)
                from jsonb_array_elements(r -> 'groups') g)
             order by (r ->> 'round')::int)
      into v_out
      from jsonb_array_elements(p_draw) r;
  exception when others then
    raise exception 'the draw is not shaped as rounds of groups' using hint = 'liga_draw_shape';
  end;
  if v_out is null or exists (select 1 from jsonb_array_elements(v_out) x where jsonb_typeof(x) <> 'array') then
    raise exception 'the draw is not shaped as rounds of groups' using hint = 'liga_draw_shape';
  end if;
  return v_out;
end;
$$;
revoke all on function app.liga_draw_from_client(jsonb) from public, anon, authenticated, service_role;

create or replace function public.liga_start_event(
  p_org_id uuid, p_event_id uuid, p_seed text, p_draw jsonb, p_operation_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_field    uuid[];
  v_rounds   int;
  v_settings public.liga_settings;
  v_had      boolean;
  p_rounds   jsonb;
begin
  perform app.liga_guard('liga_start_event', p_org_id, p_event_id);
  perform pg_advisory_xact_lock(hashtext('liga:' || p_event_id::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return;
  end if;
  if exists (select 1 from public.liga_matches m where m.event_id = p_event_id and m.is_final) then
    raise exception 'liga_start_event: the Final has started' using hint = 'final_started';
  end if;
  if exists (select 1 from public.liga_matches m where m.event_id = p_event_id and m.confirmed_at is not null) then
    raise exception 'liga_start_event: scoring has started, a brewer who arrives now joins between rounds'
      using hint = 'liga_scoring_started';
  end if;
  if p_seed is null or length(p_seed) not between 1 and 200 then
    raise exception 'liga_start_event: a draw records its seed' using hint = 'liga_seed_invalid';
  end if;
  p_rounds := app.liga_draw_from_client(p_draw);

  select * into v_settings from public.liga_settings s where s.event_id = p_event_id;
  if not found then
    insert into public.liga_settings (event_id) values (p_event_id) returning * into v_settings;
  end if;
  v_field := array(select e.id from public.event_entries e
                    where e.event_id = p_event_id and not e.withdrawn order by e.id);
  if cardinality(v_field) < 2 then
    raise exception 'liga_start_event: at least two brewers are needed' using hint = 'liga_too_few_brewers';
  end if;
  if p_rounds is null or jsonb_typeof(p_rounds) <> 'array' then
    raise exception 'liga_start_event: the draw has no rounds' using hint = 'liga_draw_shape';
  end if;
  v_rounds := jsonb_array_length(p_rounds);
  if v_rounds <> v_settings.rounds then
    raise exception 'liga_start_event: the draw does not have the rounds set up' using hint = 'liga_rounds_mismatch';
  end if;
  if v_rounds > app.liga_max_rounds(cardinality(v_field)) then
    raise exception 'liga_start_event: too many rounds for this field' using hint = 'liga_too_many_rounds';
  end if;
  perform app.liga_check_draw(p_rounds, v_field, '{}'::text[], null, false);

  v_had := exists (select 1 from public.liga_draws d where d.event_id = p_event_id);
  -- nothing is scored yet, so a redraw simply replaces the matches (and any votes already entered)
  delete from public.liga_matches m where m.event_id = p_event_id;
  delete from public.liga_brewers b where b.event_id = p_event_id;
  insert into public.liga_brewers (event_id, entry_id) select p_event_id, f from unnest(v_field) f;
  perform app.liga_insert_groups(p_event_id, 1, p_rounds);
  insert into public.liga_draws (event_id, seq, reason, from_round, seed, field)
    values (p_event_id, coalesce((select max(d.seq) from public.liga_draws d where d.event_id = p_event_id), 0) + 1,
            case when v_had then 'redraw' else 'draw' end, 1, p_seed, v_field);
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'liga_start_event');
end;
$$;
revoke all on function public.liga_start_event(uuid, uuid, text, jsonb, uuid) from public, anon;
grant execute on function public.liga_start_event(uuid, uuid, text, jsonb, uuid) to authenticated;

-- ============ votes: a count per cup ============
-- p_stage 'first': the blind vote; p_stage 'revote': the vote between the two cups the first votes left level or unordered
-- (only once the rules ask for one: the match's pool). p_votes is how many votes that cup got (0 takes its row away); the
-- total of a stage can never pass the voters of the match (3, 2, 5 or 4: refused with liga_votes_too_many) and Confirm
-- refuses unless it is exact. Changing a first-stage count clears the revote and the tiebreaker's pick (they were made for
-- the old counts). Every change is written to liga_vote_log: a dispute is about how many votes a cup got.

create or replace function app.liga_log_vote(
  p_event_id uuid, p_match_id uuid, p_field text, p_cup uuid, p_old text, p_new text
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.liga_vote_log (event_id, match_id, field, cup_entry_id, old_value, new_value, changed_by)
  values (p_event_id, p_match_id, p_field, p_cup, p_old, p_new, auth.uid());
$$;
revoke all on function app.liga_log_vote(uuid, uuid, text, uuid, text, text) from public, anon, authenticated, service_role;

-- Removes every revote count and the tiebreaker's pick of a match, logging each (used when the counts they rest on change).
create or replace function app.liga_clear_dependents(p_event_id uuid, p_match_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  for r in select v.cup_entry_id, v.votes from public.liga_vote_counts v where v.match_id = p_match_id and v.stage = 'revote' loop
    perform app.liga_log_vote(p_event_id, p_match_id, 'revote', r.cup_entry_id, r.votes::text, null);
  end loop;
  delete from public.liga_vote_counts v where v.match_id = p_match_id and v.stage = 'revote';
  for r in select x.judge_vote_entry_id from public.liga_matches x
            where x.id = p_match_id and x.judge_vote_entry_id is not null loop
    perform app.liga_log_vote(p_event_id, p_match_id, 'tiebreak', r.judge_vote_entry_id, r.judge_vote_entry_id::text, null);
  end loop;
  update public.liga_matches x set judge_vote_entry_id = null where x.id = p_match_id and x.judge_vote_entry_id is not null;
end;
$$;
revoke all on function app.liga_clear_dependents(uuid, uuid) from public, anon, authenticated, service_role;

create or replace function public.liga_set_votes(
  p_operation_id uuid, p_org_id uuid, p_match_id uuid, p_stage text, p_cup_entry_id uuid, p_votes int
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event uuid;
  m       public.liga_matches;
  v_res   jsonb;
  v_old   int;
begin
  v_event := app.liga_guard_match('liga_set_votes', p_org_id, p_match_id);
  perform pg_advisory_xact_lock(hashtext('liga:' || v_event::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return;
  end if;
  select * into m from public.liga_matches x where x.id = p_match_id;
  if m.confirmed_at is not null then
    raise exception 'liga_set_votes: the match is already decided' using hint = 'liga_match_decided';
  end if;
  if m.type in ('walkover', 'rest') then
    raise exception 'liga_set_votes: a % takes no votes', m.type using hint = 'liga_match_not_voted';
  end if;
  if p_stage is null or p_stage not in ('first', 'revote') then
    raise exception 'liga_set_votes: the stage must be first or revote' using hint = 'liga_stage_invalid';
  end if;
  if p_votes is null or p_votes not between 0 and 5 then
    raise exception 'liga_set_votes: a cup gets 0 to 5 votes' using hint = 'liga_votes_invalid';
  end if;
  if not exists (select 1 from public.liga_seats s where s.match_id = p_match_id and s.entry_id = p_cup_entry_id) then
    raise exception 'liga_set_votes: the cup is not a brewer of this match' using hint = 'liga_cup_invalid';
  end if;
  if p_stage = 'revote' then
    v_res := app.liga_resolve(p_match_id);
    if v_res -> 'pool' is null and p_votes = 0 then
      -- clearing a revote count that is already gone (a first-stage edit cleared it): the end state holds
      insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'liga_set_votes');
      return;
    end if;
    if v_res -> 'pool' is null then
      raise exception 'liga_set_votes: there is nothing to revote yet' using hint = 'liga_revote_not_needed';
    end if;
    if not (v_res -> 'pool') @> to_jsonb(p_cup_entry_id::text) then
      raise exception 'liga_set_votes: a revote is between the two level cups only' using hint = 'liga_cup_invalid';
    end if;
  end if;

  select v.votes into v_old from public.liga_vote_counts v
   where v.match_id = p_match_id and v.stage = p_stage and v.cup_entry_id = p_cup_entry_id;
  if coalesce(v_old, 0) <> p_votes then
    if p_votes = 0 then
      delete from public.liga_vote_counts v where v.match_id = p_match_id and v.stage = p_stage and v.cup_entry_id = p_cup_entry_id;
    elsif v_old is null then
      insert into public.liga_vote_counts (event_id, match_id, stage, cup_entry_id, votes)
        values (v_event, p_match_id, p_stage, p_cup_entry_id, p_votes);
    else
      update public.liga_vote_counts v set votes = p_votes
       where v.match_id = p_match_id and v.stage = p_stage and v.cup_entry_id = p_cup_entry_id;
    end if;
    perform app.liga_log_vote(v_event, p_match_id, p_stage, p_cup_entry_id, v_old::text, nullif(p_votes, 0)::text);
    if p_stage = 'first' then
      perform app.liga_clear_dependents(v_event, p_match_id);
    end if;
  end if;
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'liga_set_votes');
end;
$$;
revoke all on function public.liga_set_votes(uuid, uuid, uuid, text, uuid, int) from public, anon;
grant execute on function public.liga_set_votes(uuid, uuid, uuid, text, uuid, int) to authenticated;

-- The tiebreaker judge's pick, only when the rules ask for one (a level top). A null pick takes it back. A new pick clears
-- the revote (its pool changes with the winner).
create or replace function public.liga_set_judge_vote(
  p_operation_id uuid, p_org_id uuid, p_match_id uuid, p_entry_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event uuid;
  m       public.liga_matches;
begin
  v_event := app.liga_guard_match('liga_set_judge_vote', p_org_id, p_match_id);
  perform pg_advisory_xact_lock(hashtext('liga:' || v_event::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return;
  end if;
  select * into m from public.liga_matches x where x.id = p_match_id;
  if m.confirmed_at is not null then
    raise exception 'liga_set_judge_vote: the match is already decided' using hint = 'liga_match_decided';
  end if;
  if (app.liga_resolve(p_match_id) ->> 'needs_judge') is distinct from 'true' then
    raise exception 'liga_set_judge_vote: this match needs no tiebreaker' using hint = 'liga_judge_not_needed';
  end if;
  if p_entry_id is not null
     and not exists (select 1 from public.liga_seats s where s.match_id = p_match_id and s.entry_id = p_entry_id) then
    raise exception 'liga_set_judge_vote: the pick is not a brewer of this match' using hint = 'liga_judge_pick_invalid';
  end if;
  if m.judge_vote_entry_id is distinct from p_entry_id then
    -- a new pick changes the pool, so the revote is cleared (and logged), then the pick itself is logged
    perform app.liga_clear_dependents(v_event, p_match_id);
    update public.liga_matches x set judge_vote_entry_id = p_entry_id where x.id = p_match_id;
    perform app.liga_log_vote(v_event, p_match_id, 'tiebreak', coalesce(p_entry_id, m.judge_vote_entry_id),
                              m.judge_vote_entry_id::text, p_entry_id::text);
  end if;
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'liga_set_judge_vote');
end;
$$;
revoke all on function public.liga_set_judge_vote(uuid, uuid, uuid, uuid) from public, anon;
grant execute on function public.liga_set_judge_vote(uuid, uuid, uuid, uuid) to authenticated;

-- One optional device per brewer per match, from the event's list (plan key liga_devices). A null device clears it.
create or replace function public.liga_set_device(
  p_operation_id uuid, p_org_id uuid, p_match_id uuid, p_entry_id uuid, p_device text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event uuid;
  v_set   public.liga_settings;
begin
  v_event := app.liga_guard_match('liga_set_device', p_org_id, p_match_id);
  perform pg_advisory_xact_lock(hashtext('liga:' || v_event::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return;
  end if;
  select * into v_set from public.liga_settings s where s.event_id = v_event;
  if not found or not v_set.devices_enabled then
    raise exception 'liga_set_device: this event does not track devices' using hint = 'liga_devices_off';
  end if;
  if not app.has_entitlement(p_org_id, 'liga_devices', v_event) then
    raise exception 'entitlement_required' using errcode = '42501', hint = 'entitlement_required', detail = 'liga_devices';
  end if;
  if p_device is not null and p_device <> all (v_set.devices) then
    raise exception 'liga_set_device: the device is not on the event''s list' using hint = 'liga_device_invalid';
  end if;
  if not exists (select 1 from public.liga_seats s where s.match_id = p_match_id and s.entry_id = p_entry_id) then
    raise exception 'liga_set_device: the brewer is not in this match' using hint = 'liga_seat_invalid';
  end if;
  update public.liga_seats s set device = p_device where s.match_id = p_match_id and s.entry_id = p_entry_id;
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'liga_set_device');
end;
$$;
revoke all on function public.liga_set_device(uuid, uuid, uuid, uuid, text) from public, anon;
grant execute on function public.liga_set_device(uuid, uuid, uuid, uuid, text) to authenticated;

-- ============ a brewer who did not come to one match ============
-- Only a regular, unconfirmed group of three with no vote or tiebreaker pick recorded (clear the votes first). The three seats
-- stay; absent_entry_id names the brewer. The other two then play a duo (see liga_resolve). Clearing it is the same door.

create or replace function public.liga_mark_absent(
  p_org_id uuid, p_match_id uuid, p_entry_id uuid, p_absent boolean, p_operation_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event uuid;
  m       public.liga_matches;
begin
  v_event := app.liga_guard_match('liga_mark_absent', p_org_id, p_match_id);
  perform pg_advisory_xact_lock(hashtext('liga:' || v_event::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return;
  end if;
  select * into m from public.liga_matches x where x.id = p_match_id;
  if m.is_final or m.type <> 'triad' then
    raise exception 'liga_mark_absent: only a regular group of three can have a brewer absent' using hint = 'liga_absent_not_allowed';
  end if;
  if m.confirmed_at is not null then
    raise exception 'liga_mark_absent: the match is already decided' using hint = 'liga_match_decided';
  end if;
  if p_entry_id is null or p_absent is null
     or not exists (select 1 from public.liga_seats s where s.match_id = p_match_id and s.entry_id = p_entry_id) then
    raise exception 'liga_mark_absent: the brewer is not in this match' using hint = 'liga_seat_invalid';
  end if;
  if exists (select 1 from public.liga_vote_counts v where v.match_id = p_match_id) or m.judge_vote_entry_id is not null then
    raise exception 'liga_mark_absent: clear the votes of this match first' using hint = 'liga_votes_recorded';
  end if;
  if p_absent then
    if m.absent_entry_id is not null and m.absent_entry_id <> p_entry_id then
      raise exception 'liga_mark_absent: another brewer is already marked absent' using hint = 'liga_absent_taken';
    end if;
    update public.liga_matches x set absent_entry_id = p_entry_id where x.id = p_match_id;
  elsif m.absent_entry_id = p_entry_id then
    update public.liga_matches x set absent_entry_id = null where x.id = p_match_id;
  end if;
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'liga_mark_absent');
end;
$$;
revoke execute on function public.liga_mark_absent(uuid, uuid, uuid, boolean, uuid) from public, anon;
grant execute on function public.liga_mark_absent(uuid, uuid, uuid, boolean, uuid) to authenticated;

-- ============ confirm: the result is recomputed from the raw votes, and refused unless it is complete ============

create or replace function app.liga_confirm_internal(p_match_id uuid, p_expected uuid[], p_final boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  m     public.liga_matches;
  v_res jsonb;
begin
  select * into m from public.liga_matches x where x.id = p_match_id;
  if m.is_final is distinct from p_final then
    raise exception 'liga_confirm: use % for this match', case when m.is_final then 'liga_confirm_final' else 'liga_confirm_match' end
      using hint = case when m.is_final then 'liga_use_confirm_final' else 'liga_use_confirm_match' end;
  end if;
  if m.type = 'rest' then
    raise exception 'liga_confirm: a rest has no result' using hint = 'liga_match_not_voted';
  end if;
  -- already decided (a double tap with a fresh operation id): nothing to do
  if m.confirmed_at is not null then
    if p_expected is not null
       and array(select x::uuid from jsonb_array_elements_text(app.liga_resolve(p_match_id) -> 'placements') x) is distinct from p_expected then
      raise exception 'liga_confirm: the result changed since you looked' using hint = 'liga_result_changed';
    end if;
    return;
  end if;
  v_res := app.liga_resolve(p_match_id);
  if v_res ->> 'stage' <> 'ready' then
    raise exception 'liga_confirm: the match is not ready (%)', v_res ->> 'stage'
      using hint = case v_res ->> 'stage'
        when 'votes' then 'votes_incomplete'
        when 'judge' then 'liga_judge_needed'
        when 'revote' then 'liga_revote_needed'
        else 'liga_match_incomplete' end;
  end if;
  if p_expected is not null
     and array(select x::uuid from jsonb_array_elements_text(v_res -> 'placements') x) is distinct from p_expected then
    raise exception 'liga_confirm: the result changed since you looked' using hint = 'liga_result_changed';
  end if;
  update public.liga_matches x set confirmed_at = now() where x.id = p_match_id;
end;
$$;
revoke all on function app.liga_confirm_internal(uuid, uuid[], boolean) from public, anon, authenticated, service_role;

create or replace function public.liga_confirm_match(
  p_operation_id uuid, p_org_id uuid, p_match_id uuid, p_expected_placements uuid[] default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event uuid;
begin
  v_event := app.liga_guard_match('liga_confirm_match', p_org_id, p_match_id);
  perform pg_advisory_xact_lock(hashtext('liga:' || v_event::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return;
  end if;
  perform app.liga_confirm_internal(p_match_id, p_expected_placements, false);
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'liga_confirm_match');
end;
$$;
revoke all on function public.liga_confirm_match(uuid, uuid, uuid, uuid[]) from public, anon;
grant execute on function public.liga_confirm_match(uuid, uuid, uuid, uuid[]) to authenticated;

-- ============ undo a confirmed match (spec Q7): until the Final starts; the table re-derives ============

create or replace function public.liga_reopen_match(
  p_operation_id uuid, p_org_id uuid, p_match_id uuid, p_expected_placements uuid[] default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event uuid;
  m       public.liga_matches;
  v_res   jsonb;
  v_win   uuid;
begin
  v_event := app.liga_guard_match('liga_reopen_match', p_org_id, p_match_id);
  perform pg_advisory_xact_lock(hashtext('liga:' || v_event::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return;
  end if;
  select * into m from public.liga_matches x where x.id = p_match_id;
  -- not decided (a double tap with a fresh operation id): nothing to undo
  if m.confirmed_at is null then
    insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'liga_reopen_match');
    return;
  end if;
  if not m.is_final and exists (select 1 from public.liga_matches f where f.event_id = v_event and f.is_final) then
    raise exception 'liga_reopen_match: the Final has started, undo it first' using hint = 'final_started';
  end if;
  v_res := app.liga_resolve(p_match_id);
  v_win := (v_res -> 'placements' ->> 0)::uuid;
  if p_expected_placements is not null
     and array(select x::uuid from jsonb_array_elements_text(v_res -> 'placements') x) is distinct from p_expected_placements then
    raise exception 'liga_reopen_match: the result changed since you looked' using hint = 'liga_result_changed';
  end if;
  insert into public.liga_match_reopens (event_id, match_id, action, round, match_position, match_type, previous_kind,
                                         previous_winner_entry_id, previous_confirmed_at, reopened_by)
    values (v_event, p_match_id, 'reopen', m.round, m.position, m.type, v_res ->> 'kind', v_win, m.confirmed_at, auth.uid());
  update public.liga_matches x set confirmed_at = null where x.id = p_match_id;
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'liga_reopen_match');
end;
$$;
revoke all on function public.liga_reopen_match(uuid, uuid, uuid, uuid[]) from public, anon;
grant execute on function public.liga_reopen_match(uuid, uuid, uuid, uuid[]) to authenticated;

-- ============ a brewer leaves (spec 7) ============

-- Clears every vote count and the tiebreaker's pick of a match, logging each (a withdrawal replays the match).
create or replace function app.liga_clear_all_votes(p_event_id uuid, p_match_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  for r in select v.stage, v.cup_entry_id, v.votes from public.liga_vote_counts v where v.match_id = p_match_id loop
    perform app.liga_log_vote(p_event_id, p_match_id, r.stage, r.cup_entry_id, r.votes::text, null);
  end loop;
  delete from public.liga_vote_counts v where v.match_id = p_match_id;
  perform app.liga_clear_dependents(p_event_id, p_match_id);
end;
$$;
revoke all on function app.liga_clear_all_votes(uuid, uuid) from public, anon, authenticated, service_role;

-- Confirmed matches stay (their points stay in the table; the row is greyed "Withdrew after round N"). Every UNCONFIRMED
-- match holding them changes: a triad becomes a duo of the other two, a duo becomes a walkover (the partner who turned up
-- wins, the leaver scores 0), a walkover where they were the absent one stays, one where they were the brewer who came is
-- dropped (both are gone), a rest is dropped. Votes of a changed match are cleared. Nobody else's draw moves.

create or replace function public.liga_withdraw_brewer(
  p_operation_id uuid, p_org_id uuid, p_event_id uuid, p_entry_id uuid,
  p_after_round int default null, p_draw jsonb default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b      public.liga_brewers;
  v_n      int;
  m        record;
  v_others uuid[];
begin
  perform app.liga_guard('liga_withdraw_brewer', p_org_id, p_event_id);
  perform pg_advisory_xact_lock(hashtext('liga:' || p_event_id::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return;
  end if;
  select * into v_b from public.liga_brewers b where b.event_id = p_event_id and b.entry_id = p_entry_id;
  if not found then
    raise exception 'liga_withdraw_brewer: brewer not found' using hint = 'liga_brewer_not_found';
  end if;
  if v_b.withdrawn_after_round is not null then
    raise exception 'liga_withdraw_brewer: the brewer has already left' using hint = 'liga_already_withdrawn';
  end if;
  if exists (select 1 from public.liga_matches f where f.event_id = p_event_id and f.is_final) then
    raise exception 'liga_withdraw_brewer: the Final has started' using hint = 'final_started';
  end if;

  v_n := app.liga_rounds_played(p_event_id);
  update public.liga_brewers b set withdrawn_after_round = v_n, withdrawn_at = now() where b.id = v_b.id;
  update public.event_entries e set withdrawn = true where e.id = p_entry_id and e.event_id = p_event_id;

  for m in
    select x.id, x.type, x.absent_entry_id from public.liga_matches x
     where x.event_id = p_event_id and not x.is_final and x.confirmed_at is null
       and exists (select 1 from public.liga_seats s where s.match_id = x.id and s.entry_id = p_entry_id)
     order by x.round, x.position
  loop
    v_others := array(select s.entry_id from public.liga_seats s
                       where s.match_id = m.id and s.entry_id <> p_entry_id order by s.position);
    perform app.liga_clear_all_votes(p_event_id, m.id);
    if m.type = 'triad' and m.absent_entry_id is not null and m.absent_entry_id <> p_entry_id then
      -- someone who did not come to this match, and now the only other brewer has left too: it becomes a walkover for
      -- whoever is left (seat 1 came); the earlier no-show is seat 2
      update public.liga_matches x set type = 'walkover', absent_entry_id = null, judge_vote_entry_id = null where x.id = m.id;
      delete from public.liga_seats s where s.match_id = m.id;
      insert into public.liga_seats (event_id, match_id, position, entry_id) values
        (p_event_id, m.id, 1, (select o from unnest(v_others) o where o <> m.absent_entry_id limit 1)),
        (p_event_id, m.id, 2, m.absent_entry_id);
    elsif m.type = 'triad' then
      update public.liga_matches x set type = 'duo', absent_entry_id = null, judge_vote_entry_id = null where x.id = m.id;
      delete from public.liga_seats s where s.match_id = m.id;
      insert into public.liga_seats (event_id, match_id, position, entry_id)
        select p_event_id, m.id, o.ord, o.id from unnest(v_others) with ordinality o(id, ord);
    elsif m.type = 'duo' then
      update public.liga_matches x set type = 'walkover', judge_vote_entry_id = null where x.id = m.id;
      delete from public.liga_seats s where s.match_id = m.id;
      insert into public.liga_seats (event_id, match_id, position, entry_id) values
        (p_event_id, m.id, 1, v_others[1]), (p_event_id, m.id, 2, p_entry_id);
    elsif m.type = 'walkover' then
      -- the leaver was the absent brewer: nothing more to change. The brewer who came is also gone: no match.
      if exists (select 1 from public.liga_seats s where s.match_id = m.id and s.entry_id = p_entry_id and s.position = 1) then
        delete from public.liga_matches x where x.id = m.id;
      end if;
    else
      delete from public.liga_matches x where x.id = m.id;
    end if;
  end loop;
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'liga_withdraw_brewer');
end;
$$;
revoke all on function public.liga_withdraw_brewer(uuid, uuid, uuid, uuid, int, jsonb) from public, anon;
grant execute on function public.liga_withdraw_brewer(uuid, uuid, uuid, uuid, int, jsonb) to authenticated;

-- ============ a late arrival (spec 7) ============
-- Before the first match is scored the organiser just adds the brewer and redraws (liga_start_event). After scoring has started a
-- brewer can join only BETWEEN rounds, from the next round on; their earlier rounds are forfeited (joined_from_round says
-- so). p_rounds redraws every unplayed round for the bigger field, with the pairs already played locked: the same shape as
-- liga_start_event, and a round that cannot take the newcomer may carry them as a { "type": "rest" } group.

create or replace function public.liga_add_late_brewer(
  p_operation_id uuid, p_org_id uuid, p_event_id uuid, p_entry_id uuid, p_from_round int, p_draw jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n      int;
  v_total  int;
  v_field  uuid[];
  p_seed   text := 'late arrival from round ' || coalesce(p_from_round::text, '?');
  p_rounds jsonb;
begin
  perform app.liga_guard('liga_add_late_brewer', p_org_id, p_event_id);
  perform pg_advisory_xact_lock(hashtext('liga:' || p_event_id::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return;
  end if;
  if exists (select 1 from public.liga_matches f where f.event_id = p_event_id and f.is_final) then
    raise exception 'liga_add_late_brewer: the Final has started' using hint = 'final_started';
  end if;
  if not exists (select 1 from public.liga_matches m where m.event_id = p_event_id and m.confirmed_at is not null) then
    raise exception 'liga_add_late_brewer: nothing is scored yet, redraw instead' using hint = 'liga_use_redraw';
  end if;
  if app.liga_mid_round(p_event_id) then
    raise exception 'liga_add_late_brewer: a round is under way, wait until it is finished' using hint = 'liga_mid_round';
  end if;
  if not exists (select 1 from public.event_entries e where e.id = p_entry_id and e.event_id = p_event_id and not e.withdrawn) then
    raise exception 'liga_add_late_brewer: the brewer is not on this event''s active roster' using hint = 'liga_brewer_not_found';
  end if;
  if exists (select 1 from public.liga_brewers b where b.event_id = p_event_id and b.entry_id = p_entry_id) then
    raise exception 'liga_add_late_brewer: the brewer is already in the league' using hint = 'liga_brewer_exists';
  end if;
  p_rounds := app.liga_draw_from_client(p_draw);
  v_n := app.liga_rounds_played(p_event_id);
  if p_from_round is distinct from v_n + 1 then
    raise exception 'liga_add_late_brewer: a late brewer joins from the next round (%)', v_n + 1 using hint = 'liga_rounds_mismatch';
  end if;
  v_total := (select s.rounds from public.liga_settings s where s.event_id = p_event_id);
  if v_total is null or v_total - v_n < 1 then
    raise exception 'liga_add_late_brewer: no rounds are left' using hint = 'liga_no_rounds_left';
  end if;
  if p_rounds is null or jsonb_typeof(p_rounds) <> 'array' or jsonb_array_length(p_rounds) <> v_total - v_n then
    raise exception 'liga_add_late_brewer: the draw must cover the unplayed rounds' using hint = 'liga_rounds_mismatch';
  end if;
  v_field := array(select b.entry_id from public.liga_brewers b
                     join public.event_entries e on e.id = b.entry_id
                    where b.event_id = p_event_id and b.withdrawn_after_round is null and not e.withdrawn
                    order by b.entry_id) || p_entry_id;
  perform app.liga_check_draw(p_rounds, v_field, app.liga_pairs_played(p_event_id), p_entry_id, true);

  -- the unplayed rounds hold nothing scored (no round is under way): replace them
  delete from public.liga_matches m where m.event_id = p_event_id and not m.is_final and m.round > v_n;
  insert into public.liga_brewers (event_id, entry_id, joined_from_round) values (p_event_id, p_entry_id, v_n + 1);
  perform app.liga_insert_groups(p_event_id, v_n + 1, p_rounds);
  insert into public.liga_draws (event_id, seq, reason, from_round, seed, field)
    values (p_event_id, coalesce((select max(d.seq) from public.liga_draws d where d.event_id = p_event_id), 0) + 1,
            'late_arrival', v_n + 1, p_seed, v_field);
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'liga_add_late_brewer');
end;
$$;
revoke all on function public.liga_add_late_brewer(uuid, uuid, uuid, uuid, int, jsonb) from public, anon;
grant execute on function public.liga_add_late_brewer(uuid, uuid, uuid, uuid, int, jsonb) to authenticated;

-- ============ the Final ============
-- Needs every regular match confirmed and the two external judges named. The field is the top three of the table
-- (app.liga_pick_finalists); a tie across the cut line must be settled first: p_settlement names the brewers who went through
-- (exactly the places the locked-in brewers left), p_method how, and the settlement is stored. A withdrawn brewer never
-- reaches the Final. With fewer than three active brewers the Final is the two-person one (duo rules, 4 votes).

create or replace function public.liga_start_final(
  p_operation_id uuid, p_org_id uuid, p_event_id uuid,
  p_entry_ids uuid[] default null, p_settlement jsonb default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pick    jsonb;
  v_locked  uuid[];
  v_cont    uuid[];
  v_places  int;
  v_through uuid[];
  p_method  text := p_settlement ->> 'method';
  p_note    text := p_settlement ->> 'note';
  v_field   uuid[];
  v_match   uuid;
begin
  perform app.liga_guard('liga_start_final', p_org_id, p_event_id);
  perform pg_advisory_xact_lock(hashtext('liga:' || p_event_id::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return;
  end if;
  if exists (select 1 from public.liga_matches f where f.event_id = p_event_id and f.is_final) then
    raise exception 'liga_start_final: the Final has already started' using hint = 'liga_final_exists';
  end if;
  if not exists (select 1 from public.liga_matches m where m.event_id = p_event_id and m.type <> 'rest')
     or exists (select 1 from public.liga_matches m
                 where m.event_id = p_event_id and m.type <> 'rest' and m.confirmed_at is null) then
    raise exception 'liga_start_final: every match must be confirmed first' using hint = 'liga_rounds_incomplete';
  end if;
  if coalesce(cardinality((select s.final_judges from public.liga_settings s where s.event_id = p_event_id)), 0) <> 2 then
    raise exception 'liga_start_final: name the two Final judges in the setup' using hint = 'liga_final_judges_missing';
  end if;

  if p_settlement is not null and jsonb_typeof(p_settlement) <> 'object' then
    raise exception 'liga_start_final: the settlement is not an object' using hint = 'liga_settlement_invalid';
  end if;
  begin
    v_through := coalesce(array(select x::uuid from jsonb_array_elements_text(p_settlement -> 'through_entry_ids') x), '{}');
  exception when others then
    raise exception 'liga_start_final: the settlement is not valid' using hint = 'liga_settlement_invalid';
  end;
  v_pick := app.liga_pick_finalists(p_event_id, 3);
  v_locked := array(select x::uuid from jsonb_array_elements_text(v_pick -> 'locked') x);
  v_cont := array(select x::uuid from jsonb_array_elements_text(v_pick -> 'contested') x);
  v_places := (v_pick ->> 'places')::int;
  if (v_pick ->> 'settled')::boolean then
    if cardinality(v_through) > 0 or p_method is not null then
      raise exception 'liga_start_final: there is no tie to settle' using hint = 'liga_nothing_to_settle';
    end if;
  else
    if p_method is null or p_method not in ('rock_paper_scissors', 'coin_toss', 'play_off', 'organiser_call', 'other') then
      raise exception 'liga_start_final: say how the tie was settled' using hint = 'liga_settlement_invalid';
    end if;
    if p_settlement -> 'tied_entry_ids' is not null
       and array(select x::uuid from jsonb_array_elements_text(p_settlement -> 'tied_entry_ids') x order by 1)
           is distinct from array(select c from unnest(v_cont) c order by 1) then
      raise exception 'liga_start_final: the level brewers named are not the ones level at the cut' using hint = 'liga_settlement_invalid';
    end if;
    if cardinality(v_through) <> v_places
       or (select count(distinct t) from unnest(v_through) t) <> cardinality(v_through)
       or exists (select 1 from unnest(v_through) t where t is null or t <> all (v_cont)) then
      raise exception 'liga_start_final: exactly % of the level brewers go through', v_places using hint = 'liga_settlement_invalid';
    end if;
    if p_note is not null and length(p_note) > 500 then
      raise exception 'liga_start_final: the note is too long' using hint = 'liga_settlement_invalid';
    end if;
    insert into public.liga_tie_settlements (event_id, method, tied_entry_ids, through_entry_ids, places, recorded_by, note)
      values (p_event_id, p_method, v_cont, v_through, v_places, auth.uid(), p_note);
  end if;

  v_field := array(select s.entry_id from public.liga_standings s
                    where s.event_id = p_event_id and s.entry_id = any (v_locked || v_through)
                    order by s.points desc, s.wins desc, s.votes desc, s.entry_id);
  if p_entry_ids is not null
     and array(select x from unnest(p_entry_ids) x order by 1) is distinct from array(select x from unnest(v_field) x order by 1) then
    raise exception 'liga_start_final: the field does not match the table' using hint = 'liga_final_field_mismatch';
  end if;
  if cardinality(v_field) < 2 then
    raise exception 'liga_start_final: fewer than two brewers are left for a Final' using hint = 'liga_final_field_short';
  end if;
  insert into public.liga_matches (event_id, round, position, type, is_final)
    values (p_event_id, 0, 1, case when cardinality(v_field) = 3 then 'triad' else 'duo' end, true)
    returning id into v_match;
  insert into public.liga_seats (event_id, match_id, position, entry_id)
    select p_event_id, v_match, f.ord, f.id from unnest(v_field) with ordinality f(id, ord);
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'liga_start_final');
end;
$$;
revoke all on function public.liga_start_final(uuid, uuid, uuid, uuid[], jsonb) from public, anon;
grant execute on function public.liga_start_final(uuid, uuid, uuid, uuid[], jsonb) to authenticated;

-- Confirms the Final. The event ends (ended_via 'concluded', the same value Throwdown's Final stamps): ended is one-way, a
-- correction after the fact is logged in liga_match_reopens.
create or replace function public.liga_confirm_final(
  p_operation_id uuid, p_org_id uuid, p_match_id uuid, p_expected_placements uuid[] default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event uuid;
begin
  v_event := app.liga_guard_match('liga_confirm_final', p_org_id, p_match_id);
  perform pg_advisory_xact_lock(hashtext('liga:' || v_event::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return;
  end if;
  perform app.liga_confirm_internal(p_match_id, p_expected_placements, true);
  update public.events e set ended_at = now(), ended_by = auth.uid(), ended_via = 'concluded'
   where e.id = v_event and e.ended_at is null;
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'liga_confirm_final');
end;
$$;
revoke all on function public.liga_confirm_final(uuid, uuid, uuid, uuid[]) from public, anon;
grant execute on function public.liga_confirm_final(uuid, uuid, uuid, uuid[]) to authenticated;

-- Removes the Final, its votes and its tie settlement (the cut is judged again from the table), so a regular match can be
-- reopened. Logged. The event stays ended (one-way).
create or replace function public.liga_undo_final(p_operation_id uuid, p_org_id uuid, p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  m     public.liga_matches;
  v_res jsonb;
begin
  perform app.liga_guard('liga_undo_final', p_org_id, p_event_id);
  perform pg_advisory_xact_lock(hashtext('liga:' || p_event_id::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return;
  end if;
  select * into m from public.liga_matches x where x.event_id = p_event_id and x.is_final;
  if not found then
    insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'liga_undo_final');
    return;
  end if;
  v_res := case when m.confirmed_at is not null then app.liga_resolve(m.id) end;
  insert into public.liga_match_reopens (event_id, match_id, action, round, match_position, match_type, previous_kind,
                                         previous_winner_entry_id, previous_confirmed_at, reopened_by)
    values (p_event_id, m.id, 'undo_final', 0, m.position, m.type, v_res ->> 'kind',
            (v_res -> 'placements' ->> 0)::uuid, m.confirmed_at, auth.uid());
  delete from public.liga_tie_settlements t where t.event_id = p_event_id;
  delete from public.liga_matches x where x.id = m.id;
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'liga_undo_final');
end;
$$;
revoke all on function public.liga_undo_final(uuid, uuid, uuid) from public, anon;
grant execute on function public.liga_undo_final(uuid, uuid, uuid) to authenticated;
