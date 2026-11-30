-- Throwdown: the solo round module (bye style), migration 20261205100000, owner decisions 2026-11-30.
-- Proves, as the REAL roles through RLS and the SECURITY DEFINER functions:
--   * with the module on, the odd seat is a SOLO match (one brewer, no opponent) that waits for the organiser, not a bye:
--     the next round is not made until it is decided; with the module off the seat is still a decided bye;
--   * a solo match takes no vote, no score sheet, no walkover and no match confirm;
--   * td_confirm_solo 'advanced' sends the brewer on (td_match_results names their slot) and the 3rd place match is skipped
--     (no semi-final loser), exactly as a bye skips it;
--   * 'failed' needs the module's elimination and one of the event's OWN reasons (matched ignoring case, stored as the
--     list spells it); a failed brewer has no winner slot and is left out of the next round (down to the champion);
--   * a brewer who failed joins the redemption pool only when the module says revive_failed;
--   * a replayed operation does nothing; a decided match is a quiet no-op; a non-member gets "event not found";
--   * undoing a solo result puts it back to open (outcome and reason cleared) and records it with kind 'solo';
--   * the module's stored shape: elimination off keeps no reasons, reasons are tidied, repeats and extras are dropped, an
--     eliminating setup with no reason is refused; the column constraints refuse a half-written solo result.
begin;
select plan(77);

create schema t099;
grant usage on schema t099 to anon, authenticated;

create function t099.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00099' || lpad(n::text, 7, '0'))::uuid
$$;
-- the nth competitor of event ev
create function t099.e(ev int, n int) returns uuid language sql immutable as $$ select t099.u(ev * 100 + n) $$;

create function t099.as_user(uid uuid, stmt text) returns text language plpgsql as $$
declare res text; h text; m text;
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', uid)::text, true);
  perform set_config('request.jwt.claim.sub', uid::text, true);
  begin
    execute stmt;
    res := 'ok';
  exception when others then
    get stacked diagnostics h = pg_exception_hint, m = message_text;
    res := sqlstate || '|' || coalesce(h, '') || '|' || m;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return res;
end $$;

create function t099.try(stmt text) returns text language plpgsql as $$
declare h text;
begin
  execute stmt;
  return 'ok';
exception when others then
  get stacked diagnostics h = pg_exception_hint;
  return sqlstate || '|' || coalesce(h, '');
end $$;

create function t099.contains(res text, pat text, descr text) returns text language sql as $$
  select ok(res like pat, descr) || case when res like pat then '' else E'\n# got: ' || res end
$$;

-- user 1 = organiser of org 100; user 2 = organiser of org 200 (a non-member of org 100)
insert into auth.users (id, email) values
  (t099.u(1), 't099-a@test.seduh-next'), (t099.u(2), 't099-b@test.seduh-next');
insert into orgs (id, name, slug) values (t099.u(100), 'T099 A', 't099-a'), (t099.u(200), 'T099 B', 't099-b');
insert into org_members (org_id, user_id, role) values
  (t099.u(100), t099.u(1), 'owner'), (t099.u(200), t099.u(2), 'owner');
-- 400 solo, always advances (3 brewers) | 410 solo with elimination (3) | 420 true bye (3) | 430 and 431 redemption (11 each)
-- 440 module shape | 450 undo of a solo result (3)
insert into events (id, org_id, format, name) values
  (t099.u(400), t099.u(100), 'throwdown', 'Solo advances'),
  (t099.u(410), t099.u(100), 'throwdown', 'Solo eliminates'),
  (t099.u(420), t099.u(100), 'throwdown', 'True bye'),
  (t099.u(430), t099.u(100), 'throwdown', 'Failed stays out'),
  (t099.u(431), t099.u(100), 'throwdown', 'Failed revived'),
  (t099.u(440), t099.u(100), 'throwdown', 'Module shape'),
  (t099.u(450), t099.u(100), 'throwdown', 'Undo a solo');
insert into event_entries (id, event_id, display_name)
select t099.e(e.ev, n), t099.u(e.ev), 'P' || n
  from (values (400, 3), (410, 3), (420, 3), (430, 11), (431, 11), (450, 3)) e(ev, cnt), generate_series(1, 11) n
 where n <= e.cnt;

