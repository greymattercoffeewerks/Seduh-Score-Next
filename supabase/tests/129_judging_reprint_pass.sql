-- Multi-device judging, reprint a lost pass (migration 20270111100000). Proves, through the real functions:
--   * judge_reprint_pass gives the SAME pass a NEW token: the old token is refused like any unknown token, the pass's submitted
--     sheet is untouched (not superseded), and the audit shows one `pass.reprint` with no token in it;
--   * every phone of the pass is dropped, so the new QR needs a fresh claim and the organiser's approval, after which the judge
--     is back with their own submitted sheet;
--   * a replay returns no token; another seat's token is unaffected; a stranger, a revoked pass, anon and the service role are
--     refused; the stored token is only a hash.
begin;
select plan(19);

create schema t129;
grant usage on schema t129 to anon, authenticated, service_role;

create function t129.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000129' || lpad(n::text, 4, '0'))::uuid
$$;

create function t129.as_user(uid uuid, stmt text) returns text language plpgsql as $$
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

create function t129.door(stmt text) returns text language plpgsql as $$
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

create function t129.try_role(r text, stmt text) returns text language plpgsql as $$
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

create function t129.th(tok text) returns text language sql immutable as $$
  select format('%L::bytea', '\x' || encode(sha256(convert_to(tok, 'UTF8')), 'hex'))
$$;
create function t129.dh(dev text) returns text language sql immutable as $$ select t129.th('device:' || dev) $$;
create function t129.tok(seat int) returns text language sql immutable as $$ select 'tok-' || seat || '-0123456789abcdefghijklmnopqrstuvwxyz' $$;

insert into auth.users (id, email) values (t129.u(1), 't129-a@test.seduh-next'), (t129.u(2), 't129-b@test.seduh-next');
insert into orgs (id, name, slug) values (t129.u(100), 'T129 A', 't129-a'), (t129.u(200), 'T129 B', 't129-b');
insert into org_members (org_id, user_id, role) values (t129.u(100), t129.u(1), 'owner'), (t129.u(200), t129.u(2), 'owner');
insert into events (id, org_id, format, name) values (t129.u(300), t129.u(100), 'throwdown', 'Replay');

insert into app.judge_event_config (event_id, org_id, definitions, role_map)
values (t129.u(300), t129.u(100),
  '[{"key":"sheet_v1","version":1,"cups":1,"roles":["head","sensory","technical"],"lines":[{"key":"score","label":"Score","kind":"points","min":0,"max":10,"step":1}]}]'::jsonb,
  '{"head":"sheet_v1","sensory":"sheet_v1","technical":"sheet_v1"}'::jsonb);

-- head (1) and sensory (2), every phone approved
create temp table pass (seat int, pass_id uuid);
grant all on pass to public;
do $$
declare r record; v_id uuid;
begin
  for r in select * from (values (1, 'head'), (2, 'sensory')) x(seat, role) loop
    insert into app.judge_passes (org_id, event_id, seat, role, judge_name, status, expires_at)
    values (t129.u(100), t129.u(300), r.seat, r.role, 'Judge ' || r.seat, 'claimed', now() + interval '1 day') returning id into v_id;
    insert into app.judge_pass_secrets (pass_id, token_hash) values (v_id, sha256(convert_to(t129.tok(r.seat), 'UTF8')));
    insert into app.judge_devices (pass_id, device_hash, state, approved_at, label)
    values (v_id, sha256(convert_to('device:p' || r.seat, 'UTF8')), 'approved', now(), 'Phone ' || r.seat);
    insert into pass values (r.seat, v_id);
  end loop;
end $$;

insert into app.judge_units (id, org_id, event_id, unit_kind, unit_id, title, subjects, state)
values (t129.u(600), t129.u(100), t129.u(300), 'match', t129.u(900), 'Match 1', '[{"key":"left"}]', 'open');


create function t129.submit(seat int, op uuid, score int) returns text language sql as $$
  select t129.door(format('select public.judge_door_submit(%s, %s, %L, %L, ''left'', %L)',
    t129.th(t129.tok(seat)), t129.dh('p' || seat), op, t129.u(600), jsonb_build_object('score', score)))
