-- Seduh Score Next · Throwdown: confirming the Final ends the event (owner decision, 2026-12-17).
--
-- Why: only finish_event (the organiser's Finish button) and resolve_stage (Cup Taster, BTC) ever set events.ended_at.
-- Throwdown never did, so the tier auto-publish (archive_tick, 24 h after ended_at) never ran for a Throwdown event
-- until the organiser pressed Finish by hand.
--
-- What: an AFTER trigger on td_matches. When a match becomes decided (every path: votes, scoresheets, walkover, solo,
-- redemption groups all set confirmed_at) and the event is finished, the event is stamped ended (ended_via 'concluded',
-- the same value Cup Taster's automatic end uses). "Finished" is the rule app.td_advance already uses for a champion:
--   * no match of the event is still open (so the 3rd place match, when it exists, is decided too), and
--   * the latest main or redemption round is a main round with exactly one winner (the Final, two or three way alike).
-- Already ended events are untouched (first who/when stays). An undo (td_reopen_match) does NOT clear ended_at: ended
-- is one-way by design (D-G20); the correction is logged in td_match_reopens and the corrected Final ends nothing new.
-- Published results are not rewritten by the database (the payload is built by the organiser's screen): after a
-- correction the organiser presses "Update published results", as the undo confirm already says.
--
-- rollback:
--   drop trigger if exists trg_td_matches_final_ends_event on public.td_matches;
--   drop function if exists app.td_end_event_when_finished();

create or replace function app.td_end_event_when_finished()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event  uuid;
  v_round  public.td_rounds;
  v_winners int;
begin
  select r.event_id into v_event from public.td_rounds r where r.id = new.round_id;
  if v_event is null then
    return null;
  end if;
  -- nothing to do for an event that has already ended
  if exists (select 1 from public.events e where e.id = v_event and e.ended_at is not null) then
    return null;
  end if;
  -- every match decided, the 3rd place match included
  if exists (select 1 from public.td_matches m join public.td_rounds r on r.id = m.round_id
              where r.event_id = v_event and m.confirmed_at is null) then
    return null;
  end if;
  select * into v_round from public.td_rounds
   where event_id = v_event and phase in ('main', 'redemption')
   order by position desc limit 1;
  if not found or v_round.phase <> 'main' then
    return null;
  end if;
  select count(*) into v_winners
    from public.td_matches m join public.td_match_results x on x.match_id = m.id
   where m.round_id = v_round.id and x.winner_slot_id is not null;
  if v_winners <> 1 then
    return null;
  end if;
  update public.events
     set ended_at = now(), ended_by = auth.uid(), ended_via = 'concluded'
   where id = v_event and ended_at is null;
  return null;
end;
$$;
revoke all on function app.td_end_event_when_finished() from public, anon, authenticated, service_role;

create trigger trg_td_matches_final_ends_event
  after update of confirmed_at on public.td_matches
  for each row
  when (new.confirmed_at is not null and old.confirmed_at is null)
  execute function app.td_end_event_when_finished();