create function t099.m(ev int, rnd int, mpos int) returns uuid language sql stable as $$
  select m.id from public.td_rounds r join public.td_matches m on m.round_id = r.id and m.position = mpos
   where r.event_id = t099.u(ev) and r.position = rnd
$$;
create function t099.s(ev int, rnd int, mpos int, spos int) returns uuid language sql stable as $$
  select s.id from public.td_slots s where s.match_id = t099.m(ev, rnd, mpos) and s.position = spos
$$;
create function t099.winner(ev int, rnd int, mpos int) returns text language sql stable as $$
  select e.display_name from public.td_match_results x
    join public.td_slots s on s.id = x.winner_slot_id join public.event_entries e on e.id = s.entry_id
   where x.match_id = t099.m(ev, rnd, mpos)
$$;
create function t099.rounds(ev int) returns text language sql stable as $$
  select coalesce(string_agg(r.position || ':' || r.phase || ':' || (select count(*) from public.td_matches m where m.round_id = r.id),
                             ' ' order by r.position), 'none')
    from public.td_rounds r where r.event_id = t099.u(ev)
$$;
create function t099.settings(ev int, modules text default '{}') returns text language sql as $$
  select t099.as_user(t099.u(1), format('select public.td_save_settings(%L, %L, 3, true, ''random'', %L)', t099.u(100), t099.u(ev), modules))
$$;
-- pairs are consecutive numbers of nums; a 0 is an empty seat (the odd brewer)
create function t099.start(ev int, nums int[]) returns text language sql as $$
  select t099.as_user(t099.u(1), format('select public.td_start_event(gen_random_uuid(), %L, %L, ''random'', %L, %s, %L)',
    t099.u(100), t099.u(ev), 'seed-' || ev, array_length(nums, 1),
    (select jsonb_agg(jsonb_build_array(t099.e(ev, nums[i]), case when nums[i + 1] = 0 then null else t099.e(ev, nums[i + 1]) end))
       from generate_series(1, array_length(nums, 1), 2) i)))
$$;
create function t099.tap(ev int, rnd int, mpos int, spos int, n int) returns text language plpgsql as $$
declare i int; r text;
begin
  for i in 1 .. n loop
    r := t099.as_user(t099.u(1), format('select public.td_cast_vote(gen_random_uuid(), %L, %L, %L)', t099.u(100), t099.m(ev, rnd, mpos), t099.s(ev, rnd, mpos, spos)));
    if r <> 'ok' then return r; end if;
  end loop;
  return 'ok';
end $$;
-- the match is won 2-1 by slot `spos` (3 judges)
create function t099.decide(ev int, rnd int, mpos int, spos int) returns text language plpgsql as $$
declare r text;
begin
  r := t099.tap(ev, rnd, mpos, spos, 2); if r <> 'ok' then return r; end if;
  r := t099.tap(ev, rnd, mpos, 3 - spos, 1); if r <> 'ok' then return r; end if;
  return t099.as_user(t099.u(1), format('select public.td_confirm_match(gen_random_uuid(), %L, %L)', t099.u(100), t099.m(ev, rnd, mpos)));
end $$;
create function t099.solo(ev int, rnd int, mpos int, outcome text, reason text default null, op uuid default gen_random_uuid(), who int default 1)
returns text language sql as $$
  select t099.as_user(t099.u(who), format('select public.td_confirm_solo(%L, %L, %L, %L, %L)', op, t099.u(100), t099.m(ev, rnd, mpos), outcome, reason))
$$;
create function t099.reopen(ev int, rnd int, mpos int) returns text language sql as $$
  select t099.as_user(t099.u(1), format('select public.td_reopen_match(gen_random_uuid(), %L, %L)', t099.u(100), t099.m(ev, rnd, mpos)))
$$;
create function t099.state(ev int, rnd int, mpos int) returns text language sql stable as $$
  select coalesce(result_kind, 'open') || '/' || solo || '/' || coalesce(solo_outcome, '-') || '/' || coalesce(solo_reason, '-')
    from public.td_matches where id = t099.m(ev, rnd, mpos)