$$;
create function t129.me(tok text, dev text, expr text) returns text language sql as $$
  select t129.door(format('select (public.judge_door_me(%s, %s) %s)', t129.th(tok), t129.dh(dev), expr))
$$;

select is(t129.me(t129.tok(1), 'p1', '->> ''state'''), 'ready', 'before: the head judge''s phone is ready');
select is(t129.submit(1, t129.u(701), 6), '{"version": 1, "submitted": true}', 'the head judge submits a sheet');

-- reprint it as the organiser
create temp table newtok as
  select t129.as_user(t129.u(1), format('select (public.judge_reprint_pass(%L, %L, %L) ->> ''token'')', t129.u(100), t129.u(750),
    (select pass_id from pass where seat = 1))) as token;
grant all on newtok to public;

select is(length((select token from newtok)), 43, 'the organiser gets a new 43-character token');
select is((select token_hash = sha256(convert_to((select token from newtok), 'UTF8')) from app.judge_pass_secrets where pass_id = (select pass_id from pass where seat = 1)), true, 'only its hash is stored');
select is(t129.me(t129.tok(1), 'p1', '->> ''state'''), 'ERR|28000|pass_unavailable', 'the old QR no longer works: pass_unavailable, like an unknown token');
select is(t129.me(t129.tok(2), 'p2', '->> ''state'''), 'ready', 'another seat''s pass is untouched');
select is(t129.me((select token from newtok), 'p1', '->> ''state'''), 'ERR|42501|device_not_approved', 'the new token with the old phone: the phone must be approved again');
select is(t129.door(format('select (public.judge_door_claim(%s, %s, ''Phone 1'') ->> ''state'')', t129.th((select token from newtok)), t129.dh('p1'))), 'waiting_for_approval', 'scanning the new QR waits for approval');
select is(t129.as_user(t129.u(1), format('select public.judge_approve_device(%L, gen_random_uuid(), %L, %L, false)', t129.u(100), (select pass_id from pass where seat = 1),
  (select id from app.judge_devices where pass_id = (select pass_id from pass where seat = 1) and state = 'pending'))), '{"ok": true}', 'the organiser approves the phone');
select is(t129.me((select token from newtok), 'p1', '->> ''state'''), 'ready', 'the judge is back');
select is(t129.me((select token from newtok), 'p1', '-> ''units'' -> 0 -> ''own'' -> ''left'' ->> ''state'''), 'submitted', 'with their own submitted sheet');
select is((select count(*)::int from app.judge_submissions where pass_id = (select pass_id from pass where seat = 1) and state = 'submitted'), 1, 'the sheet is still submitted in the database');
select is((select count(*)::int from app.judge_submissions where pass_id = (select pass_id from pass where seat = 1) and state = 'superseded'), 0, 'and nothing was superseded');
select is((select count(*)::int from app.judge_audit where action = 'pass.reprint' and detail = '{}'::jsonb), 1, 'one audit row, with no token in it');

select is(t129.as_user(t129.u(1), format('select public.judge_reprint_pass(%L, %L, %L)', t129.u(100), t129.u(750), (select pass_id from pass where seat = 1))), '{"replayed": true}', 'the same operation again returns no token');
select is(t129.as_user(t129.u(2), format('select public.judge_reprint_pass(%L, gen_random_uuid(), %L)', t129.u(100), (select pass_id from pass where seat = 1))),
  'ERR|P0001||judge_reprint_pass: event not found', 'a member of another organisation is refused');
update app.judge_passes set status = 'revoked' where id = (select pass_id from pass where seat = 2);
select is(t129.as_user(t129.u(1), format('select public.judge_reprint_pass(%L, gen_random_uuid(), %L)', t129.u(100), (select pass_id from pass where seat = 2))),
  'ERR|P0001|pass_not_found|judge_reprint_pass: pass not found', 'a revoked pass cannot be reprinted');
select is(t129.try_role('anon', format('select public.judge_reprint_pass(%L, gen_random_uuid(), %L)', t129.u(100), t129.u(1))), '42501', 'anon cannot call it');
select is(t129.try_role('service_role', format('select public.judge_reprint_pass(%L, gen_random_uuid(), %L)', t129.u(100), t129.u(1))), '42501', 'nor the service role');

select * from finish();
rollback;
