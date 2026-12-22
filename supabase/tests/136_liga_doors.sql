-- Liga Seduh stage 2: the doors, as the REAL roles through RLS and the SECURITY DEFINER functions (the rules themselves are
-- proved against the pure module in 135; this file proves who may do what, and the order things must happen in):
--   * nobody writes a liga_* table directly; a non-member reads zero rows and every door answers "event not found" for a
--     guessed id, another organisation's event, a non-Liga event or a missing one;
--   * the draw is checked (one match per brewer per round, group sizes, nobody meets twice), stores the seed, can be redrawn
--     until the first match is decided and replays harmlessly;
--   * votes are a COUNT PER CUP: a total above the voters, a cup outside the match and a revote cup outside the pool are
--     refused; Confirm refuses unless the total is exact, the judge's pick and the revote are in, and the result is the one
--     the screen saw; every change lands in liga_vote_log; a decided match takes no more votes;
--   * a brewer who leaves (triad to duo, duo to walkover), a late arrival only between rounds;
--   * the Final: needs every match decided and the two judges named, settles a tie at the cut and records it, refuses a
--     field that is not the table's, ends the event; undo the Final before a regular match can be reopened;
--   * the plan key (Community eight brewers) and the Per-event window lock.
begin;
select plan(145);

create schema t136;
grant usage on schema t136 to anon, authenticated;

create function t136.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000136' || lpad(n::text, 4, '0'))::uuid
$$;

create function t136.as_user(uid uuid, stmt text) returns text language plpgsql as $$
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

create function t136.contains(res text, pat text, descr text) returns text language sql as $$
  select ok(res like pat, descr) || case when res like pat then '' else E'\n# got: ' || res end
$$;

create function t136.count_as(uid uuid, tbl text) returns int language plpgsql as $$
declare n int;
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', uid)::text, true);
  perform set_config('request.jwt.claim.sub', uid::text, true);
  execute format('select count(*) from public.%I', tbl) into n;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return n;
end $$;

-- user 1 organises org 100, user 2 org 200. Events: 110 the main league (8 brewers x1..x8), 111 a sweep, 112 withdrawals,
-- 113 late arrival, 120 a Cup Taster, 150 the cap, 160 a closed window, 170 a test event; 210 belongs to org 200.
insert into auth.users (id, email) values (t136.u(1), 't136-a@test.seduh-next'), (t136.u(2), 't136-b@test.seduh-next');
insert into orgs (id, name, slug) values (t136.u(100), 'T136 A', 't136-a'), (t136.u(200), 'T136 B', 't136-b');
insert into org_members (org_id, user_id, role) values (t136.u(100), t136.u(1), 'owner'), (t136.u(200), t136.u(2), 'owner');
insert into events (id, org_id, format, name) values
  (t136.u(110), t136.u(100), 'liga_seduh', 'Liga 8'),
  (t136.u(111), t136.u(100), 'liga_seduh', 'Liga sweep'),
  (t136.u(114), t136.u(100), 'liga_seduh', 'Liga no-show'),
  (t136.u(112), t136.u(100), 'liga_seduh', 'Liga withdraw'),
  (t136.u(113), t136.u(100), 'liga_seduh', 'Liga late'),
  (t136.u(120), t136.u(100), 'cup_taster', 'A Cup Taster'),
  (t136.u(150), t136.u(100), 'liga_seduh', 'Liga cap'),
  (t136.u(160), t136.u(100), 'liga_seduh', 'Liga closed'),
  (t136.u(210), t136.u(200), 'liga_seduh', 'Other org');
-- brewers: entry ids 5000 + n for event 110 (x1..x8); 6101..6103 / 6201..6203 / 6301..6304 for 111 / 112 / 113
insert into event_entries (id, event_id, display_name)
  select t136.u(5000 + n), t136.u(110), 'B' || n from generate_series(1, 8) n;
insert into event_entries (id, event_id, display_name)
  select t136.u(6100 + n), t136.u(111), 'S' || n from generate_series(1, 3) n;
insert into event_entries (id, event_id, display_name)
  select t136.u(6400 + n), t136.u(114), 'N' || n from generate_series(1, 3) n;
insert into event_entries (id, event_id, display_name)
  select t136.u(6200 + n), t136.u(112), 'W' || n from generate_series(1, 3) n;
insert into event_entries (id, event_id, display_name)
  select t136.u(6300 + n), t136.u(113), 'L' || n from generate_series(1, 4) n;
insert into event_entries (id, event_id, display_name) values (t136.u(7001), t136.u(210), 'O1'), (t136.u(7002), t136.u(160), 'C1');

create function t136.x(n int) returns uuid language sql immutable as $$ select t136.u(5000 + n) $$;

-- a door as the organiser of org 100
create function t136.door(stmt text) returns text language sql as $$ select t136.as_user(t136.u(1), stmt) $$;
create function t136.mid(ev int, rnd int, pos int) returns uuid language sql as $$
  select m.id from liga_matches m where m.event_id = t136.u(ev) and m.round = rnd and m.position = pos
$$;
create function t136.seat(m uuid, pos int) returns uuid language sql as $$
  select s.entry_id from liga_seats s where s.match_id = m and s.position = pos
$$;
create function t136.vote(m uuid, stage text, cup uuid, n int) returns text language sql as $$
  select t136.door(format('select public.liga_set_votes(gen_random_uuid(), %L, %L, %L, %L, %s)', t136.u(100), m, stage, cup, n))
