-- Liga Seduh: what each brewer chose to bring to a match (liga_set_brought, 20270126100000).
--   * it is a NOTE: brewer type and filter, free text, trimmed, blank clears, at most 40 characters each, never touching a vote;
--   * the same guard as every Liga door: a non-member, another organisation or a guessed id all answer "event not found";
--   * a brewer who is not in the match is refused; a replay with the same operation id changes nothing;
--   * the plan key liga_devices (Per-event and Annual) is enforced by the door once it is switched on, and a Community
--     organisation is refused with the key named; anonymous callers cannot run it at all;
--   * the old list-based door (liga_set_device) is gone.
begin;
select plan(20);

create schema t148;
grant usage on schema t148 to anon, authenticated;

create function t148.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000148' || lpad(n::text, 4, '0'))::uuid
$$;

create function t148.as_user(uid uuid, stmt text) returns text language plpgsql as $$
declare res text; h text; d text; m text;
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', uid)::text, true);
  perform set_config('request.jwt.claim.sub', uid::text, true);
  begin
    execute stmt;
    res := 'ok';
  exception when others then
    get stacked diagnostics h = pg_exception_hint, d = pg_exception_detail, m = message_text;
    res := sqlstate || '|' || coalesce(h, '') || '|' || coalesce(d, '') || '|' || m;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return res;
end $$;

create function t148.contains(res text, pat text, descr text) returns text language sql as $$
  select ok(res like pat, descr) || case when res like pat then '' else E'\n# got: ' || res end
$$;

-- user 1 organises org 100, user 2 org 200. Event 110 is a Liga with one triad (brewers 1, 2, 3) and one duo; event 120 is not a Liga.
insert into auth.users (id, email) values (t148.u(1), 't148-a@test.seduh-next'), (t148.u(2), 't148-b@test.seduh-next');
insert into orgs (id, name, slug) values (t148.u(100), 'T148 A', 't148-a'), (t148.u(200), 'T148 B', 't148-b');
insert into org_members (org_id, user_id, role) values (t148.u(100), t148.u(1), 'owner'), (t148.u(200), t148.u(2), 'owner');
insert into events (id, org_id, format, name) values
  (t148.u(110), t148.u(100), 'liga_seduh', 'Liga brought'),
  (t148.u(120), t148.u(100), 'cup_taster', 'A Cup Taster');
insert into event_entries (id, event_id, display_name) values
  (t148.u(1001), t148.u(110), 'Ana'), (t148.u(1002), t148.u(110), 'Bima'), (t148.u(1003), t148.u(110), 'Citra'),
  (t148.u(1004), t148.u(110), 'Dewi'), (t148.u(1009), t148.u(120), 'Not Liga');
insert into liga_matches (id, event_id, round, position, type) values
  (t148.u(2001), t148.u(110), 1, 1, 'triad'), (t148.u(2002), t148.u(110), 1, 2, 'duo');
insert into liga_seats (event_id, match_id, position, entry_id) values
  (t148.u(110), t148.u(2001), 1, t148.u(1001)), (t148.u(110), t148.u(2001), 2, t148.u(1002)),
  (t148.u(110), t148.u(2001), 3, t148.u(1003)), (t148.u(110), t148.u(2002), 1, t148.u(1004));

create function t148.brought(entry int, op uuid, brewer text, filt text) returns text language sql as $$
  select t148.as_user(t148.u(1), format('select public.liga_set_brought(%L, %L, %L, %L, %L, %L)',
    op, t148.u(100), t148.u(2001), t148.u(entry), brewer, filt))
$$;
create function t148.seat_now(entry int) returns text language sql as $$
  select coalesce(s.device, '-') || ' / ' || coalesce(s.filter_name, '-')
    from liga_seats s where s.match_id = t148.u(2001) and s.entry_id = t148.u(entry)
$$;

