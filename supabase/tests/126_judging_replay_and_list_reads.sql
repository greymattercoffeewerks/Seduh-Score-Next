-- Multi-device judging, replay safety and two organiser reads (migration 20270109100000). Proves, through the real functions:
--   * a repeated submit operation id is the first answer only while its sheet still stands: after the head judge reopens the
--     sheet the replay is refused (`unit_not_open`), a different pass replaying it still learns nothing (`pass_unavailable`),
--     and the judge's own resubmission replays normally;
--   * judge_list_passes shows a judge's replacement phone (pending) beside the approved one, so the organiser can approve it;
--   * judge_list_passes returns the live early-access grant id (null when none), so any browser can revoke it;
--   * the list still carries no token, a stranger still gets the standard refusal, anon still cannot call it.
begin;
select plan(27);

create schema t126;
grant usage on schema t126 to anon, authenticated, service_role;

create function t126.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000126' || lpad(n::text, 4, '0'))::uuid
$$;

create function t126.as_user(uid uuid, stmt text) returns text language plpgsql as $$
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

create function t126.door(stmt text) returns text language plpgsql as $$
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

create function t126.try_role(r text, stmt text) returns text language plpgsql as $$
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

create function t126.th(tok text) returns text language sql immutable as $$
  select format('%L::bytea', '\x' || encode(sha256(convert_to(tok, 'UTF8')), 'hex'))
$$;
create function t126.dh(dev text) returns text language sql immutable as $$ select t126.th('device:' || dev) $$;
create function t126.tok(seat int) returns text language sql immutable as $$ select 'tok-' || seat || '-0123456789abcdefghijklmnopqrstuvwxyz' $$;

insert into auth.users (id, email) values (t126.u(1), 't126-a@test.seduh-next'), (t126.u(2), 't126-b@test.seduh-next');
insert into orgs (id, name, slug) values (t126.u(100), 'T126 A', 't126-a'), (t126.u(200), 'T126 B', 't126-b');
insert into org_members (org_id, user_id, role) values (t126.u(100), t126.u(1), 'owner'), (t126.u(200), t126.u(2), 'owner');
insert into events (id, org_id, format, name) values (t126.u(300), t126.u(100), 'throwdown', 'Replay');

insert into app.judge_event_config (event_id, org_id, definitions, role_map)
values (t126.u(300), t126.u(100),
  '[{"key":"sheet_v1","version":1,"cups":1,"roles":["head","sensory","technical"],"lines":[{"key":"score","label":"Score","kind":"points","min":0,"max":10,"step":1}]}]'::jsonb,
  '{"head":"sheet_v1","sensory":"sheet_v1","technical":"sheet_v1"}'::jsonb);

-- head (1), sensory (2), technical (3), every phone approved
create temp table pass (seat int, pass_id uuid);
grant all on pass to public;
do $$
declare r record; v_id uuid;
begin
  for r in select * from (values (1, 'head'), (2, 'sensory'), (3, 'technical')) x(seat, role) loop
    insert into app.judge_passes (org_id, event_id, seat, role, judge_name, status, expires_at)
    values (t126.u(100), t126.u(300), r.seat, r.role, 'Judge ' || r.seat, 'claimed', now() + interval '1 day') returning id into v_id;
    insert into app.judge_pass_secrets (pass_id, token_hash) values (v_id, sha256(convert_to(t126.tok(r.seat), 'UTF8')));
    insert into app.judge_devices (pass_id, device_hash, state, approved_at, label)
    values (v_id, sha256(convert_to('device:p' || r.seat, 'UTF8')), 'approved', now(), 'Phone ' || r.seat);
    insert into pass values (r.seat, v_id);
  end loop;
end $$;

insert into app.judge_units (id, org_id, event_id, unit_kind, unit_id, title, subjects, state)
values (t126.u(600), t126.u(100), t126.u(300), 'match', t126.u(900), 'Match 1', '[{"key":"left"}]', 'open');

create function t126.submit(seat int, op uuid, score int) returns text language sql as $$
  select t126.door(format('select public.judge_door_submit(%s, %s, %L, %L, ''left'', %L)',
    t126.th(t126.tok(seat)), t126.dh('p' || seat), op, t126.u(600), jsonb_build_object('score', score)))
$$;
create function t126.reopen(seat int, op uuid, target int) returns text language sql as $$
  select t126.door(format('select public.judge_door_reopen_seat(%s, %s, %L, %L, ''left'', %s, ''recalibrate'')',
    t126.th(t126.tok(seat)), t126.dh('p' || seat), op, t126.u(600), target))
$$;
create function t126.list(uid uuid, expr text) returns text language sql as $$
  select t126.as_user(uid, format('select %s from (select public.judge_list_passes(%L, %L) as l) q', expr, t126.u(100), t126.u(300)))
$$;

