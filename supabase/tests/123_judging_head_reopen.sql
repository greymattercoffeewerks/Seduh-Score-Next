-- Multi-device judging, head-judge reopen (migration 20270102100000). Proves, through the real functions:
--   * the finish line (app.judge_event_scored): every live seat has submitted every subject of every unit AT LEAST ONCE, and a
--     reopen does not move it (a superseded sheet still counts);
--   * the head judge's phone door reopens one seat's sheet only at the finish line OR under an unrevoked organiser grant, never
--     for a non-head pass (the same `grant_required`), never on a confirmed unit, only with a reason, once per operation id;
--   * a reopen supersedes (keeps) the old sheet, puts a locked unit back to open, seeds the judge's own answers into their draft
--     and writes one audit row naming the head judge;
--   * the organiser's grant and revoke: head only, one live grant, replay-safe, members of the event's organisation only;
--   * privileges: the new table is closed to every API role; the phone door answers only the service role.
begin;
select plan(66);

create schema t119;
grant usage on schema t119 to anon, authenticated, service_role;

create function t119.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000119' || lpad(n::text, 4, '0'))::uuid
$$;

create function t119.as_user(uid uuid, stmt text) returns text language plpgsql as $$
declare res text; h text; m text;
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', uid)::text, true);
  perform set_config('request.jwt.claim.sub', uid::text, true);
  begin
    execute stmt into res;
    res := coalesce(res, 'ok');
  exception when others then
    get stacked diagnostics h = pg_exception_hint, m = message_text;
    res := 'ERR|' || sqlstate || '|' || coalesce(h, '') || '|' || m;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return res;
end $$;

create function t119.door(stmt text) returns text language plpgsql as $$
declare res text; h text;
begin
  perform set_config('role', 'service_role', true);
  begin
    execute stmt into res;
  exception when others then
    get stacked diagnostics h = pg_exception_hint;
    res := 'ERR|' || sqlstate || '|' || coalesce(h, '');
  end;
  perform set_config('role', 'none', true);
  return res;
end $$;

create function t119.try_role(r text, stmt text) returns text language plpgsql as $$
declare res text;
begin
  perform set_config('role', r, true);
  begin
    execute stmt into res;
    res := 'ok';
  exception when others then
    res := sqlstate;
  end;
  perform set_config('role', 'none', true);
  return res;
end $$;

create function t119.th(tok text) returns text language sql immutable as $$
  select format('%L::bytea', '\x' || encode(sha256(convert_to(tok, 'UTF8')), 'hex'))
$$;
create function t119.dh(dev text) returns text language sql immutable as $$ select t119.th('device:' || dev) $$;
create function t119.tok(seat int) returns text language sql immutable as $$ select 'tok-' || seat || '-0123456789abcdefghijklmnopqrstuvwxyz' $$;

insert into auth.users (id, email) values (t119.u(1), 't119-a@test.seduh-next'), (t119.u(2), 't119-b@test.seduh-next');
insert into orgs (id, name, slug) values (t119.u(100), 'T119 A', 't119-a'), (t119.u(200), 'T119 B', 't119-b');
insert into org_members (org_id, user_id, role) values (t119.u(100), t119.u(1), 'owner'), (t119.u(200), t119.u(2), 'owner');
-- event 300 finishes by the line; event 301 is used for the grant path; event 400 belongs to the other organisation
insert into events (id, org_id, format, name) values
  (t119.u(300), t119.u(100), 'throwdown', 'Line'), (t119.u(301), t119.u(100), 'throwdown', 'Grant'), (t119.u(400), t119.u(200), 'throwdown', 'Other');

-- one sheet for every role, set up directly (the setup door is proved in 118)
insert into app.judge_event_config (event_id, org_id, definitions, role_map)
select e, t119.u(100),
  '[{"key":"sheet_v1","version":1,"cups":1,"roles":["head","sensory","technical"],"lines":[{"key":"score","label":"Score","kind":"points","min":0,"max":10,"step":1}]}]'::jsonb,
  '{"head":"sheet_v1","sensory":"sheet_v1","technical":"sheet_v1"}'::jsonb
  from (values (t119.u(300)), (t119.u(301))) v(e);

