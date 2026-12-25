-- Seduh Score Next · Community podiums publish themselves for EVERY format (Cup Taster, Throwdown, BTC, Liga Seduh)
--
-- Why. The archive tick (20261101100000) publishes a Community event's podium about 24 hours after it ends, but only from a
-- snapshot the organiser's browser staged AND only while that snapshot is FRESH: no row in score_change_log after staged_at. The
-- freshness test knew Cup Taster's tables and BTC's, and nothing of Throwdown's (td_*) or Liga's (liga_*): once their browsers
-- stage a snapshot (this release adds that to the app), a Final undone AFTER staging would not be noticed and the old podium
-- would go public. "A wrong public podium is worse than a stub" (the tick's own rule 5), so the test is widened first.
--
-- What changes (create or replace only; no table, no column, no grant, no policy, no new API surface):
--   * app.archive_snapshot_is_stale(event, format, staged_at)  NEW, internal (executable by no API role). True when anything the
--       podium depends on changed after the snapshot was staged:
--         every format   score_change_log (the existing rule, unchanged: Cup Taster and BTC tables, roster edits)
--         throwdown      td_matches.confirmed_at, td_match_reopens.reopened_at, td_votes.created_at, td_score_decisions.decided_at
--         liga_seduh     liga_matches.confirmed_at, liga_match_reopens.reopened_at, liga_vote_log.changed_at,
--                        liga_vote_counts.updated_at, liga_tie_settlements.created_at
--       A stale snapshot publishes a named-only stub with last_error 'stale_snapshot', exactly as before.
--   * app.archive_process_one  as 20261230100000 (the results-only skip stays), with the one line that called the old inline
--       score_change_log test now calling the helper. Nothing else in the function is edited: test events are still skipped
--       (is_test re-read under `for share`), an existing public_results row is still never overwritten, and a removed or
--       otherwise terminal ledger row is still never revisited.
--
-- KNOWN RESIDUAL (stated): renaming a Throwdown or Liga roster entry after the snapshot was staged is not seen by the helper
-- (event_entries has no change time). The organiser's browser stages again at every dashboard open, so a rename is picked up
-- the next time they look; one that is never looked at keeps the old spelling in the podium.
--
-- rollback: create or replace function app.archive_process_one(uuid) ... as 20261230100000_results_only_hosting.sql (the inline
-- score_change_log test); then `drop function if exists app.archive_snapshot_is_stale(uuid, text, timestamptz);`

create or replace function app.archive_snapshot_is_stale(p_event_id uuid, p_format text, p_staged_at timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_staged_at is not null and (
    exists (select 1 from public.score_change_log l where l.event_id = p_event_id and l.changed_at > p_staged_at)
    or (p_format = 'throwdown' and (
         exists (select 1 from public.td_matches m where m.event_id = p_event_id and m.confirmed_at > p_staged_at)
      or exists (select 1 from public.td_match_reopens r where r.event_id = p_event_id and r.reopened_at > p_staged_at)
      or exists (select 1 from public.td_votes v where v.event_id = p_event_id and v.created_at > p_staged_at)
      or exists (select 1 from public.td_score_decisions d where d.event_id = p_event_id and d.decided_at > p_staged_at)))
    or (p_format = 'liga_seduh' and (
         exists (select 1 from public.liga_matches m where m.event_id = p_event_id and m.confirmed_at > p_staged_at)
      or exists (select 1 from public.liga_match_reopens r where r.event_id = p_event_id and r.reopened_at > p_staged_at)
      or exists (select 1 from public.liga_vote_log l where l.event_id = p_event_id and l.changed_at > p_staged_at)
      or exists (select 1 from public.liga_vote_counts c where c.event_id = p_event_id and c.updated_at > p_staged_at)
      or exists (select 1 from public.liga_tie_settlements t where t.event_id = p_event_id and t.created_at > p_staged_at))));
$$;
revoke all on function app.archive_snapshot_is_stale(uuid, text, timestamptz) from public, anon, authenticated, service_role;

create or replace function app.archive_process_one(p_event_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a        app.archive_events;
  v_e        record;
  v_pr       record;
  v_optional boolean;
  v_podium   boolean;
  v_snap     jsonb;
  v_payload  jsonb;
  v_reason   text;
  v_rows     integer;
begin
  select * into v_a from app.archive_events a where a.event_id = p_event_id and a.state = 'pending';
  if not found then
    return 'skipped';
  end if;

  -- `for share` holds the event row for the rest of this transaction, so a member cannot flip is_test between this read
  -- and the write below (is_test is member-writable): the re-check at publish time is not a stale read.
  select e.id, e.org_id, e.is_test, e.ended_at, e.format into v_e from public.events e where e.id = p_event_id for share;
  if not found then
    update app.archive_events set state = 'skipped', last_error = 'event_gone', next_try_at = null where event_id = p_event_id;
    return 'skipped';
  end if;
  -- defensive: ended_at is one-way for every API caller, so only the owner could reach this
  if v_e.ended_at is null then
    update app.archive_events set state = 'skipped', last_error = 'not_ended', next_try_at = null where event_id = p_event_id;
    return 'skipped';
  end if;
  if v_e.is_test then
    update app.archive_events set state = 'skipped', last_error = 'is_test', staged_payload = null, staged_at = null, next_try_at = null
     where event_id = p_event_id;
    return 'skipped';
  end if;

  -- a results-only event is published only through its own review (20261230100000): never as an archive stub
  if v_e.format = 'results_only' then
    update app.archive_events set state = 'skipped', last_error = 'results_only', staged_payload = null, staged_at = null, next_try_at = null
     where event_id = p_event_id;
    return 'skipped';
  end if;

  -- an organiser's own publish always wins; this is also the idempotency check (the insert below repeats it atomically)
  select pr.published_at into v_pr from public.public_results pr where pr.event_id = p_event_id;
  if found then
    update app.archive_events
       set state = 'skipped', last_error = null, staged_payload = null, staged_at = null, next_try_at = null,
           outcome_via = case when v_pr.published_at <= v_a.due_at then 'organiser_early' else 'organiser_late' end
     where event_id = p_event_id;
    return 'skipped';
  end if;

  v_optional := app.has_entitlement(v_e.org_id, 'results_archive_optional', p_event_id, v_a.due_at);
  v_podium := (not v_optional) or coalesce(v_a.listing_choice = 'list', false);

  v_reason := null;
  if v_podium then
    if v_a.staged_payload is null then
      v_reason := 'no_snapshot';
    else
      v_snap := app.archive_snapshot_payload(v_a.staged_payload);
      if v_snap is null then
        v_reason := 'invalid_snapshot';
      elsif app.archive_snapshot_is_stale(p_event_id, v_e.format, v_a.staged_at) then
        v_reason := 'stale_snapshot';
      end if;
    end if;
  end if;

  if v_podium and v_reason is null then
    v_payload := v_snap;
  else
    v_payload := app.archive_stub_payload(p_event_id);
  end if;

  -- published_by stays null: nobody signed in did this. The org name/slug stamp, the size limit, the org match and the
  -- is_test refusal are the table's own triggers and run as for any other writer.
  insert into public.public_results (org_id, event_id, payload, published_by)
  values (v_e.org_id, p_event_id, v_payload, null)
  on conflict (event_id) do nothing;
  get diagnostics v_rows = row_count;

  if v_rows = 0 then
    -- lost a race with an organiser's publish between the check above and the insert: theirs stays
    update app.archive_events
       set state = 'skipped', last_error = null, staged_payload = null, staged_at = null, next_try_at = null, outcome_via = 'organiser_late'
     where event_id = p_event_id;
    return 'skipped';
  end if;

  update app.archive_events
     set state = case when v_podium and v_reason is null then 'published' else 'stubbed' end,
         outcome_via = 'auto', last_error = v_reason, staged_payload = null, staged_at = null, next_try_at = null
   where event_id = p_event_id;
  return case when v_podium and v_reason is null then 'published' else 'stubbed' end;
end;
$$;
revoke all on function app.archive_process_one(uuid) from public, anon, authenticated, service_role;