$$;
create function t136.confirm(m uuid, expected uuid[] default null) returns text language sql as $$
  select t136.door(format('select public.liga_confirm_match(gen_random_uuid(), %L, %L, %L)', t136.u(100), m, expected))
$$;
create function t136.judge(m uuid, e uuid) returns text language sql as $$
  select t136.door(format('select public.liga_set_judge_vote(gen_random_uuid(), %L, %L, %L)', t136.u(100), m, e))
$$;
create function t136.placements(m uuid) returns uuid[] language sql as $$
  select array(select x::uuid from jsonb_array_elements_text(app.liga_resolve(m) -> 'placements') x)
$$;

-- ============ the plan keys, shipped dark ============
select is((select count(*)::int from app.entitlement_keys where key in ('liga_participants', 'liga_devices')), 2,
  'both Liga plan keys exist (liga_participants, liga_devices)');
select is((select enforced from app.entitlement_keys where key = 'liga_participants'), false, 'and neither is enforced yet (they ship dark)');

-- ============ the cap: liga_participants, Community 8 ============
update app.entitlement_keys set enforced = true where key = 'liga_participants';
select is(t136.door((select string_agg(format('insert into event_entries (event_id, display_name) values (%L, %L)', t136.u(150), 'C' || n), '; ')
                      from generate_series(1, 8) n)), 'ok', 'a Community Liga takes eight brewers');
select is(t136.door(format('insert into event_entries (event_id, display_name) values (%L, ''C9'')', t136.u(150))),
  '42501|entitlement_cap_reached|liga_participants|entitlement_cap_reached', 'the ninth active brewer is refused, with the Liga key in the detail');
update app.entitlement_keys set enforced = false where key = 'liga_participants';

-- ============ nobody writes a table, nobody reads another organisation's ============
select t136.contains(t136.door(format('insert into liga_matches (event_id, round, position, type) values (%L, 1, 9, ''duo'')', t136.u(110))),
  '42501%', 'an organiser cannot insert a match directly');
select t136.contains(t136.door(format('insert into liga_vote_counts (event_id, match_id, stage, cup_entry_id, votes) values (%L, %L, ''first'', %L, 1)',
                                   t136.u(110), t136.u(1), t136.x(1))), '42501%', '...nor a vote count');
select t136.contains(t136.door('update liga_settings set rounds = 3'), '42501%', '...nor update the settings');
select t136.contains(t136.door('delete from liga_vote_log'), '42501%', '...nor erase the vote log');

-- ============ a refusal for every wrong id: the one answer ============
select t136.contains(t136.as_user(t136.u(2), format('select public.liga_save_settings(%L, %L, 2, false, null, null)', t136.u(100), t136.u(110))),
  '%event not found', 'another organisation''s person (naming the real org) is told: event not found');
select t136.contains(t136.as_user(t136.u(2), format('select public.liga_save_settings(%L, %L, 2, false, null, null)', t136.u(200), t136.u(110))),
  '%event not found', '...naming their own org with the other org''s event: event not found');
select t136.contains(t136.door(format('select public.liga_save_settings(%L, %L, 2, false, null, null)', t136.u(100), t136.u(120))),
  '%event not found', 'a Cup Taster event is not a Liga: event not found');
select t136.contains(t136.door(format('select public.liga_save_settings(%L, %L, 2, false, null, null)', t136.u(100), t136.u(999))),
  '%event not found', 'a missing event: event not found');
select t136.contains(t136.door(format('select public.liga_save_settings(null, null, 2, false, null, null)')), '%event not found', 'null ids: event not found');

-- ============ setup and the draw ============
select is(t136.door(format('select public.liga_save_settings(%L, %L, 2, false, null, null)', t136.u(100), t136.u(110))), 'ok', 'the organiser saves the setup (two rounds)');
select t136.contains(t136.door(format('select public.liga_save_settings(%L, %L, 0, false, null, null)', t136.u(100), t136.u(110))),
  '%liga_rounds_invalid%', 'zero rounds is refused');
select t136.contains(t136.door(format('select public.liga_save_settings(%L, %L, 2, true, null, null)', t136.u(100), t136.u(110))),
  '%liga_devices_invalid%', 'devices switched on with no list is refused');
select is(t136.door(format('select public.liga_set_final_judges(%L, %L, ''Judge One'', ''Judge Two'', null)', t136.u(100), t136.u(110))), 'ok', 'two Final judges are named');
select is((select string_agg(slot || ':' || name, ',' order by slot) from liga_final_judges where event_id = t136.u(110)), '1:Judge One,2:Judge Two',
  'and read back as rows (slot 1 and 2)');