-- event 300: head (1), sensory (2), technical (3); event 301: head (1), sensory (2)
create temp table pass (event_id uuid, seat int, pass_id uuid, role text);
grant all on pass to public;
do $$
declare r record; v_id uuid; v_tok text;
begin
  for r in select * from (values (t119.u(300), 1, 'head'), (t119.u(300), 2, 'sensory'), (t119.u(300), 3, 'technical'),
                                 (t119.u(301), 1, 'head'), (t119.u(301), 2, 'sensory')) x(e, seat, role) loop
    insert into app.judge_passes (org_id, event_id, seat, role, judge_name, status, expires_at)
    values (t119.u(100), r.e, r.seat, r.role, 'Judge ' || r.seat, 'claimed', now() + interval '1 day') returning id into v_id;
    v_tok := case when r.e = t119.u(300) then t119.tok(r.seat) else t119.tok(r.seat + 10) end;
    insert into app.judge_pass_secrets (pass_id, token_hash) values (v_id, sha256(convert_to(v_tok, 'UTF8')));
    insert into app.judge_devices (pass_id, device_hash, state, approved_at)
    values (v_id, sha256(convert_to('device:p' || r.seat, 'UTF8')), 'approved', now());
    insert into pass values (r.e, r.seat, v_id, r.role);
  end loop;
end $$;

insert into app.judge_units (id, org_id, event_id, unit_kind, unit_id, title, subjects, state) values
  (t119.u(600), t119.u(100), t119.u(300), 'match', t119.u(900), 'Match 1', '[{"key":"left"},{"key":"right"}]', 'open'),
  (t119.u(601), t119.u(100), t119.u(301), 'match', t119.u(901), 'Match 2', '[{"key":"left"}]', 'open');

create function t119.submit(seat int, unit uuid, subject text, op uuid, score int, base int default 0) returns text language sql as $$
  select t119.door(format('select public.judge_door_submit(%s, %s, %L, %L, %L, %L)',
    t119.th(t119.tok(seat + base)), t119.dh('p' || seat), op, unit, subject, jsonb_build_object('score', score)))
$$;
create function t119.reopen(seat int, unit uuid, subject text, op uuid, target int, reason text, base int default 0) returns text language sql as $$
  select t119.door(format('select public.judge_door_reopen_seat(%s, %s, %L, %L, %L, %s, %L)',
    t119.th(t119.tok(seat + base)), t119.dh('p' || seat), op, unit, subject, target, reason))
$$;

-- ============ privileges ============
select is((select relrowsecurity from pg_class where oid = 'app.judge_reopen_grants'::regclass), true, 'the grants table has row-level security on');
select is((select count(*)::int from pg_policy where polrelid = 'app.judge_reopen_grants'::regclass), 0, 'and no policy, so no API role reads or writes it');
select is(t119.try_role('authenticated', 'select 1 from app.judge_reopen_grants'), '42501', 'a signed-in user cannot read the grants table');
select is(t119.try_role('anon', 'select 1 from app.judge_reopen_grants'), '42501', 'anon cannot read the grants table');
select is(t119.try_role('service_role', 'select 1 from app.judge_reopen_grants'), '42501', 'not even the service role reads it directly');
select is(t119.try_role('anon', format('select public.judge_door_reopen_seat(%s, %s, gen_random_uuid(), gen_random_uuid(), ''left'', 2, ''x'')', t119.th('a'), t119.dh('a'))), '42501', 'anon cannot call the phone door');
select is(t119.try_role('authenticated', format('select public.judge_door_reopen_seat(%s, %s, gen_random_uuid(), gen_random_uuid(), ''left'', 2, ''x'')', t119.th('a'), t119.dh('a'))), '42501', 'a signed-in user cannot call the phone door');
select is(t119.try_role('anon', 'select public.judge_grant_head_reopen(gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), null)'), '42501', 'anon cannot call the organiser grant');
select is(t119.try_role('anon', 'select public.judge_revoke_head_reopen(gen_random_uuid(), gen_random_uuid(), gen_random_uuid())'), '42501', 'anon cannot call the organiser revoke');
select is(t119.try_role('service_role', 'select public.judge_grant_head_reopen(gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), null)'), '42501', 'the service role cannot call the organiser doors either');
select is(t119.try_role('service_role', 'select app.judge_event_scored(gen_random_uuid())'), '42501', 'the finish-line helper is closed to every API role');