-- ============ a replayed submit after a reopen ============
select is(t126.submit(2, t126.u(702), 7), '{"version": 1, "submitted": true}', 'the sensory judge submits');
select is(t126.submit(2, t126.u(702), 7), '{"version": 1, "submitted": true}', 'a replay while the sheet stands is the first answer');
select is(t126.submit(1, t126.u(701), 6), '{"version": 1, "submitted": true}', 'the head judge submits');
select is(t126.submit(3, t126.u(703), 8), '{"version": 1, "submitted": true}', 'the technical judge submits');
select is(app.judge_event_scored(t126.u(300)), true, 'every seat is in: the finish line');
select is(t126.reopen(1, t126.u(721), 2), '{"ok": true}', 'the head judge reopens the sensory judge''s sheet');
select is(t126.submit(2, t126.u(702), 7), 'ERR|P0001|unit_not_open', 'the lost-reply retry after the reopen is refused, not reported as submitted');
select is((select count(*)::int from app.judge_submissions where operation_id = t126.u(702) and state = 'superseded'), 1, 'the old sheet stays superseded');
select is(t126.submit(3, t126.u(702), 7), 'ERR|28000|pass_unavailable', 'another pass replaying that operation id learns nothing');
select is(t126.submit(2, t126.u(723), 9), '{"version": 2, "submitted": true}', 'the judge resubmits as version 2');
select is(t126.submit(2, t126.u(723), 9), '{"version": 2, "submitted": true}', 'and that replay is the first answer');
select is(t126.submit(2, t126.u(702), 7), 'ERR|P0001|unit_not_open', 'the superseded operation is still refused');

-- ============ the replacement phone ============
select is(t126.list(t126.u(1), 'jsonb_typeof(l -> ''rows'' -> 1 -> ''pending_device_id'')'), 'null', 'no replacement phone: pending_device_id is null');
insert into app.judge_devices (id, pass_id, device_hash, state, label)
values (t126.u(800), (select pass_id from pass where seat = 2), sha256(convert_to('device:new2', 'UTF8')), 'pending', 'Phone 123456');
select is(t126.list(t126.u(1), 'l -> ''rows'' -> 1 ->> ''pending_device_label'''), 'Phone 123456', 'the replacement phone is listed with its label');
select is(t126.list(t126.u(1), '(l -> ''rows'' -> 1 ->> ''pending_device_id'')::uuid = ''' || t126.u(800) || '''::uuid'), 'true', 'and with its id');
select is(t126.list(t126.u(1), 'l -> ''rows'' -> 1 ->> ''device_state'''), 'approved', 'the approved phone is still the one listed as the device');
select is(t126.list(t126.u(1), 'jsonb_typeof(l -> ''rows'' -> 0 -> ''pending_device_id'')'), 'null', 'a seat with one phone has no pending one');
select is(t126.as_user(t126.u(1), format('select public.judge_approve_device(%L, gen_random_uuid(), %L, %L, false)', t126.u(100), (select pass_id from pass where seat = 2), t126.u(800))),
  '{"ok": true}', 'the organiser approves the replacement phone');
select is(t126.list(t126.u(1), 'jsonb_typeof(l -> ''rows'' -> 1 -> ''pending_device_id'')'), 'null', 'after approval nothing is pending');

-- ============ the early-access grant id ============
select is(t126.list(t126.u(1), 'jsonb_typeof(l -> ''rows'' -> 0 -> ''reopen_grant_id'')'), 'null', 'no grant: reopen_grant_id is null');
select is(t126.as_user(t126.u(1), format('select public.judge_grant_head_reopen(%L, gen_random_uuid(), %L, null)', t126.u(100), (select pass_id from pass where seat = 1))) like '{"grant_id": %', true, 'the organiser grants early access');
-- the grants table is closed to API roles, so the expected id is read here and spliced in, not selected inside the user's statement
select is(t126.list(t126.u(1), format('(l -> ''rows'' -> 0 ->> ''reopen_grant_id'')::uuid = %L::uuid', (select id from app.judge_reopen_grants where revoked_at is null))), 'true', 'the list returns the live grant id');
select is(t126.as_user(t126.u(1), format('select public.judge_revoke_head_reopen(%L, gen_random_uuid(), %L)', t126.u(100), (select id from app.judge_reopen_grants where revoked_at is null))),
  '{"ok": true}', 'it is revoked with that id');
select is(t126.list(t126.u(1), 'jsonb_typeof(l -> ''rows'' -> 0 -> ''reopen_grant_id'')'), 'null', 'after the revoke the id is gone');

-- ============ the same walls as before ============
select is(t126.list(t126.u(1), '(l::text ~* ''token|secret|device_hash'')'), 'false', 'the list never carries a token, secret or device hash');
select is(t126.list(t126.u(2), 'l::text'), 'ERR|P0001||judge_list_passes: event not found', 'a member of another organisation is refused as before');
select is(t126.try_role('anon', format('select public.judge_list_passes(%L, %L)', t126.u(100), t126.u(300))), '42501', 'anon cannot call it');

select * from finish();
rollback;
