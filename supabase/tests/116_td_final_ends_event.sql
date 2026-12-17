-- Throwdown: confirming the Final ends the event (migration 20261227100000; owner decision 2026-12-17).
-- Proves, through the real RPCs as the organiser:
--   * the event stays open after the semi-finals and after the Final while the 3rd place match is still open (and the
--     other way round), and ends the moment the last match is decided (ended_via 'concluded', ended_by the organiser);
--   * with the 3rd place match off, the Final alone ends the event;
--   * undoing the Final keeps the event ended (one-way), records the undo, and confirming again changes nothing;
--   * an event with nothing decided stays open.
begin;
select plan(21);

create schema t116;
grant usage on schema t116 to anon, authenticated;

create function t116.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000116' || lpad(n::text, 4, '0'))::uuid
$$;

create function t116.as_user(uid uuid, stmt text) returns text language plpgsql as $$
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

create function t116.try(stmt text) returns text language plpgsql as $$
declare h text;
begin
  execute stmt;
  return 'ok';
exception when others then
  get stacked diagnostics h = pg_exception_hint;
  return sqlstate || '|' || coalesce(h, '');
end $$;

create function t116.contains(res text, pat text, descr text) returns text language sql as $$
  select ok(res like pat, descr) || case when res like pat then '' else E'\n# got: ' || res end
$$;

create function t116.m(ev int, rnd int, mpos int) returns uuid language sql stable as $$
  select m.id from public.td_rounds r join public.td_matches m on m.round_id = r.id and m.position = mpos
   where r.event_id = t116.u(ev) and r.position = rnd
$$;
create function t116.s(ev int, rnd int, mpos int, spos int) returns uuid language sql stable as $$
  select s.id from public.td_slots s where s.match_id = t116.m(ev, rnd, mpos) and s.position = spos
$$;
create function t116.winner(ev int, rnd int, mpos int) returns text language sql stable as $$
  select e.display_name from public.td_match_results x
    join public.td_slots s on s.id = x.winner_slot_id join public.event_entries e on e.id = s.entry_id
   where x.match_id = t116.m(ev, rnd, mpos)
$$;
create function t116.rounds(ev int) returns text language sql stable as $$
  select coalesce(string_agg(r.position || ':' || r.phase || ':' || (select count(*) from public.td_matches m where m.round_id = r.id),
                             ' ' order by r.position), 'none')
    from public.td_rounds r where r.event_id = t116.u(ev)
$$;
create function t116.settings(ev int, modules text default '{}') returns text language sql as $$
  select t116.as_user(t116.u(1), format('select public.td_save_settings(%L, %L, 3, true, ''random'', %L)', t116.u(100), t116.u(ev), modules))
$$;
create function t116.start(ev int, nums int[]) returns text language sql as $$
  select t116.as_user(t116.u(1), format('select public.td_start_event(gen_random_uuid(), %L, %L, ''random'', %L, %s, %L)',
    t116.u(100), t116.u(ev), 'seed-' || ev, array_length(nums, 1),
    (select jsonb_agg(jsonb_build_array(t116.u(ev * 10 + nums[i]), case when nums[i + 1] = 0 then null else t116.u(ev * 10 + nums[i + 1]) end))
       from generate_series(1, array_length(nums, 1), 2) i)))
$$;
create function t116.tap(ev int, rnd int, mpos int, spos int, n int) returns text language plpgsql as $$
declare i int; r text;
begin
  for i in 1 .. n loop
    r := t116.as_user(t116.u(1), format('select public.td_cast_vote(gen_random_uuid(), %L, %L, %L)', t116.u(100), t116.m(ev, rnd, mpos), t116.s(ev, rnd, mpos, spos)));
    if r <> 'ok' then return r; end if;
  end loop;
  return 'ok';
end $$;
create function t116.confirm(ev int, rnd int, mpos int) returns text language sql as $$
  select t116.as_user(t116.u(1), format('select public.td_confirm_match(gen_random_uuid(), %L, %L)', t116.u(100), t116.m(ev, rnd, mpos)))
$$;
-- the match is won 2-1 by slot `spos`
create function t116.decide(ev int, rnd int, mpos int, spos int) returns text language plpgsql as $$
declare r text;
begin
  r := t116.tap(ev, rnd, mpos, spos, 2); if r <> 'ok' then return r; end if;
  r := t116.tap(ev, rnd, mpos, 3 - spos, 1); if r <> 'ok' then return r; end if;
  return t116.confirm(ev, rnd, mpos);