-- ============ the finish line ============
select is(app.judge_event_scored(t119.u(300)), false, 'nothing submitted: not scored');
select is(app.judge_event_scored(t119.u(999)), false, 'an event with no units is not scored');
select is(t119.submit(1, t119.u(600), 'left', t119.u(701), 6), '{"version": 1, "submitted": true}', 'the head judge submits the left subject');
select is(t119.submit(2, t119.u(600), 'left', t119.u(702), 7), '{"version": 1, "submitted": true}', 'the sensory judge submits the left subject');
select is(t119.submit(3, t119.u(600), 'left', t119.u(703), 8), '{"version": 1, "submitted": true}', 'the technical judge submits the left subject');
select is(app.judge_event_scored(t119.u(300)), false, 'every seat in on ONE of two subjects: still not scored');

-- ============ before the finish line, no grant ============
select is(t119.reopen(1, t119.u(600), 'left', t119.u(711), 2, 'recalibrate'), 'ERR|42501|grant_required', 'the head judge before the finish line, with no grant, is refused');
select is(t119.reopen(3, t119.u(600), 'left', t119.u(712), 2, 'recalibrate'), 'ERR|42501|grant_required', 'a technical judge is refused with the same answer');
select is(t119.reopen(1, t119.u(600), 'left', t119.u(713), 2, 'recalibrate', 20), 'ERR|28000|pass_unavailable', 'a wrong token is pass_unavailable, not a grant answer');
select is((select state from app.judge_submissions where seat = 2 and subject_key = 'left'), 'submitted', 'and nothing was reopened');

-- ============ the finish line, and who may use it ============
select is(t119.submit(1, t119.u(600), 'right', t119.u(704), 5), '{"version": 1, "submitted": true}', 'head submits the right subject');
select is(t119.submit(2, t119.u(600), 'right', t119.u(705), 5), '{"version": 1, "submitted": true}', 'sensory submits the right subject');
select is(t119.submit(3, t119.u(600), 'right', t119.u(706), 5), '{"version": 1, "submitted": true}', 'technical submits the right subject');
select is(app.judge_event_scored(t119.u(300)), true, 'every seat has submitted every subject: scored');
select is(t119.reopen(3, t119.u(600), 'left', t119.u(714), 2, 'recalibrate'), 'ERR|42501|grant_required', 'at the finish line a non-head judge still cannot reopen');
select is(t119.door(format('select public.judge_door_reopen_seat(%s, %s, gen_random_uuid(), %L, ''left'', 2, ''recalibrate'')', t119.th(t119.tok(1)), t119.dh('stranger'), t119.u(600))),
  'ERR|42501|device_not_approved', 'an unknown phone is refused even for the head judge at the finish line');
update app.judge_devices set state = 'pending', approved_at = null where pass_id = (select pass_id from pass where event_id = t119.u(300) and seat = 1);
select is(t119.reopen(1, t119.u(600), 'left', t119.u(727), 2, 'recalibrate'), 'ERR|42501|device_not_approved', 'a head judge whose phone is not approved is refused');
update app.judge_devices set state = 'approved', approved_at = now() where pass_id = (select pass_id from pass where event_id = t119.u(300) and seat = 1);
select is(t119.reopen(1, t119.u(600), 'left', t119.u(715), 2, '   '), 'ERR|22023|reason_required', 'the head judge needs a reason');
select is(t119.reopen(1, t119.u(600), 'left', t119.u(716), 2, repeat('x', 201)), 'ERR|22023|reason_required', 'a reason over 200 characters is refused');
select is(t119.reopen(1, t119.u(699), 'left', t119.u(717), 2, 'recalibrate'), 'ERR|P0001|unit_not_found', 'an unknown unit is refused');
select is(t119.reopen(1, t119.u(601), 'left', t119.u(718), 2, 'recalibrate'), 'ERR|P0001|unit_not_found', 'a unit of another event is refused');
select is(t119.reopen(1, t119.u(600), 'middle', t119.u(719), 2, 'recalibrate'), 'ERR|P0001|subject_not_found', 'a subject the unit does not have is refused');
select is(t119.reopen(1, t119.u(600), 'left', t119.u(720), 9, 'recalibrate'), 'ERR|P0001|seat_not_found', 'a seat with no judge is refused');