-- round 1: duo [1,2], triads [3,4,5] [6,7,8]; round 2: triads [1,3,6] [2,4,7], duo [5,8]
create function t136.draw_json(r2 text default null) returns jsonb language sql as $$
  select jsonb_build_array(
    jsonb_build_object('round', 1, 'groups', jsonb_build_array(
      jsonb_build_object('position', 1, 'type', 'duo', 'entry_ids', jsonb_build_array(t136.x(1), t136.x(2))),
      jsonb_build_object('position', 2, 'type', 'triad', 'entry_ids', jsonb_build_array(t136.x(3), t136.x(4), t136.x(5))),
      jsonb_build_object('position', 3, 'type', 'triad', 'entry_ids', jsonb_build_array(t136.x(6), t136.x(7), t136.x(8))))),
    jsonb_build_object('round', 2, 'groups', jsonb_build_array(
      jsonb_build_object('position', 1, 'type', 'triad', 'entry_ids', jsonb_build_array(t136.x(1), t136.x(3), t136.x(6))),
      jsonb_build_object('position', 2, 'type', 'triad', 'entry_ids', jsonb_build_array(t136.x(2), t136.x(4), t136.x(7))),
      jsonb_build_object('position', 3, 'type', 'duo', 'entry_ids', jsonb_build_array(t136.x(5), t136.x(8))))))
$$;
create function t136.start(ev int, seed text, draw jsonb) returns text language sql as $$
  select t136.door(format('select public.liga_start_event(%L, %L, %L, %L, gen_random_uuid())', t136.u(100), t136.u(ev), seed, draw))
$$;