$$;
create function t099.mods(ev int) returns text language sql stable as $$
  select coalesce(modules::text, 'none') from public.td_settings where event_id = t099.u(ev)
$$;

-- ============ 420: the module off is today's bye ============
select is(t099.settings(420), 'ok', 'event 420 set up with no modules');
select is(t099.start(420, array[1,2,3,0]), 'ok', 'event 420 starts: P1 v P2 and P3 alone');
select is(t099.state(420, 1, 2), 'bye/false/-/-', 'with the module off the odd seat is a decided bye, as before');

-- ============ 400: a solo round that always advances ============
select is(t099.settings(400, '{"solo_round": {"elimination": false}}'), 'ok', 'event 400 set up with the solo round module (no elimination)');
select is(t099.mods(400), '{"solo_round": {"reasons": [], "elimination": false, "revive_failed": false}}', 'its settings are stored in the one shape');
select is(t099.start(400, array[1,2,3,0]), 'ok', 'event 400 starts: P1 v P2 and P3 alone');
select is(t099.state(400, 1, 2), 'open/true/-/-', 'the odd seat is a solo match, open until the organiser decides it');
select is((select count(*)::int from td_slots where match_id = t099.m(400, 1, 2) and entry_id is not null), 1, '...with one brewer and no opponent');
select t099.contains(t099.tap(400, 1, 2, 1, 1), '23001|td_match_solo|%', 'a judge cannot vote in a solo match');
select t099.contains(t099.as_user(t099.u(1), format('select public.td_record_walkover(gen_random_uuid(), %L, %L, %L)', t099.u(100), t099.m(400, 1, 2), t099.s(400, 1, 2, 1))),
  '%td_match_not_ready%', 'a solo match takes no walkover');
select t099.contains(t099.as_user(t099.u(1), format('select public.td_confirm_match(gen_random_uuid(), %L, %L)', t099.u(100), t099.m(400, 1, 2))),
  '%td_match_not_ready%', 'and no match confirm');
select is(t099.try(format('insert into td_score_sheets (event_id, match_id, slot_id, judge_seat, cup, line_key, points) values (%L, %L, %L, 1, 1, %L, 5)',
  t099.u(400), t099.m(400, 1, 2), t099.s(400, 1, 2, 1), 'x')), '23001|td_match_solo', 'and no score sheet');
select t099.contains(t099.solo(400, 1, 1, 'advanced'), '%td_match_not_solo%', 'td_confirm_solo refuses a match that is not a solo round');
select is(t099.decide(400, 1, 1, 1), 'ok', 'P1 beats P2');
select is(t099.rounds(400), '1:main:2', 'the next round is NOT made while the solo match is open');
select t099.contains(t099.solo(400, 1, 2, 'failed', 'Over time'), '%td_solo_elimination_off%', 'a failure is refused when the event does not eliminate');
select t099.contains(t099.solo(400, 1, 2, 'maybe'), '%td_solo_outcome_invalid%', 'an outcome must be advanced or failed');
select t099.contains(t099.solo(400, 1, 2, 'advanced', 'Over time'), '%td_solo_reason_invalid%', 'a brewer who goes through has no reason');
select t099.contains(t099.solo(400, 1, 2, 'advanced', who => 2), '%event not found%', 'a non-member gets the standard answer');
select is(t099.state(400, 1, 2), 'open/true/-/-', '...and the match is unchanged');
create table t099.op400 as select gen_random_uuid() as id;
select is(t099.solo(400, 1, 2, 'advanced', null, (select id from t099.op400)), 'ok', 'the organiser sends P3 through');
select is(t099.state(400, 1, 2), 'solo/true/advanced/-', 'the match is decided as a solo round that advanced');
select is(t099.winner(400, 1, 2), 'P3', 'td_match_results names P3 the winner');
select is(t099.rounds(400), '1:main:2 2:main:1', 'the Final is made, and no 3rd place match (a solo round leaves no semi-final loser)');
select is((select string_agg(e.display_name, ' v ' order by s.position) from td_slots s join event_entries e on e.id = s.entry_id
            where s.match_id = t099.m(400, 2, 1)), 'P1 v P3', 'the Final is P1 v P3');