-- a locked unit goes back to open when its sheet is reopened
update app.judge_units set state = 'locked' where id = t119.u(600);
select is(t119.reopen(1, t119.u(600), 'left', t119.u(721), 2, 'Re-taste the left cup'), '{"ok": true}', 'the head judge reopens the sensory judge''s left sheet at the finish line');
select is((select state from app.judge_submissions where seat = 2 and subject_key = 'left' and version = 1), 'superseded', 'the old sheet is superseded, kept on record');
select is((select superseded_reason from app.judge_submissions where seat = 2 and subject_key = 'left' and version = 1), 'head: Re-taste the left cup', 'with the head judge''s reason');
select is((select state from app.judge_units where id = t119.u(600)), 'open', 'a locked unit is open again');
select is((select answers from app.judge_drafts d join pass p on p.pass_id = d.pass_id where p.event_id = t119.u(300) and p.seat = 2 and d.subject_key = 'left'),
  '{"score": 7}'::jsonb, 'the judge''s own answers are seeded into their draft');
select is((select count(*)::int from app.judge_audit where action = 'seat.reopen' and event_id = t119.u(300)), 1, 'one audit row');
select is((select detail ->> 'by_head' || '/' || (detail ->> 'head_seat') || '/' || (detail ->> 'seat') || '/' || (detail ->> 'via')
             from app.judge_audit where action = 'seat.reopen' and event_id = t119.u(300)), 'true/1/2/finish_line', 'it names the head judge, the target seat and why it was allowed');
select is((select a.pass_id = p.pass_id from app.judge_audit a, pass p where a.action = 'seat.reopen' and a.event_id = t119.u(300) and p.event_id = t119.u(300) and p.seat = 1),
  true, 'and the audit row carries the head judge''s pass');

-- the same operation again changes nothing; another seat can still be reopened (the line did not move)
select is(t119.reopen(1, t119.u(600), 'left', t119.u(721), 2, 'Re-taste the left cup'), '{"ok": true}', 'the same operation again returns the first answer');
select is((select count(*)::int from app.judge_audit where action = 'seat.reopen' and event_id = t119.u(300)), 1, 'and writes no second audit row');
select is(app.judge_event_scored(t119.u(300)), true, 'a reopen does not move the finish line');
select is(t119.reopen(1, t119.u(600), 'left', t119.u(722), 2, 'again'), 'ERR|P0001|sheet_not_found', 'a seat with no submitted sheet for the subject is refused');
select is(t119.reopen(3, t119.u(600), 'left', t119.u(721), 2, 'Re-taste the left cup'), 'ERR|42501|grant_required', 'another pass replaying the first operation id learns nothing: it is refused as itself');
select is(t119.submit(2, t119.u(600), 'left', t119.u(723), 9), '{"version": 2, "submitted": true}', 'the judge resubmits as version 2');
select is(t119.reopen(1, t119.u(600), 'right', t119.u(724), 3, 'Check the right cup'), '{"ok": true}', 'the head judge reopens another seat''s other sheet, and even their own is allowed');

-- a confirmed unit is never reopened
update app.judge_units set state = 'confirmed', confirmed_at = now() where id = t119.u(600);
select is(t119.reopen(1, t119.u(600), 'left', t119.u(725), 2, 'too late'), 'ERR|P0001|unit_confirmed', 'a confirmed unit is refused');

