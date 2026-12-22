-- Seduh Score Next - Liga Seduh stage 2.5: demo data for a TEST event (the same idea as Throwdown's load_td_demo)
--
--   load_liga_demo(org, event)   a league of eight made-up brewers, two rounds, every match decided: a clean match, a 3-0-0
--                                sweep with its revote, a 1-1-1 deadlock settled by the tiebreaker judge and a revote, a
--                                walkover (one brewer did not turn up) and a tie at the cut (the two level brewers who
--                                contest the last Final place), so the table, the settlement and the Final can all be tried.
--                                The Final itself is NOT started. Answers { competitors, decided, open }.
--   clear_liga_demo(org, event)  empties a Liga test event (its draw, matches, votes, settings and roster).
--
-- Both are SECURITY DEFINER (the liga_* tables take no API write): they refuse a caller who is not a member of the
-- organisation, an event that is not that organisation's, a non-Liga event (demo_wrong_format) and a REAL event
-- (demo_not_test), with the same hints as load_td_demo, and a closed Per-event window. Names are made up; no phone numbers or
-- people are created.
--
-- rollback:
--   drop function if exists public.load_liga_demo(uuid, uuid);
--   drop function if exists public.clear_liga_demo(uuid, uuid);
--   drop function if exists app.liga_demo_guard(text, uuid, uuid);
--   drop function if exists app.liga_demo_votes(uuid, int, int, text, uuid[], int[]);
--   drop function if exists app.liga_demo_entry(uuid, text);

create or replace function app.liga_demo_guard(p_fn text, p_org_id uuid, p_event_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_format  text;
  v_is_test boolean;
begin
  if p_org_id is null or p_event_id is null or not app.is_org_member(p_org_id)
     or app.org_id_for_event_internal(p_event_id) is distinct from p_org_id then
    raise exception '%: event not found', p_fn using hint = 'demo_event_not_found';
  end if;
  select e.format, e.is_test into v_format, v_is_test from public.events e where e.id = p_event_id;
  if v_format is distinct from 'liga_seduh' then
    raise exception '%: this demo is only available for Liga Seduh events', p_fn using hint = 'demo_wrong_format';
  end if;
  if v_is_test is not true then
    raise exception '%: demo data can only be loaded into a test event', p_fn using hint = 'demo_not_test';
  end if;
  if app.event_window_locked(p_event_id) then
    raise exception '%: this event is closed', p_fn using errcode = '42501', hint = 'event_window_locked';
  end if;
end;
$$;
revoke all on function app.liga_demo_guard(text, uuid, uuid) from public, anon, authenticated, service_role;

create or replace function public.clear_liga_demo(p_org_id uuid, p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.liga_demo_guard('clear_liga_demo', p_org_id, p_event_id);
  perform pg_advisory_xact_lock(hashtext('liga:' || p_event_id::text));
  delete from public.liga_vote_log l where l.event_id = p_event_id;
  delete from public.liga_match_reopens r where r.event_id = p_event_id;
  delete from public.liga_tie_settlements t where t.event_id = p_event_id;
  delete from public.liga_matches m where m.event_id = p_event_id;       -- seats and vote counts follow
  delete from public.liga_brewers b where b.event_id = p_event_id;
  delete from public.liga_draws d where d.event_id = p_event_id;
  delete from public.liga_settings s where s.event_id = p_event_id;
  delete from public.event_entries e where e.event_id = p_event_id;
  update public.events e set ended_at = null, ended_by = null, ended_via = null where e.id = p_event_id;
end;
$$;
revoke all on function public.clear_liga_demo(uuid, uuid) from public, anon;
grant execute on function public.clear_liga_demo(uuid, uuid) to authenticated, service_role;

-- One made-up brewer on the roster; returns the entry id.
create or replace function app.liga_demo_entry(p_event_id uuid, p_name text)
returns uuid
language sql
security definer
set search_path = ''
as $$
  insert into public.event_entries (event_id, display_name) values (p_event_id, p_name) returning id;
$$;
revoke all on function app.liga_demo_entry(uuid, text) from public, anon, authenticated, service_role;

-- The vote counts of one match (a round, a position): p_entries and p_counts line up; a zero is no row.
create or replace function app.liga_demo_votes(p_event_id uuid, p_round int, p_position int, p_stage text, p_entries uuid[], p_counts int[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_match uuid;
  i       int;
begin
  select m.id into v_match from public.liga_matches m
   where m.event_id = p_event_id and m.round = p_round and m.position = p_position;
  for i in 1 .. cardinality(p_entries) loop
    if p_counts[i] > 0 then
      insert into public.liga_vote_counts (event_id, match_id, stage, cup_entry_id, votes)
        values (p_event_id, v_match, p_stage, p_entries[i], p_counts[i]);
    end if;
  end loop;
end;
$$;
revoke all on function app.liga_demo_votes(uuid, int, int, text, uuid[], int[]) from public, anon, authenticated, service_role;

create or replace function public.load_liga_demo(p_org_id uuid, p_event_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  b       uuid[];
  v_names text[] := array['Alya', 'Bima', 'Citra', 'Dewi', 'Eko', 'Farah', 'Galih',
                          'Nur Aisyah Binti Muhammad Zulkarnain Abdul Rahman'];
  i       int;
  v_decided int;
begin
  perform app.liga_demo_guard('load_liga_demo', p_org_id, p_event_id);
  perform public.clear_liga_demo(p_org_id, p_event_id);

  -- eight made-up brewers (the last has a long name, to try the screens)
  b := '{}';
  for i in 1 .. cardinality(v_names) loop
    b := b || app.liga_demo_entry(p_event_id, v_names[i]);
  end loop;

  insert into public.liga_settings (event_id, rounds, final_judges)
    values (p_event_id, 2, array['Demo Judge A', 'Demo Judge B']);
  insert into public.liga_brewers (event_id, entry_id) select p_event_id, x from unnest(b) x;
  insert into public.liga_draws (event_id, seq, reason, seed, field) values (p_event_id, 1, 'draw', 'demo', b);

  -- round 1: duo [1,2], triads [3,4,5] and [6,7,8]; round 2: triads [1,3,6] and [2,4,7], a walkover [5,8] (brewer 8 did not come)
  perform app.liga_insert_groups(p_event_id, 1, jsonb_build_array(
    jsonb_build_array(
      jsonb_build_object('type', 'duo', 'brewerIds', jsonb_build_array(b[1], b[2])),
      jsonb_build_object('type', 'triad', 'brewerIds', jsonb_build_array(b[3], b[4], b[5])),
      jsonb_build_object('type', 'triad', 'brewerIds', jsonb_build_array(b[6], b[7], b[8]))),
    jsonb_build_array(
      jsonb_build_object('type', 'triad', 'brewerIds', jsonb_build_array(b[1], b[3], b[6])),
      jsonb_build_object('type', 'triad', 'brewerIds', jsonb_build_array(b[2], b[4], b[7])),
      jsonb_build_object('type', 'walkover', 'brewerIds', jsonb_build_array(b[5], b[8])))));

  -- R1 m1: a duo, 2-0 (clean)
  perform app.liga_demo_votes(p_event_id, 1, 1, 'first', array[b[1], b[2]], array[2, 0]);
  -- R1 m2: 2-1-0 (clean)
  perform app.liga_demo_votes(p_event_id, 1, 2, 'first', array[b[3], b[4], b[5]], array[2, 1, 0]);
  -- R1 m3: a 3-0-0 sweep by brewer 7, the revote puts brewer 6 ahead of brewer 8
  perform app.liga_demo_votes(p_event_id, 1, 3, 'first', array[b[6], b[7], b[8]], array[0, 3, 0]);
  perform app.liga_demo_votes(p_event_id, 1, 3, 'revote', array[b[6], b[8]], array[2, 1]);
  -- R2 m1: a 1-1-1 deadlock, the tiebreaker judge picks brewer 1, the revote puts brewer 6 ahead of brewer 3
  perform app.liga_demo_votes(p_event_id, 2, 1, 'first', array[b[1], b[3], b[6]], array[1, 1, 1]);
  update public.liga_matches m set judge_vote_entry_id = b[1] where m.event_id = p_event_id and m.round = 2 and m.position = 1;
  perform app.liga_demo_votes(p_event_id, 2, 1, 'revote', array[b[3], b[6]], array[1, 2]);
  -- R2 m2: 2-1-0 (clean)
  perform app.liga_demo_votes(p_event_id, 2, 2, 'first', array[b[2], b[4], b[7]], array[2, 1, 0]);

  -- every match decided (the walkover included); the table then has two brewers level for the last Final place
  update public.liga_matches m set confirmed_at = now() where m.event_id = p_event_id and m.type <> 'rest';
  select count(*)::int into v_decided from public.liga_matches m where m.event_id = p_event_id and m.confirmed_at is not null;

  return jsonb_build_object('competitors', cardinality(b), 'decided', v_decided, 'open',
    (select count(*)::int from public.liga_matches m where m.event_id = p_event_id and m.type <> 'rest' and m.confirmed_at is null));
end;
$$;
revoke all on function public.load_liga_demo(uuid, uuid) from public, anon;
grant execute on function public.load_liga_demo(uuid, uuid) to authenticated, service_role;