select is(t099.solo(400, 1, 2, 'advanced', null, (select id from t099.op400)), 'ok', 'a replayed operation does nothing');
select is(t099.solo(400, 1, 2, 'advanced'), 'ok', 'deciding a decided match again is a quiet no-op');
select is(t099.rounds(400), '1:main:2 2:main:1', '...and nothing was added');

-- ============ 410: a solo round with elimination ============
select t099.contains(t099.settings(410, '{"solo_round": {"elimination": true, "reasons": []}}'), '%td_solo_invalid%', 'an eliminating setup with no reason is refused');
select is(t099.settings(410, '{"solo_round": {"elimination": true, "reasons": ["  Over   time ", "over TIME", "Wrong artwork"], "revive_failed": false}}'), 'ok', 'event 410 set up with two reasons (one typed twice, untidily)');
select is(t099.mods(410), '{"solo_round": {"reasons": ["Over time", "Wrong artwork"], "elimination": true, "revive_failed": false}}', 'the reasons are tidied and the repeat dropped');
select is(t099.start(410, array[1,2,3,0]), 'ok', 'event 410 starts: P1 v P2 and P3 alone');
select is(t099.decide(410, 1, 1, 1), 'ok', 'P1 beats P2');
select t099.contains(t099.solo(410, 1, 2, 'failed', 'Spilled the milk'), '%td_solo_reason_invalid%', 'a reason that is not on the event''s list is refused');
select t099.contains(t099.solo(410, 1, 2, 'failed'), '%td_solo_reason_invalid%', 'and a failure needs a reason');
select is(t099.state(410, 1, 2), 'open/true/-/-', '...and the match is still open');
select is(t099.solo(410, 1, 2, 'failed', 'over time'), 'ok', 'the organiser marks P3 as over time (any case)');
select is(t099.state(410, 1, 2), 'solo/true/failed/Over time', 'it is stored as the event spells it');
select is((select count(*)::int from td_match_results where match_id = t099.m(410, 1, 2) and winner_slot_id is not null), 0, 'a failed solo match has no winner');
select is(t099.rounds(410), '1:main:2', 'P1 is the only brewer left: no further round, P1 is the champion');
select is(t099.try(format('update td_matches set solo_outcome = ''failed'' where id = %L', t099.m(410, 1, 1))), '23514|', 'the table refuses an outcome on a match that is not a solo result');
select is(t099.try(format('update td_matches set result_kind = ''solo'', confirmed_at = now(), solo_outcome = ''failed'' where id = %L', t099.m(410, 1, 1))), '23514|', 'a failure with no reason is refused by the table');
select is(t099.try(format('update td_matches set result_kind = ''votes'', confirmed_at = now() where id = %L', t099.m(410, 1, 2))), '23514|', 'a solo match cannot be given a vote result');

-- ============ 430 / 431: a failed brewer and redemption ============
select is(t099.settings(430, '{"solo_round": {"elimination": true, "reasons": ["Over time"]}, "redemption": {"group_size": 2, "cap": 0, "feed": [1]}}'), 'ok', 'event 430 set up: solo with elimination, a failed brewer is NOT revived, redemption after round 1');
select is(t099.settings(431, '{"solo_round": {"elimination": true, "reasons": ["Over time"], "revive_failed": true}, "redemption": {"group_size": 2, "cap": 0, "feed": [1]}}'), 'ok', 'event 431 set up the same but a failed brewer CAN come back');
select is(t099.start(430, array[1,2,3,4,5,6,7,8,9,10,11,0]), 'ok', 'event 430 starts: 5 matches and P11 alone');
select is(t099.start(431, array[1,2,3,4,5,6,7,8,9,10,11,0]), 'ok', 'event 431 starts the same');
select is((select string_agg(t099.decide(430, 1, i, 1), ',' order by i) from generate_series(1, 5) i), 'ok,ok,ok,ok,ok', 'P1, P3, P5, P7 and P9 win the real matches of 430');
select is((select string_agg(t099.decide(431, 1, i, 1), ',' order by i) from generate_series(1, 5) i), 'ok,ok,ok,ok,ok', '...and of 431');
select is(t099.rounds(430), '1:main:6', 'both wait for the solo match');
select is(t099.solo(430, 1, 6, 'failed', 'Over time'), 'ok', 'P11 fails the solo round in 430');
select is(t099.solo(431, 1, 6, 'failed', 'Over time'), 'ok', '...and in 431');
select is(t099.rounds(430), '1:main:6 2:redemption:2', '430: redemption is drawn (5 winners left)');
select is((select count(*)::int from td_slots s join td_matches m on m.id = s.match_id join td_rounds r on r.id = m.round_id
            where r.event_id = t099.u(430) and r.phase = 'redemption' and s.entry_id is not null), 5, '...from the five who lost a match; P11, who failed, is not in the pool');