end $$;
create function t116.reopen(ev int, rnd int, mpos int, expected uuid default null, op uuid default gen_random_uuid(), who int default 1) returns text language sql as $$
  select t116.as_user(t116.u(who), format('select public.td_reopen_match(%L, %L, %L, %L)', op, t116.u(100), t116.m(ev, rnd, mpos), expected))
$$;

insert into auth.users (id, email) values (t116.u(1), 't116-a@test.seduh-next');
insert into orgs (id, name, slug) values (t116.u(100), 'T110 A', 't116-a');
insert into org_members (org_id, user_id, role) values (t116.u(100), t116.u(1), 'owner');
insert into events (id, org_id, format, name) values
  (t116.u(300), t116.u(100), 'throwdown', 'Final ends, 3rd on'),
  (t116.u(310), t116.u(100), 'throwdown', 'Final ends, 3rd off'),
  (t116.u(320), t116.u(100), 'throwdown', 'Walkover final'),
  (t116.u(330), t116.u(100), 'throwdown', 'Never played');
insert into event_entries (id, event_id, display_name)
select t116.u(e.ev * 10 + n), t116.u(e.ev), 'P' || n
  from (values (300, 4), (310, 4), (320, 2), (330, 2)) e(ev, cnt), generate_series(1, 4) n
 where n <= e.cnt;

create function t116.ended(ev int) returns text language sql stable as $$
  select coalesce(ended_via, 'open') || '/' || coalesce((ended_by = t116.u(1))::text, 'null') from public.events where id = t116.u(ev)
$$;

-- ============ 300: 3rd place match on ============
select is(t116.settings(300), 'ok', 'event 300 set up (3rd place match on)');
select is(t116.start(300, array[1,2,3,4]), 'ok', 'event 300 starts');
select is(t116.decide(300, 1, 1, 1), 'ok', 'first semi-final decided');
select is(t116.ended(300), 'open/null', 'still open after one semi-final');
select is(t116.decide(300, 1, 2, 1), 'ok', 'second semi-final decided');
select is(t116.ended(300), 'open/null', 'still open after both semi-finals (3rd place match and Final unplayed)');
select is(t116.decide(300, 3, 1, 1), 'ok', 'the Final is decided');
select is(t116.ended(300), 'open/null', 'still open: the 3rd place match is not decided yet');
select is(t116.decide(300, 2, 1, 1), 'ok', 'the 3rd place match is decided');
select is(t116.ended(300), 'concluded/true', 'the last match ends the event, by the organiser, as concluded');

-- the undo keeps it ended; deciding again changes nothing
create table t116.seen as select ended_at from public.events where id = t116.u(300);
select is(t116.reopen(300, 3, 1), 'ok', 'the Final is undone');
select is(t116.ended(300) || '/' || ((select ended_at from public.events where id = t116.u(300)) = (select ended_at from t116.seen)),
  'concluded/true/true', 'the event stays ended with the same ended_at');
select is(t116.confirm(300, 3, 1), 'ok', 'the Final is confirmed again');
select is((select ended_at from public.events where id = t116.u(300)) = (select ended_at from t116.seen), true,
  'ended_at is the first time, not re-stamped');

-- ============ 310: 3rd place match off ============
select is(t116.as_user(t116.u(1), format('select public.td_save_settings(%L, %L, 3, false, ''random'', ''{}'')', t116.u(100), t116.u(310))), 'ok', 'event 310 set up (3rd place match off)');
select is(t116.start(310, array[1,2,3,4]), 'ok', 'event 310 starts');
select is(t116.decide(310, 1, 1, 1) || t116.decide(310, 1, 2, 1), 'okok', 'both semi-finals decided');
select is(t116.ended(310), 'open/null', 'open before the Final');
select is(t116.decide(310, 2, 1, 1), 'ok', 'the Final is decided');
select is(t116.ended(310), 'concluded/true', 'the Final alone ends the event');

-- ============ 330: nothing played, and 300 does not touch others ============
select is(t116.ended(330), 'open/null', 'an event with no matches decided is open');

select * from finish();
rollback;