select t136.contains(t136.start(110, 'seed-1', (t136.draw_json() #- '{1,groups,0}') || '[]'::jsonb), '%liga_draw_%',
  'a round with a missing group is refused');
select t136.contains(t136.start(110, 'seed-1', jsonb_set(jsonb_set(t136.draw_json(), '{1,groups,0,entry_ids}', jsonb_build_array(t136.x(1), t136.x(2), t136.x(6))),
    '{1,groups,1,entry_ids}', jsonb_build_array(t136.x(3), t136.x(4), t136.x(7)))),
  '%liga_draw_repeat_pair%', 'a round that makes the same two brewers meet again is refused');
select t136.contains(t136.start(110, 'seed-1', jsonb_set(t136.draw_json(), '{0,groups,0,entry_ids}', jsonb_build_array(t136.x(1), t136.u(9999)))),
  '%liga_draw_unknown_brewer%', 'a brewer who is not on the roster is refused');
select t136.contains(t136.start(110, 'seed-1', t136.draw_json() #- '{1}'), '%liga_rounds_mismatch%', 'a draw without the rounds set up is refused');
select t136.contains(t136.start(110, '', t136.draw_json()), '%liga_seed_invalid%', 'a draw records its seed');
select t136.contains(t136.start(110, 'seed-1', '"not a draw"'::jsonb), '%liga_draw_shape%', 'a draw that is not rounds of groups is refused');
select is(t136.start(110, 'seed-1', t136.draw_json()), 'ok', 'the draw is saved');
select is((select count(*)::int from liga_matches where event_id = t136.u(110)) || '/' || (select count(*)::int from liga_seats where event_id = t136.u(110))
          || '/' || (select count(*)::int from liga_brewers where event_id = t136.u(110)) || '/' || (select count(*)::int from liga_draws where event_id = t136.u(110)),
  '6/16/8/1', 'six matches, sixteen seats, eight brewers and the recorded draw');
select is((select seed || '/' || reason from liga_draws where event_id = t136.u(110)), 'seed-1/draw', 'the seed is stored');
select is(t136.count_as(t136.u(2), 'liga_matches'), 0, 'another organisation''s person reads zero matches');
select ok(t136.count_as(t136.u(1), 'liga_matches') >= 6, '...and the organiser reads them');
select is(t136.count_as(t136.u(2), 'liga_vote_counts') + t136.count_as(t136.u(2), 'liga_seats') + t136.count_as(t136.u(2), 'liga_vote_log'), 0,
  '...and zero seats, vote counts and log rows');

-- a redraw is allowed until a match is decided; a replay of the same operation changes nothing
select is(t136.door(format('select public.liga_start_event(%L, %L, ''seed-2'', %L, %L)', t136.u(100), t136.u(110), t136.draw_json(), t136.u(9001))), 'ok', 'a redraw before any match is decided is fine');
select is(t136.door(format('select public.liga_start_event(%L, %L, ''seed-3'', %L, %L)', t136.u(100), t136.u(110), t136.draw_json(), t136.u(9001))), 'ok', 'the same operation again is accepted...');
select is((select count(*)::int from liga_draws where event_id = t136.u(110)), 2, '...and records no third draw');
select is((select seed from liga_draws where event_id = t136.u(110) order by seq desc limit 1), 'seed-2', '...and the draw in force is still seed-2');

-- ============ votes are a count per cup ============
select is(t136.vote(t136.mid(110, 1, 2), 'first', t136.x(3), 4) ~ 'liga_votes_too_many', true, 'a first-stage total above the three voters is refused');
select t136.contains(t136.vote(t136.mid(110, 1, 2), 'first', t136.x(1), 1), '%liga_cup_invalid%', 'a cup that is not in the match is refused');
select t136.contains(t136.vote(t136.mid(110, 1, 2), 'second', t136.x(3), 1), '%liga_stage_invalid%', 'an unknown stage is refused');
select t136.contains(t136.vote(t136.mid(110, 1, 2), 'first', t136.x(3), -1), '%liga_votes_invalid%', 'a negative count is refused');
select t136.contains(t136.vote(t136.mid(110, 1, 2), 'revote', t136.x(3), 1), '%liga_revote_not_needed%', 'there is no revote before the first votes call for one');
select t136.contains(t136.confirm(t136.mid(110, 1, 2)), '%votes_incomplete%', 'Confirm with no votes in is refused');
select is(t136.vote(t136.mid(110, 1, 2), 'first', t136.x(3), 2), 'ok', 'cup 1 gets two votes');
select t136.contains(t136.confirm(t136.mid(110, 1, 2)), '%votes_incomplete%', 'two votes of three is still short: Confirm refuses');
select t136.contains(t136.vote(t136.mid(110, 1, 2), 'first', t136.x(4), 2), '%liga_votes_too_many%', 'a second cup cannot push the total past three');
select is(t136.vote(t136.mid(110, 1, 2), 'first', t136.x(4), 1), 'ok', 'the third vote goes to cup 2: 2-1-0');
select t136.contains(t136.confirm(t136.mid(110, 1, 2), array[t136.x(4), t136.x(3), t136.x(5)]), '%liga_result_changed%',
  'Confirm refuses when the screen saw a different result');
select is(t136.confirm(t136.mid(110, 1, 2), array[t136.x(3), t136.x(4), t136.x(5)]), 'ok', 'Confirm with the result the screen saw');
select t136.contains(t136.vote(t136.mid(110, 1, 2), 'first', t136.x(5), 1), '%liga_match_decided%', 'a decided match takes no more votes');
select is((select count(*)::int from liga_vote_log where match_id = t136.mid(110, 1, 2) and field = 'first'), 2,
  'both vote changes are in the audit log');
select is((select string_agg(entry_id::text || ':' || place || ':' || points || ':' || votes_rec, ',' order by place)
             from liga_match_results where match_id = t136.mid(110, 1, 2)),
  t136.x(3) || ':1:3:2,' || t136.x(4) || ':2:1:1,' || t136.x(5) || ':3:0:0', 'the result view: places, points and votes recorded');
select t136.contains(t136.judge(t136.mid(110, 1, 1), t136.x(1)), '%liga_judge_not_needed%', 'a judge pick where no tie needs one is refused');

-- replay: the same operation again does not undo a later change
select is(t136.door(format('select public.liga_set_votes(%L, %L, %L, ''first'', %L, 1)', t136.u(9100), t136.u(100), t136.mid(110, 1, 1), t136.x(1))), 'ok', 'a vote with an operation id');
select is(t136.vote(t136.mid(110, 1, 1), 'first', t136.x(1), 0), 'ok', '...then the count is taken back');
select is(t136.door(format('select public.liga_set_votes(%L, %L, %L, ''first'', %L, 1)', t136.u(9100), t136.u(100), t136.mid(110, 1, 1), t136.x(1))), 'ok', 'the first operation replayed...');
select is((select coalesce(sum(votes), 0)::int from liga_vote_counts where match_id = t136.mid(110, 1, 1)), 0, '...changes nothing');

-- ============ the duo, the sweep and the deadlock ============
select is(t136.vote(t136.mid(110, 1, 1), 'first', t136.x(1), 1) || t136.vote(t136.mid(110, 1, 1), 'first', t136.x(2), 1), 'okok', 'a duo goes 1-1');
select t136.contains(t136.confirm(t136.mid(110, 1, 1)), '%liga_judge_needed%', 'a level duo needs the tiebreaker judge before Confirm');
select t136.contains(t136.judge(t136.mid(110, 1, 1), t136.x(5)), '%liga_judge_pick_invalid%', 'the judge can pick only a brewer of the match');
select is(t136.judge(t136.mid(110, 1, 1), t136.x(2)), 'ok', 'the judge picks the second brewer');
select is(t136.confirm(t136.mid(110, 1, 1), array[t136.x(2), t136.x(1)]), 'ok', 'the duo is confirmed: the judge''s pick wins');
select is((select string_agg(votes_rec::text, ',' order by place) from liga_match_results where match_id = t136.mid(110, 1, 1)), '2,1', 'the judge''s pick is recorded as one more vote (2) and the other keeps 1');

-- round 1 match 3: clean 2-1-0 for x6, x7 (so the sweep gets its own event below)
select is(t136.vote(t136.mid(110, 1, 3), 'first', t136.x(6), 2) || t136.vote(t136.mid(110, 1, 3), 'first', t136.x(7), 1)
          || t136.confirm(t136.mid(110, 1, 3)), 'okokok', 'round 1, group 3: 2-1-0 and confirmed');
-- round 2 match 2: a 1-1-1 deadlock, the judge's pick, then the revote between the other two
select is(t136.vote(t136.mid(110, 2, 2), 'first', t136.x(2), 1) || t136.vote(t136.mid(110, 2, 2), 'first', t136.x(4), 1)
          || t136.vote(t136.mid(110, 2, 2), 'first', t136.x(7), 1), 'okokok', 'a deadlock: 1-1-1');
select t136.contains(t136.confirm(t136.mid(110, 2, 2)), '%liga_judge_needed%', 'Confirm waits for the judge');
select is(t136.judge(t136.mid(110, 2, 2), t136.x(2)), 'ok', 'the judge picks the first brewer');
select t136.contains(t136.confirm(t136.mid(110, 2, 2)), '%liga_revote_needed%', 'then for the revote between the other two');
select t136.contains(t136.vote(t136.mid(110, 2, 2), 'revote', t136.x(2), 1), '%liga_cup_invalid%', 'the judge''s pick is not in the revote');
select is(t136.vote(t136.mid(110, 2, 2), 'revote', t136.x(4), 2) || t136.vote(t136.mid(110, 2, 2), 'revote', t136.x(7), 1), 'okok', 'the revote: 2-1');
select is(t136.vote(t136.mid(110, 2, 2), 'first', t136.x(2), 0) || t136.vote(t136.mid(110, 2, 2), 'first', t136.x(2), 1), 'okok',
  'changing a first-stage count...');
select is((select count(*)::int from liga_vote_counts where match_id = t136.mid(110, 2, 2) and stage = 'revote')
          || '/' || coalesce((select judge_vote_entry_id::text from liga_matches where id = t136.mid(110, 2, 2)), 'none'), '0/none',
  '...clears the revote and the judge''s pick made for the old counts');
select ok((select count(*) from liga_vote_log where match_id = t136.mid(110, 2, 2) and field = 'revote' and new_value is null) = 2
          and (select count(*) from liga_vote_log where match_id = t136.mid(110, 2, 2) and field = 'tiebreak' and new_value is null) = 1,
  'and every cleared value is in the log (two revote counts and the pick)');
select is(t136.judge(t136.mid(110, 2, 2), t136.x(2)) || t136.vote(t136.mid(110, 2, 2), 'revote', t136.x(4), 2) || t136.vote(t136.mid(110, 2, 2), 'revote', t136.x(7), 1)
          || t136.confirm(t136.mid(110, 2, 2)), 'okokokok', 'the deadlock is decided again and confirmed');
select is(t136.placements(t136.mid(110, 2, 2)), array[t136.x(2), t136.x(4), t136.x(7)], 'judge''s pick first, then the revote order');

-- not every match is decided yet: no Final
select t136.contains(t136.door(format('select public.liga_start_final(gen_random_uuid(), %L, %L, null, null)', t136.u(100), t136.u(110))),
  '%liga_rounds_incomplete%', 'the Final cannot start while a match is undecided');

-- round 2 match 1 clean (x3 first, x1 second); round 2 match 3 a duo won 2-0 by x8
select is(t136.vote(t136.mid(110, 2, 1), 'first', t136.x(3), 2) || t136.vote(t136.mid(110, 2, 1), 'first', t136.x(1), 1) || t136.confirm(t136.mid(110, 2, 1))
          || t136.vote(t136.mid(110, 2, 3), 'first', t136.x(8), 2) || t136.confirm(t136.mid(110, 2, 3)), 'okokokokok', 'the other two round 2 matches are decided');

-- ============ the Final ============
-- Table: B2 and B3 six points (level), B6 and B8 three each (level on votes too), B1 2 ...
select is((select string_agg(entry_id::text || '=' || points || '/' || wins || '/' || votes || '@' || position, ' ' order by position, entry_id)
             from liga_standings where event_id = t136.u(110) and position <= 4),
  t136.x(2) || '=6/2/4@1 ' || t136.x(3) || '=6/2/4@1 ' || t136.x(6) || '=3/1/2@3 ' || t136.x(8) || '=3/1/2@3', 'the table: two level at the top and two level at the cut');
select t136.contains(t136.door(format('select public.liga_start_final(gen_random_uuid(), %L, %L, null, null)', t136.u(100), t136.u(110))),
  '%liga_settlement_invalid%', 'a tie at the cut must be settled first');
select t136.contains(t136.door(format('select public.liga_start_final(gen_random_uuid(), %L, %L, %L, %L)', t136.u(100), t136.u(110),
    array[t136.x(2), t136.x(3), t136.x(7)], jsonb_build_object('method', 'coin_toss', 'tied_entry_ids', jsonb_build_array(t136.x(6), t136.x(8)), 'through_entry_ids', jsonb_build_array(t136.x(7))))),
  '%liga_settlement_invalid%', 'someone who was not level cannot be sent through');
select t136.contains(t136.door(format('select public.liga_start_final(gen_random_uuid(), %L, %L, %L, %L)', t136.u(100), t136.u(110),
    array[t136.x(2), t136.x(3), t136.x(6)], jsonb_build_object('method', 'toss it', 'tied_entry_ids', jsonb_build_array(t136.x(6), t136.x(8)), 'through_entry_ids', jsonb_build_array(t136.x(6))))),
  '%liga_settlement_invalid%', 'an unknown way of settling is refused');
select t136.contains(t136.door(format('select public.liga_start_final(gen_random_uuid(), %L, %L, %L, %L)', t136.u(100), t136.u(110),
    array[t136.x(2), t136.x(3), t136.x(8)], jsonb_build_object('method', 'coin_toss', 'tied_entry_ids', jsonb_build_array(t136.x(6), t136.x(8)), 'through_entry_ids', jsonb_build_array(t136.x(6))))),
  '%liga_final_field_mismatch%', 'a field that is not the table''s (with the settlement''s) is refused');
select is(t136.door(format('select public.liga_start_final(gen_random_uuid(), %L, %L, %L, %L)', t136.u(100), t136.u(110),
    array[t136.x(2), t136.x(3), t136.x(6)], jsonb_build_object('method', 'coin_toss', 'tied_entry_ids', jsonb_build_array(t136.x(6), t136.x(8)), 'through_entry_ids', jsonb_build_array(t136.x(6)), 'note', 'heads'))),
  'ok', 'the tie is settled and the Final starts');
select is((select method || '/' || array_length(through_entry_ids, 1) || '/' || coalesce(note, '') from liga_tie_settlements where event_id = t136.u(110)), 'coin_toss/1/heads', 'the settlement is recorded');
select t136.contains(t136.door(format('select public.liga_reopen_match(gen_random_uuid(), %L, %L)', t136.u(100), t136.mid(110, 1, 2))), '%final_started%',
  'a regular match cannot be reopened once the Final exists');
select is(t136.vote((select id from liga_matches where event_id = t136.u(110) and is_final), 'first', t136.x(2), 5), 'ok', 'a Final cup can take all five votes (three brewers and two judges)');
select t136.contains(t136.vote((select id from liga_matches where event_id = t136.u(110) and is_final), 'first', t136.x(3), 1), '%liga_votes_too_many%', 'but never a sixth in all');
select is(t136.vote((select id from liga_matches where event_id = t136.u(110) and is_final), 'first', t136.x(2), 3)
          || t136.vote((select id from liga_matches where event_id = t136.u(110) and is_final), 'first', t136.x(3), 1), 'okok', '3-1-0: four of five votes');
select t136.contains(t136.door(format('select public.liga_confirm_final(gen_random_uuid(), %L, %L)', t136.u(100), (select id from liga_matches where event_id = t136.u(110) and is_final))),
  '%votes_incomplete%', 'the Final cannot be confirmed on four votes');
select t136.contains(t136.confirm((select id from liga_matches where event_id = t136.u(110) and is_final)), '%liga_use_confirm_final%', 'the Final has its own confirm door');
select is(t136.vote((select id from liga_matches where event_id = t136.u(110) and is_final), 'first', t136.x(3), 2), 'ok', 'the fifth vote: 3-2-0');
select is(t136.door(format('select public.liga_confirm_final(gen_random_uuid(), %L, %L)', t136.u(100), (select id from liga_matches where event_id = t136.u(110) and is_final))),
  'ok', 'the Final is confirmed');
select is((select ended_via from events where id = t136.u(110)), 'concluded', 'and the event ends');
select is(t136.door(format('select public.liga_undo_final(gen_random_uuid(), %L, %L)', t136.u(100), t136.u(110))), 'ok', 'the Final can be undone');
select is((select count(*)::int from liga_matches where event_id = t136.u(110) and is_final) || '/' || (select count(*)::int from liga_tie_settlements where event_id = t136.u(110))
          || '/' || (select count(*)::int from liga_match_reopens where event_id = t136.u(110) and action = 'undo_final'), '0/0/1', 'the Final and its settlement are gone and the undo is logged');
select is((select ended_via from events where id = t136.u(110)), 'concluded', 'the event stays ended (one way)');
select is(t136.door(format('select public.liga_reopen_match(gen_random_uuid(), %L, %L)', t136.u(100), t136.mid(110, 1, 2))), 'ok', 'now a regular match can be reopened');
select is((select (confirmed_at is null)::text from liga_matches where id = t136.mid(110, 1, 2)), 'true', '...and is open again');
select is((select count(*)::int from liga_match_reopens where event_id = t136.u(110) and action = 'reopen'), 1, 'the reopening is logged');

-- ============ a sweep: 3-0-0 then the revote orders the other two ============
select is(t136.door(format('select public.liga_save_settings(%L, %L, 1, false, null, null)', t136.u(100), t136.u(111))), 'ok', 'a three-brewer league, one round');
select is(t136.door(format('select public.liga_start_event(%L, %L, ''s'', %L, gen_random_uuid())', t136.u(100), t136.u(111),
   jsonb_build_array(jsonb_build_object('round', 1, 'groups', jsonb_build_array(jsonb_build_object('position', 1, 'type', 'triad',
     'entry_ids', jsonb_build_array(t136.u(6101), t136.u(6102), t136.u(6103)))))))), 'ok', 'drawn');
select is(t136.vote(t136.mid(111, 1, 1), 'first', t136.u(6102), 3), 'ok', 'a 3-0-0 sweep');
select t136.contains(t136.confirm(t136.mid(111, 1, 1)), '%liga_revote_needed%', 'Confirm waits for the revote');
select is(t136.vote(t136.mid(111, 1, 1), 'revote', t136.u(6103), 2) || t136.vote(t136.mid(111, 1, 1), 'revote', t136.u(6101), 1) || t136.confirm(t136.mid(111, 1, 1)),
  'okokok', 'the revote 2-1 orders the other two; confirmed');
select is((select string_agg(points || '/' || votes_rec, ' ' order by place) from liga_match_results where match_id = t136.mid(111, 1, 1)), '3/3 1/0 0/0',
  'the sweeper keeps 3 votes, the revote adds none');

-- ============ a brewer leaves ============
select is(t136.door(format('select public.liga_save_settings(%L, %L, 1, false, null, null)', t136.u(100), t136.u(112))), 'ok', 'setup for the withdrawal event');
select is(t136.door(format('select public.liga_start_event(%L, %L, ''w'', %L, gen_random_uuid())', t136.u(100), t136.u(112),
   jsonb_build_array(jsonb_build_object('round', 1, 'groups', jsonb_build_array(jsonb_build_object('position', 1, 'type', 'triad',
     'entry_ids', jsonb_build_array(t136.u(6201), t136.u(6202), t136.u(6203)))))))), 'ok', 'drawn');
select is(t136.door(format('select public.liga_withdraw_brewer(gen_random_uuid(), %L, %L, %L)', t136.u(100), t136.u(112), t136.u(6203))), 'ok', 'the third brewer leaves');
select is((select type from liga_matches where id = t136.mid(112, 1, 1)) || '/' || (select count(*) from liga_seats where match_id = t136.mid(112, 1, 1)), 'duo/2', 'their triad becomes a duo of the other two');
select t136.contains(t136.door(format('select public.liga_withdraw_brewer(gen_random_uuid(), %L, %L, %L)', t136.u(100), t136.u(112), t136.u(6203))), '%liga_already_withdrawn%', 'leaving twice is refused');
select is(t136.door(format('select public.liga_withdraw_brewer(gen_random_uuid(), %L, %L, %L)', t136.u(100), t136.u(112), t136.u(6202))), 'ok', 'a second brewer leaves');
select is((select type from liga_matches where id = t136.mid(112, 1, 1)) || '/' || t136.seat(t136.mid(112, 1, 1), 1)::text, 'walkover/' || t136.u(6201)::text,
  'the duo becomes a walkover: the brewer who stays is seat 1');
select is((select string_agg(points || '/' || votes_rec, ' ' order by place) from liga_match_results where match_id = t136.mid(112, 1, 1)), '3/0 0/0',
  'the walkover is worth 3 points and 0 votes to the brewer who stays');
select is((select withdrawn_after_round::text from liga_brewers where entry_id = t136.u(6202)), '0', 'withdrawal is recorded as after round 0');

-- ============ a late arrival: only after scoring, between rounds ============
select is(t136.door(format('select public.liga_save_settings(%L, %L, 1, false, null, null)', t136.u(100), t136.u(113))), 'ok', 'setup for the late-arrival event');
select t136.contains(t136.door(format('select public.liga_add_late_brewer(gen_random_uuid(), %L, %L, %L, 1, ''[]'')', t136.u(100), t136.u(113), t136.u(6304))),
  '%liga_use_redraw%', 'before anything is scored a late brewer is a redraw, not a late arrival'); 
select is(t136.door(format('select public.liga_save_settings(%L, %L, 2, false, null, null)', t136.u(100), t136.u(113))), 'ok', 'two rounds for the late-arrival event');
select is(t136.door(format('select public.liga_start_event(%L, %L, ''l'', %L, gen_random_uuid())', t136.u(100), t136.u(113),
   jsonb_build_array(
     jsonb_build_object('round', 1, 'groups', jsonb_build_array(
       jsonb_build_object('position', 1, 'type', 'duo', 'entry_ids', jsonb_build_array(t136.u(6301), t136.u(6302))),
       jsonb_build_object('position', 2, 'type', 'duo', 'entry_ids', jsonb_build_array(t136.u(6303), t136.u(6304))))),
     jsonb_build_object('round', 2, 'groups', jsonb_build_array(
       jsonb_build_object('position', 1, 'type', 'duo', 'entry_ids', jsonb_build_array(t136.u(6301), t136.u(6303))),
       jsonb_build_object('position', 2, 'type', 'duo', 'entry_ids', jsonb_build_array(t136.u(6302), t136.u(6304)))))))), 'ok', 'drawn: two rounds of two duos');
insert into event_entries (id, event_id, display_name) values (t136.u(6305), t136.u(113), 'L5');
create function t136.late(p_draw jsonb) returns text language sql as $$
  select t136.door(format('select public.liga_add_late_brewer(gen_random_uuid(), %L, %L, %L, 2, %L)', t136.u(100), t136.u(113), t136.u(6305), p_draw)) $$;
select is(t136.vote(t136.mid(113, 1, 1), 'first', t136.u(6301), 2) || t136.confirm(t136.mid(113, 1, 1)), 'okok', 'one round-1 match decided, the other still open');
select t136.contains(t136.late('[]'), '%liga_mid_round%', 'a late brewer is refused in the middle of a round');
select is(t136.vote(t136.mid(113, 1, 2), 'first', t136.u(6303), 2) || t136.confirm(t136.mid(113, 1, 2)), 'okok', 'round 1 finished');
select is(t136.late(jsonb_build_array(jsonb_build_object('round', 2, 'groups', jsonb_build_array(
    jsonb_build_object('position', 1, 'type', 'triad', 'entry_ids', jsonb_build_array(t136.u(6301), t136.u(6303), t136.u(6305))),
    jsonb_build_object('position', 2, 'type', 'duo', 'entry_ids', jsonb_build_array(t136.u(6302), t136.u(6304))))))), 'ok',
  'between rounds the newcomer is drawn into round 2');
select is((select string_agg(m.type || ':' || (select count(*) from liga_seats s where s.match_id = m.id), ' ' order by m.round, m.position)
             from liga_matches m where m.event_id = t136.u(113)), 'duo:2 duo:2 triad:3 duo:2', 'round 1 is untouched and round 2 is a triad and a duo');
select is((select count(*)::int from liga_brewers where event_id = t136.u(113)), 5, 'the newcomer is on the league''s list');


-- ============ one brewer did not come to a group of three (owner rule, 22 Dec) ============
select is(t136.door(format('select public.liga_save_settings(%L, %L, 1, false, null, null)', t136.u(100), t136.u(114))), 'ok', 'a three-brewer league for the no-show');
select is(t136.door(format('select public.liga_start_event(%L, %L, ''n'', %L, gen_random_uuid())', t136.u(100), t136.u(114),
   jsonb_build_array(jsonb_build_object('round', 1, 'groups', jsonb_build_array(jsonb_build_object('position', 1, 'type', 'triad',
     'entry_ids', jsonb_build_array(t136.u(6401), t136.u(6402), t136.u(6403)))))))), 'ok', 'drawn');
create function t136.absent(m uuid, e uuid, a boolean) returns text language sql as $$
  select t136.door(format('select public.liga_mark_absent(%L, %L, %L, %L, gen_random_uuid())', t136.u(100), m, e, a)) $$;
select t136.contains(t136.absent(t136.mid(114, 1, 1), t136.u(6101), true), '%liga_seat_invalid%', 'a brewer who is not in the match cannot be marked absent');
select is(t136.absent(t136.mid(114, 1, 1), t136.u(6402), true), 'ok', 'the second brewer is marked absent (all three seats stay)');
select is((select count(*)::int from liga_seats where match_id = t136.mid(114, 1, 1)), 3, 'the three seats stay');
select t136.contains(t136.absent(t136.mid(114, 1, 1), t136.u(6403), true), '%liga_absent_taken%', 'only one brewer can be absent');
select t136.contains(t136.vote(t136.mid(114, 1, 1), 'first', t136.u(6402), 1), '%liga_cup_invalid%', 'the absent brewer''s cup takes no votes');
select t136.contains(t136.vote(t136.mid(114, 1, 1), 'first', t136.u(6401), 3), '%liga_votes_too_many%', 'only two voters: a third vote is refused');
select is(t136.vote(t136.mid(114, 1, 1), 'first', t136.u(6401), 1), 'ok', 'one vote in');
select t136.contains(t136.absent(t136.mid(114, 1, 1), t136.u(6402), false), '%liga_votes_recorded%', 'once a vote is in the absence cannot be changed');
select t136.contains(t136.confirm(t136.mid(114, 1, 1)), '%votes_incomplete%', 'Confirm waits for the second vote');
select is(t136.vote(t136.mid(114, 1, 1), 'first', t136.u(6403), 1), 'ok', 'a 1-1 split');
select t136.contains(t136.confirm(t136.mid(114, 1, 1)), '%liga_judge_needed%', 'the judge settles 1-1, as in a duo');
select t136.contains(t136.door(format('select public.liga_set_judge_vote(gen_random_uuid(), %L, %L, %L)', t136.u(100), t136.mid(114, 1, 1), t136.u(6402))),
  '%liga_judge_pick_invalid%', 'the judge cannot pick the absent brewer');
select is(t136.door(format('select public.liga_set_judge_vote(gen_random_uuid(), %L, %L, %L)', t136.u(100), t136.mid(114, 1, 1), t136.u(6403))), 'ok', 'the judge picks the third brewer');
select is((select string_agg(coalesce(place::text, '-') || ':' || points || '/' || votes_rec || case when absent then 'A' else '' end, ' ' order by place nulls last, entry_id)
             from liga_match_results where match_id = t136.mid(114, 1, 1)),
  '1:3/2 2:1/1 -:0/0A', 'duo points 3 and 1 (the pick adds a vote), the absent brewer 0 and 0');
select is(t136.confirm(t136.mid(114, 1, 1), array[t136.u(6403), t136.u(6401)]), 'ok', 'Confirm takes the two present brewers'' placings');
select is((select played || '/' || points || '/' || absences from liga_standings where entry_id = t136.u(6402)), '0/0/1', 'the table counts it as missed, not played');
select is((select played || '/' || points || '/' || wins from liga_standings where entry_id = t136.u(6403)), '1/3/1', 'the others played a duo: 3 points');
select t136.contains(t136.absent(t136.mid(114, 1, 1), t136.u(6402), false), '%liga_match_decided%', 'a decided match cannot change its absence');
select t136.contains(t136.absent(t136.mid(110, 1, 1), t136.u(5001), true), '%liga_absent_not_allowed%', 'a duo is a walkover matter, not an absence');
select t136.contains(t136.door(format('select public.liga_mark_absent(%L, %L, %L, true, gen_random_uuid())', t136.u(200), t136.mid(114, 1, 1), t136.u(6401))),
  '%event not found', 'another organisation is told: event not found');

-- ============ the Per-event window lock reaches the doors ============
insert into entitlement_grants (org_id, event_id, tier, valid_from, valid_until, source)
  values (t136.u(100), t136.u(160), 'per_event', now() - interval '10 days', now() - interval '5 days', 'manual');
update app.entitlement_keys set enforced = true where key = 'event_window_lock';
select is(t136.door(format('select public.liga_save_settings(%L, %L, 2, false, null, null)', t136.u(100), t136.u(160))),
  '42501|event_window_locked||liga_save_settings: this event is closed', 'an event whose Per-event window has ended is closed to the Liga doors');
select t136.contains(t136.door(format('select public.liga_set_votes(gen_random_uuid(), %L, %L, ''first'', %L, 1)', t136.u(100), t136.mid(110, 1, 1), t136.x(1))), '%liga_match_decided%',
  'an open event is not closed by the window guard: it reaches its own rule');
update app.entitlement_keys set enforced = false where key = 'event_window_lock';

select * from finish();
rollback;