select is((select count(*)::int from td_slots s join td_matches m on m.id = s.match_id join td_rounds r on r.id = m.round_id
            where r.event_id = t099.u(431) and r.phase = 'redemption' and s.entry_id is not null), 6, '431: the pool also holds P11, who failed');
select is((select count(*)::int from td_slots s join td_matches m on m.id = s.match_id join td_rounds r on r.id = m.round_id
            where r.event_id = t099.u(431) and r.phase = 'redemption' and s.entry_id = t099.e(431, 11)), 1, '...exactly once');

-- ============ 450: undoing a solo result ============
select is(t099.settings(450, '{"solo_round": {"elimination": true, "reasons": ["Over time"]}}'), 'ok', 'event 450 set up');
select is(t099.start(450, array[1,2,3,0]), 'ok', 'event 450 starts');
select is(t099.decide(450, 1, 1, 1), 'ok', 'P1 beats P2');
select is(t099.solo(450, 1, 2, 'failed', 'Over time'), 'ok', 'P3 is marked as over time (by mistake)');
select is(t099.reopen(450, 1, 2), 'ok', 'the organiser undoes it');
select is(t099.state(450, 1, 2), 'open/true/-/-', 'the solo match is open again, outcome and reason cleared');
select is((select previous_result_kind || '/' || coalesce(e.display_name, '-') from td_match_reopens r
             left join event_entries e on e.id = r.previous_winner_entry_id where r.event_id = t099.u(450)),
  'solo/-', 'the undo is recorded with kind solo and no winner');
select is(t099.solo(450, 1, 2, 'advanced'), 'ok', 'it is decided again, this time through');
select is(t099.rounds(450), '1:main:2 2:main:1', 'and the Final is made');
select is(t099.reopen(450, 1, 2), 'ok', 'a solo result can be undone while the Final has not started');
select is(t099.rounds(450), '1:main:2', 'the Final is removed with it');

-- ============ 440: the module's stored shape ============
select is(t099.settings(440, '{"solo_round": {"elimination": false, "reasons": ["Over time"], "revive_failed": true}}'), 'ok', 'a solo setup without elimination is saved');
select is(t099.mods(440), '{"solo_round": {"reasons": [], "elimination": false, "revive_failed": false}}', '...keeping no reasons and nothing to revive');
select is(t099.settings(440, '{"solo_round": false}'), 'ok', 'switching the module off is saved');
select is(t099.mods(440), '{}', '...and leaves no trace');
select is(t099.settings(440, '{"solo_round": {"elimination": true, "reasons": ["a","b","c","d","e","f","g","h","i","j"]}}'), 'ok', 'ten reasons are saved');
select is(t099.mods(440)::jsonb -> 'solo_round' -> 'reasons', '["a", "b", "c", "d", "e", "f", "g", "h"]'::jsonb, '...as the first eight');
select t099.contains(t099.settings(440, '{"solo_round": {"elimination": true, "reasons": ["this reason is much longer than forty characters in total"]}}'), '%td_solo_invalid%', 'a reason over 40 characters is refused');
select t099.contains(t099.settings(440, '{"solo_round": "yes"}'), '%td_solo_invalid%', 'a module that is not an object is refused');
select is(t099.try(format('update td_settings set modules = %L where event_id = %L', '{"solo_round": {"elimination": true}}', t099.u(440))), '23514|', 'the table refuses a hand-written shape');
select is(t099.try('select public.td_confirm_solo(gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), ''advanced'', null)'), 'P0001|', 'a solo confirm for an unknown match is "event not found"');

select * from finish();
rollback;