-- ============ the note ============
select is(t148.brought(1001, gen_random_uuid(), '  UFO  ', ' Abaca '), 'ok', 'a member notes what a brewer brought');
select is(t148.seat_now(1001), 'UFO / Abaca', 'it is stored trimmed');
select is(t148.seat_now(1002), '- / -', 'and only that brewer''s seat changed');
select is(t148.brought(1001, gen_random_uuid(), 'V60', ''), 'ok', 'it can change from one match to the next (and a blank filter is allowed)');
select is(t148.seat_now(1001), 'V60 / -', 'a blank clears the filter and the new brewer type stands');
select is(t148.brought(1001, gen_random_uuid(), null, null), 'ok', 'both blank clears the note');
select is(t148.seat_now(1001), '- / -', 'and nothing is left behind');

-- a replay of the same operation changes nothing
create temp table t148_op as select gen_random_uuid() as id;
select is(t148.brought(1002, (select id from t148_op), 'AeroPress', 'Paper'), 'ok', 'a note for the second brewer');
select is(t148.brought(1002, (select id from t148_op), 'Kalita', 'Wave'), 'ok', 'the same operation arriving again is accepted');
select is(t148.seat_now(1002), 'AeroPress / Paper', 'but it does nothing the second time');

-- ============ what it refuses ============
select t148.contains(t148.brought(1001, gen_random_uuid(), repeat('x', 41), null), '%liga_brought_invalid%', 'more than 40 characters is refused');
select is(t148.seat_now(1001), '- / -', 'and nothing was saved');
select t148.contains(
  t148.as_user(t148.u(1), format('select public.liga_set_brought(gen_random_uuid(), %L, %L, %L, ''UFO'', null)', t148.u(100), t148.u(2001), t148.u(1004))),
  '%liga_seat_invalid%', 'a brewer who is not in this match is refused');
select t148.contains(
  t148.as_user(t148.u(2), format('select public.liga_set_brought(gen_random_uuid(), %L, %L, %L, ''UFO'', null)', t148.u(100), t148.u(2001), t148.u(1001))),
  '%event not found', 'a non-member is told: event not found');
select t148.contains(
  t148.as_user(t148.u(2), format('select public.liga_set_brought(gen_random_uuid(), %L, %L, %L, ''UFO'', null)', t148.u(200), t148.u(2001), t148.u(1001))),
  '%event not found', 'another organisation''s own id does not reach this match either');
select is(t148.seat_now(1001), '- / -', 'and the two refused callers wrote nothing');

-- ============ the plan key ============
update app.entitlement_keys set enforced = true where key = 'liga_devices';
select is(t148.brought(1001, gen_random_uuid(), 'UFO', 'Abaca'), '42501|entitlement_required|liga_devices|entitlement_required',
  'with the key switched on, a Community organisation is refused, and the key is named');
insert into entitlement_grants (org_id, event_id, tier, valid_from, valid_until, source)
  values (t148.u(100), t148.u(110), 'per_event', now() - interval '1 day', now() + interval '10 days', 'manual');
select is(t148.brought(1001, gen_random_uuid(), 'UFO', 'Abaca'), 'ok', 'with a Per-event window it works');
update app.entitlement_keys set enforced = false where key = 'liga_devices';
-- a settings save must leave the notes alone (it used to null every brewer type not on the old device list)
select is(t148.as_user(t148.u(1), format('select public.liga_save_settings(%L, %L, 3, false, null)', t148.u(100), t148.u(110))), 'ok',
  'the organiser saves the event settings');
select is(t148.seat_now(1001), 'UFO / Abaca', 'and the notes already made are still there');

select ok(not has_function_privilege('anon', 'public.liga_set_brought(uuid, uuid, uuid, uuid, text, text)', 'execute')
  and to_regprocedure('public.liga_set_device(uuid, uuid, uuid, uuid, text)') is null,
  'anonymous callers cannot run it, and the old list-based door is gone');

select * from finish();
rollback;
