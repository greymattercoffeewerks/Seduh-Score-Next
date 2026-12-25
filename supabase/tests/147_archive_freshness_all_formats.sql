-- Community podiums for every format: the archive tick's freshness rule knows Throwdown's and Liga's tables
-- (migration 20270124100000_archive_freshness_all_formats.sql; the tick itself is tested in 066).
-- Proves, with the tick called DIRECTLY:
--   * a fresh Throwdown / Liga snapshot (nothing changed after it was staged) publishes its podium, and the staged snapshot is used;
--   * a Throwdown snapshot followed by an undone result (td_match_reopens), and a Liga snapshot followed by an undone Final
--     (liga_match_reopens), is STALE: a named-only stub is published with last_error 'stale_snapshot', never the old podium;
--   * a TEST Throwdown event is skipped, never published, even with a fresh snapshot;
--   * the new helper is executable by no API role.
begin;
select plan(11);

create schema t147;
create function t147.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00001470' || lpad(n::text, 4, '0'))::uuid
$$;
create function t147.snap(fmt text) returns jsonb language sql immutable as $$
  select jsonb_build_object('format', fmt, 'eventName', 'Snapshot', 'podium', jsonb_build_array(
    jsonb_build_object('rank', 1, 'name', 'Alice', 'cafe', 'Cafe One'),
    jsonb_build_object('rank', 2, 'name', 'Bob', 'cafe', 'Cafe Two'),
    jsonb_build_object('rank', 3, 'name', 'Cleo', 'cafe', null)))
$$;

delete from events;
insert into orgs (id, name, slug) values (t147.u(100), 'T147 Community', 't147-community');
insert into events (id, org_id, format, name, event_date) values
  (t147.u(1), t147.u(100), 'throwdown',  'TD fresh',  date '2027-01-10'),
  (t147.u(2), t147.u(100), 'throwdown',  'TD undone', date '2027-01-10'),
  (t147.u(3), t147.u(100), 'liga_seduh', 'LG fresh',  date '2027-01-10'),
  (t147.u(4), t147.u(100), 'liga_seduh', 'LG undone', date '2027-01-10'),
  (t147.u(5), t147.u(100), 'throwdown',  'TD test',   date '2027-01-10');
update events set is_test = true where id = t147.u(5);
update events set ended_at = now() - interval '25 hours', ended_via = 'organiser' where id in (select t147.u(n) from generate_series(1, 5) n);

insert into app.archive_events (event_id, org_id, due_at, staged_payload, staged_at) values
  (t147.u(1), t147.u(100), now() - interval '1 hour', t147.snap('throwdown'),  now() - interval '2 hours'),
  (t147.u(2), t147.u(100), now() - interval '1 hour', t147.snap('throwdown'),  now() - interval '2 hours'),
  (t147.u(3), t147.u(100), now() - interval '1 hour', t147.snap('liga_seduh'), now() - interval '2 hours'),
  (t147.u(4), t147.u(100), now() - interval '1 hour', t147.snap('liga_seduh'), now() - interval '2 hours'),
  (t147.u(5), t147.u(100), now() - interval '1 hour', t147.snap('throwdown'),  now() - interval '2 hours');

-- the Finals were undone AFTER the snapshots were staged (match_id null: the match rows are not needed for the log)
insert into td_match_reopens (event_id, round_position, round_phase, match_position, previous_result_kind, previous_confirmed_at, reopened_at)
values (t147.u(2), 3, 'main', 1, 'votes', now() - interval '3 hours', now() - interval '1 hour');
insert into liga_match_reopens (event_id, action, round, match_position, match_type, reopened_at)
values (t147.u(4), 'undo_final', 0, 1, 'triad', now() - interval '1 hour');

select is(app.archive_snapshot_is_stale(t147.u(1), 'throwdown', now() - interval '2 hours'), false, 'throwdown, nothing changed since staging: fresh');
select is(app.archive_snapshot_is_stale(t147.u(2), 'throwdown', now() - interval '2 hours'), true, 'throwdown, a result undone since staging: stale');
select is(app.archive_snapshot_is_stale(t147.u(4), 'liga_seduh', now() - interval '2 hours'), true, 'liga, the Final undone since staging: stale');
select is(app.archive_snapshot_is_stale(t147.u(4), 'cup_taster', now() - interval '2 hours'), false, 'the format decides which tables are read');

update app.entitlement_keys set enforced = true where key = 'results_archive_optional';
select app.archive_tick(null);

select is((select payload -> 'podium' -> 0 ->> 'name' from public_results where event_id = t147.u(1)), 'Alice', 'fresh Throwdown snapshot: the podium is published');
select is((select payload ->> 'listing' from public_results where event_id = t147.u(2)), 'named_only', 'undone Throwdown result: a named-only stub, not the old podium');
select is((select last_error from app.archive_events where event_id = t147.u(2)), 'stale_snapshot', 'and the reason is recorded');
select is((select payload -> 'podium' -> 0 ->> 'name' from public_results where event_id = t147.u(3)), 'Alice', 'fresh Liga snapshot: the podium is published');
select is((select payload ->> 'listing' from public_results where event_id = t147.u(4)), 'named_only', 'undone Liga Final: a named-only stub');
select is((select count(*)::int from public_results where event_id = t147.u(5)), 0, 'a test event is never published');
select is(
  (select coalesce(string_agg(r, ','), 'none') from unnest(array['anon', 'authenticated', 'service_role']) r
    where has_function_privilege(r, 'app.archive_snapshot_is_stale(uuid, text, timestamptz)', 'execute')),
  'none', 'no API role may execute the freshness helper');

select * from finish();
rollback;