-- ============ the organiser grant (event 301: not at the finish line) ============
select is(app.judge_event_scored(t119.u(301)), false, 'event 301 is not scored');
select is(t119.submit(2, t119.u(601), 'left', t119.u(731), 4, 10), '{"version": 1, "submitted": true}', 'a sensory sheet exists to reopen');
select is(t119.reopen(1, t119.u(601), 'left', t119.u(732), 2, 'recalibrate', 10), 'ERR|42501|grant_required', 'the head judge is refused before the finish line');
select is(t119.as_user(t119.u(2), format('select public.judge_grant_head_reopen(%L, gen_random_uuid(), %L, null)', t119.u(100), (select pass_id from pass where event_id = t119.u(301) and seat = 1))),
  'ERR|P0001||judge_grant_head_reopen: event not found', 'a member of another organisation cannot grant');
select is(t119.as_user(t119.u(1), format('select public.judge_grant_head_reopen(%L, gen_random_uuid(), %L, null)', t119.u(100), (select pass_id from pass where event_id = t119.u(301) and seat = 2))),
  'ERR|P0001|not_head|judge_grant_head_reopen: only a head judge can be given this', 'only a head judge can be given it');
select is(t119.as_user(t119.u(1), format('select public.judge_grant_head_reopen(%L, gen_random_uuid(), %L, %L)', t119.u(100), (select pass_id from pass where event_id = t119.u(301) and seat = 1), repeat('x', 201))),
  'ERR|22023|grant_invalid|judge_grant_head_reopen: the reason is too long', 'a grant reason over 200 characters is refused');
create temp table gr (op uuid, res text);
grant all on gr to public;
insert into gr values (t119.u(741), null);
update gr set res = t119.as_user(t119.u(1), format('select public.judge_grant_head_reopen(%L, %L, %L, ''recalibration'')', t119.u(100), op, (select pass_id from pass where event_id = t119.u(301) and seat = 1)));
select is((select res like '{"grant_id": "%"}' from gr), true, 'the organiser grants the head judge the reopen');
select is(t119.as_user(t119.u(1), format('select public.judge_grant_head_reopen(%L, %L, %L, ''recalibration'')', t119.u(100), t119.u(741), (select pass_id from pass where event_id = t119.u(301) and seat = 1))),
  '{"replayed": true}', 'the same operation again is a replay');
select is(t119.as_user(t119.u(1), format('select public.judge_grant_head_reopen(%L, gen_random_uuid(), %L, null)', t119.u(100), (select pass_id from pass where event_id = t119.u(301) and seat = 1))),
  'ERR|P0001|grant_exists|judge_grant_head_reopen: this head judge already has the grant', 'a second live grant is refused');
select is(t119.reopen(1, t119.u(601), 'left', t119.u(733), 2, 'recalibrate', 10), '{"ok": true}', 'with the grant the head judge reopens before the finish line');
select is((select detail ->> 'via' from app.judge_audit where action = 'seat.reopen' and event_id = t119.u(301)), 'grant', 'and the audit row says it was the grant');

-- revoke it: refused again
select is(t119.as_user(t119.u(2), format('select public.judge_revoke_head_reopen(%L, gen_random_uuid(), %L)', t119.u(100), (select id from app.judge_reopen_grants where event_id = t119.u(301)))),
  'ERR|P0001||judge_revoke_head_reopen: event not found', 'a member of another organisation cannot revoke');
select is(t119.as_user(t119.u(1), format('select public.judge_revoke_head_reopen(%L, gen_random_uuid(), %L)', t119.u(100), (select id from app.judge_reopen_grants where event_id = t119.u(301)))),
  '{"ok": true}', 'the organiser revokes it');
select is((select count(*)::int from app.judge_audit where action in ('reopen_grant.add', 'reopen_grant.revoke') and event_id = t119.u(301)), 2, 'the grant and the revoke are both logged');
select is(t119.submit(2, t119.u(601), 'left', t119.u(734), 4, 10), '{"version": 2, "submitted": true}', 'the sensory judge submits again');
select is(t119.reopen(1, t119.u(601), 'left', t119.u(735), 2, 'recalibrate', 10), 'ERR|42501|grant_required', 'after the revoke the head judge is refused again');

select * from finish();
rollback;
