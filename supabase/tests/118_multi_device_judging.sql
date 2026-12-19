-- Multi-device judging, phase J1 (migration 20261228105000). Proves, through the real functions:
--   * the setup (definitions, role map, weights from the sheet) and the pass lifecycle (issue, claim, approve, revoke, reissue);
--   * identity: every identity failure is the SAME refusal (unknown token, revoked pass, expired pass); a second phone is
--     never accepted until approved; a judge reads only their own sheet;
--   * submit: validation per line kind, idempotent on the operation id, one current sheet per seat, append-only history;
--   * the all-in gate (progress, review, adopt, mark confirmed), reopen (reason, not after confirm) and the head judge's view
--     (refused until the event is finished or an organiser grants it; a revoked grant refuses again);
--   * privileges: the tables are closed to every API role; the doors answer only the service role; the organiser functions
--     answer a member of the event's own organisation only.
begin;
select plan(111);

create schema t117;
grant usage on schema t117 to anon, authenticated, service_role;

create function t117.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000117' || lpad(n::text, 4, '0'))::uuid
$$;

-- run a statement as a signed-in user; returns 'ok' or sqlstate|hint|message
create function t117.as_user(uid uuid, stmt text) returns text language plpgsql as $$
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

-- the same, but returns the jsonb result as text (or the error text)
create function t117.org_call(uid uuid, stmt text) returns text language plpgsql as $$
declare res text; h text; m text;
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', uid)::text, true);
  perform set_config('request.jwt.claim.sub', uid::text, true);
  begin
    execute stmt into res;
  exception when others then
    get stacked diagnostics h = pg_exception_hint, m = message_text;
    res := 'ERR|' || sqlstate || '|' || coalesce(h, '') || '|' || m;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return res;
end $$;

-- the door, as the service role: returns the jsonb text or 'ERR|sqlstate|hint'
create function t117.door(stmt text) returns text language plpgsql as $$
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

create function t117.has(res text, pat text, descr text) returns text language sql as $$
  select ok(res like pat, descr) || case when res like pat then '' else E'\n# got: ' || res end
$$;

create function t117.try_anon(stmt text) returns text language plpgsql as $$
declare res text;
begin
  perform set_config('role', 'anon', true);
  begin
    execute stmt into res;
    res := 'ok';
  exception when others then
    res := sqlstate;
  end;
  perform set_config('role', 'none', true);
  return res;
end $$;

create function t117.th(tok text) returns text language sql immutable as $$
  select format('%L::bytea', '\x' || encode(sha256(convert_to(tok, 'UTF8')), 'hex'))
$$;
create function t117.dh(dev text) returns text language sql immutable as $$ select t117.th('device:' || dev) $$;

insert into auth.users (id, email) values (t117.u(1), 't117-a@test.seduh-next'), (t117.u(2), 't117-b@test.seduh-next'), (t117.u(3), 't117-c@test.seduh-next');
insert into orgs (id, name, slug) values (t117.u(100), 'T117 A', 't117-a'), (t117.u(200), 'T117 B', 't117-b');
insert into org_members (org_id, user_id, role) values (t117.u(100), t117.u(1), 'owner'), (t117.u(200), t117.u(2), 'owner');
insert into events (id, org_id, format, name) values (t117.u(300), t117.u(100), 'throwdown', 'Judged'), (t117.u(400), t117.u(200), 'throwdown', 'Other org');

create function t117.defs() returns jsonb language sql immutable as $$
  select jsonb_build_array(
    jsonb_build_object('key', 'tech_v1', 'version', 1, 'cups', 1, 'roles', jsonb_build_array('technical', 'head'),
      'lines', jsonb_build_array(
        jsonb_build_object('key', 'clean', 'label', 'Cleanliness', 'kind', 'points', 'min', 0, 'max', 10, 'step', 1),
        jsonb_build_object('key', 'grade', 'label', 'Grade', 'kind', 'choice', 'options', jsonb_build_array(
          jsonb_build_object('key', 'a', 'label', 'A', 'points', 3), jsonb_build_object('key', 'b', 'label', 'B', 'points', 1))),
        jsonb_build_object('key', 'late', 'label', 'Late', 'kind', 'flag', 'points_if_yes', -2),
        jsonb_build_object('key', 'comment', 'label', 'Comment', 'kind', 'note', 'max_length', 20, 'required', false))),
    jsonb_build_object('key', 'sens_v1', 'version', 1, 'cups', 1, 'roles', jsonb_build_array('sensory'),
      'lines', jsonb_build_array(
        jsonb_build_object('key', 'taste', 'label', 'Taste', 'kind', 'points', 'min', 0, 'max', 8, 'step', 2))))
$$;
create function t117.rmap() returns jsonb language sql immutable as $$
  select jsonb_build_object('technical', 'tech_v1', 'head', 'tech_v1', 'sensory', 'sens_v1')
$$;

-- ============ definitions and answers (every line kind) ============
select is(app.judge_definition_problems((t117.defs() -> 0)), '[]'::jsonb, 'a valid definition has no problems');
-- weights come from the sheet (owner, 19 Dec); absent means 1
select is(app.judge_definition_problems((t117.defs() -> 0) || '{"weight": 2}'), '[]'::jsonb, 'a sheet may state a weight other than 1');
select is(app.judge_definition_problems((t117.defs() -> 0) || '{"weight": 1.25}'), '[]'::jsonb, 'a decimal weight is accepted');
select is(app.judge_definition_problems((t117.defs() -> 0) || '{"weight": 1000}'), '[]'::jsonb, 'the cap of 1000 itself is accepted');
select is(app.judge_definition_problems(jsonb_set(t117.defs() -> 0, '{lines,1,options,0,weight}', '2')), '[]'::jsonb, 'a choice option may state a weight');
select is(app.judge_definition_problems(jsonb_set(t117.defs() -> 0, '{lines,0,weight}', '0.5')), '[]'::jsonb, 'a line may state a weight');
select is((select string_agg(x::text, ',' order by x::text) from (select app.judge_definition_problems((t117.defs() -> 0) || jsonb_build_object('weight', w)) -> 0 ->> 'code' as x
  from (values ('0'::jsonb), ('-1'), ('1000.5'), ('"2"'), ('null'), ('1.00001'), ('true')) v(w)) q),
  'weight_invalid,weight_invalid,weight_invalid,weight_invalid,weight_invalid,weight_invalid,weight_invalid', 'zero, negative, over the cap, text, null, five decimals and a boolean are each refused as weight_invalid');
select is(app.judge_definition_problems(jsonb_set(t117.defs() -> 0, '{lines,0,weight}', '0')) -> 0 ->> 'path', 'lines.1', 'a bad line weight names its line');
select is(app.judge_definition_problems(jsonb_set(t117.defs() -> 0, '{lines,1,options,0,weight}', '-2')) -> 0 ->> 'code', 'weight_invalid', 'a bad option weight is refused');
select is(app.judge_definition_problems((t117.defs() -> 0) || '{"role_weights": {"technical": 2, "head": 0.5}}'), '[]'::jsonb, 'role weights for the sheet''s own roles are accepted');
select is(app.judge_definition_problems((t117.defs() -> 0) || '{"role_weights": {"ghost": 2}}') -> 0 ->> 'path', 'role_weights', 'a role weight for a role the sheet does not list is refused');
select is(app.judge_definition_problems((t117.defs() -> 0) || '{"role_weights": {"technical": 0}}') -> 0 ->> 'code', 'weight_invalid', 'a zero role weight is refused');
select is(app.judge_definition_problems((t117.defs() -> 0) || '{"max_basis": "weighted", "rounding": 2}'), '[]'::jsonb, 'max_basis and rounding are accepted');
select is(app.judge_definition_problems((t117.defs() -> 0) || '{"max_basis": "both"}') -> 0 ->> 'code', 'max_basis_invalid', 'an unknown max_basis is refused');
select is(app.judge_definition_problems((t117.defs() -> 0) || '{"rounding": 5}') -> 0 ->> 'code', 'rounding_invalid', 'rounding beyond 4 places is refused');
select is(app.judge_definition_problems((t117.defs() -> 0) || '{"rounding": 1.5}') -> 0 ->> 'code', 'rounding_invalid', 'fractional rounding is refused');
select is(app.judge_definition_problems((t117.defs() -> 0) || '{"sections": [{"key": "sensory", "weight": 2, "line_keys": ["clean", "grade"]}]}'), '[]'::jsonb, 'a section of known lines with a weight is accepted');
select is(app.judge_definition_problems((t117.defs() -> 0) || '{"sections": [{"line_keys": ["ghost"]}]}') -> 0 ->> 'code', 'section_line_unknown', 'a section naming an unknown line is refused');
select is(app.judge_definition_problems((t117.defs() -> 0) || '{"sections": [{"weight": 2}]}') -> 0 ->> 'code', 'section_line_unknown', 'a section with no lines is refused');
select is(app.judge_definition_problems((t117.defs() -> 0) || '{"sections": [{"weight": 0, "line_keys": ["clean"]}]}') -> 0 ->> 'path', 'sections.1', 'a bad section weight names its section');
select is(app.judge_definition_problems((t117.defs() -> 0) || '{"sections": [{"line_keys": ["clean", "clean"]}]}') -> 0 ->> 'code', 'section_line_duplicate', 'a line listed twice in a section is refused');
select is(app.judge_definition_problems((t117.defs() -> 0) || '{"sections": [{"line_keys": ["clean"]}, {"line_keys": ["clean", "grade"]}]}') -> 0 ->> 'path', 'sections.2', 'a line in two sections is refused, naming the second');
select is(app.judge_definition_problems((t117.defs() -> 0) || '{"sections": "all"}') -> 0 ->> 'code', 'sections_invalid', 'sections must be a list');
select is(app.judge_definition_problems('"garbage"'::jsonb) -> 0 ->> 'code', 'definition_invalid', 'garbage is a problem, not an error');
select is(app.judge_answer_problems(t117.defs() -> 0, '{"clean": 7, "grade": "a", "late": false}'), '[]'::jsonb, 'a complete sheet is valid (the optional note left out)');
select is(app.judge_answer_problems(t117.defs() -> 1, '{"taste": 5}') -> 0 ->> 'code', 'points_invalid', 'a value off the step is refused');
select is((select string_agg(x ->> 'code', ',' order by x ->> 'code') from jsonb_array_elements(
  app.judge_answer_problems(t117.defs() -> 0, '{"clean": 11, "grade": "z", "late": "yes", "comment": "this note is far too long", "ghost": 1}')) x),
  'choice_invalid,flag_invalid,line_unknown,note_invalid,points_invalid', 'out of range, unknown choice, non-boolean flag, long note and unknown line are each refused');
select is(app.judge_answer_problems(t117.defs() -> 0, '{"clean": 7}') -> 0 ->> 'code', 'line_missing', 'a required line left blank is refused');

-- ============ setup ============
select is(t117.as_user(t117.u(1), format('select public.judge_config_save(%L, gen_random_uuid(), %L, %L, %L, false, 12)', t117.u(100), t117.u(300),
  jsonb_set(t117.defs(), '{0,weight}', '0'), t117.rmap())), '22023|definition_invalid|judge_config_save: a sheet definition is not valid', 'setup with a weight of 0 is refused');
select is(t117.as_user(t117.u(1), format('select public.judge_config_save(%L, gen_random_uuid(), %L, %L, %L, false, 12)', t117.u(100), t117.u(300),
  t117.defs(), '{"technical": "sens_v1"}'::jsonb)), '22023|role_map_invalid|judge_config_save: a role has no matching sheet', 'a role mapped to a sheet that does not list it is refused');
select is(t117.as_user(t117.u(1), format('select public.judge_config_save(%L, gen_random_uuid(), %L, %L, %L, false, 12)', t117.u(100), t117.u(300), t117.defs(), t117.rmap() - 'head')),
  '22023|role_map_invalid|judge_config_save: a role listed on a sheet has no entry in the role map', 'a role a sheet lists but the role map leaves out is refused at setup');
select is(t117.as_user(t117.u(2), format('select public.judge_config_save(%L, gen_random_uuid(), %L, %L, %L, false, 12)', t117.u(100), t117.u(300), t117.defs(), t117.rmap())),
  'P0001||judge_config_save: event not found', 'a member of another organisation is refused');
select is(t117.as_user(t117.u(1), format('select public.judge_config_save(%L, gen_random_uuid(), %L, %L, %L, false, 12)', t117.u(100), t117.u(300), t117.defs(), t117.rmap())),
  'ok', 'the organiser saves the setup');
select is(t117.as_user(t117.u(1), format('select public.judge_issue_pass(%L, gen_random_uuid(), %L, 10, ''technical'', ''Too Many'')', t117.u(100), t117.u(300))),
  '22023|pass_invalid|judge_issue_pass: the seat, role or name is not valid', 'a tenth seat is refused');

-- ============ issue three passes: head (1), sensory (2), technical (3) ============
create temp table tok (seat int primary key, pass_id uuid, token text);
grant all on tok to public;
do $$
declare r jsonb; s int; roles text[] := array['head', 'sensory', 'technical']; i int;
begin
  for i in 1 .. 3 loop
    r := t117.org_call(t117.u(1), format('select public.judge_issue_pass(%L, gen_random_uuid(), %L, %s, %L, %L)', t117.u(100), t117.u(300), i, roles[i], 'Judge ' || i))::jsonb;
    insert into tok values (i, (r ->> 'pass_id')::uuid, r ->> 'token');
  end loop;
end $$;
select is((select count(*)::int from tok where length(token) = 43 and token ~ '^[A-Za-z0-9_-]+$'), 3, 'three passes issued, each token 43 URL-safe characters');
select is((select count(*)::int from app.judge_pass_secrets s join tok t on t.pass_id = s.pass_id where s.token_hash = sha256(convert_to(t.token, 'UTF8'))), 3, 'only the SHA-256 of each token is stored');
select is((select count(*)::int from app.judge_passes p, tok t where to_jsonb(p)::text like '%' || t.token || '%'), 0, 'no token appears in a pass row');
select is(t117.as_user(t117.u(1), format('select public.judge_issue_pass(%L, gen_random_uuid(), %L, 4, ''head'', ''Second Head'')', t117.u(100), t117.u(300))),
  'P0001|head_exists|judge_issue_pass: there is already a head judge', 'a second head judge is refused');
select is(t117.as_user(t117.u(1), format('select public.judge_config_save(%L, gen_random_uuid(), %L, %L, %L, false, 12)', t117.u(100), t117.u(300), t117.defs(), t117.rmap())),
  'P0001|config_locked|judge_config_save: passes are already issued, so the setup is locked', 'the setup is locked once a pass is issued');

-- ============ identity: one refusal for every cause ============
create function t117.tk(seat int) returns text language sql stable as $$ select token from tok where seat = $1 $$;
select is(t117.door(format('select public.judge_door_claim(%s, %s, %L)', t117.th('nonsense-token-nonsense-token-nonsense-token'), t117.dh('d1'), 'phone')), 'ERR|28000|pass_unavailable', 'an unknown token is pass_unavailable');
select t117.has(t117.door(format('select public.judge_door_claim(%s, %s, %L)', t117.th(t117.tk(1)), t117.dh('h1'), 'Head phone')), '%"waiting_for_approval"%', 'the first phone claims the pass and waits for approval');
select is(t117.door(format('select public.judge_door_me(%s, %s)', t117.th(t117.tk(1)), t117.dh('h1'))), 'ERR|42501|device_not_approved', 'an unapproved phone is told so only after the pass was proved');
select is(t117.door(format('select public.judge_door_me(%s, %s)', t117.th('nonsense-token-nonsense-token-nonsense-token'), t117.dh('h1'))), 'ERR|28000|pass_unavailable', 'and an unknown token never gets that answer');

-- the organiser approves the phone of seats 1, 2 and 3
do $$
declare i int; d uuid;
begin
  for i in 2 .. 3 loop
    perform t117.door(format('select public.judge_door_claim(%s, %s, %L)', t117.th(t117.tk(i)), t117.dh('p' || i), 'phone ' || i));
  end loop;
  for i in 1 .. 3 loop
    select d2.id into d from app.judge_devices d2 join tok t on t.pass_id = d2.pass_id where t.seat = i and d2.state = 'pending';
    perform t117.as_user(t117.u(1), format('select public.judge_approve_device(%L, gen_random_uuid(), %L, %L, false)', t117.u(100), (select pass_id from tok where seat = i), d));
  end loop;
end $$;
select is((select count(*)::int from app.judge_devices where state = 'approved'), 3, 'the organiser approved all three phones');
select t117.has(t117.door(format('select public.judge_door_me(%s, %s)', t117.th(t117.tk(1)), t117.dh('h1'))), '%"ready"%', 'an approved phone is ready');

-- a second phone on a claimed pass is pending and never replaces the first
select t117.has(t117.door(format('select public.judge_door_claim(%s, %s, %L)', t117.th(t117.tk(3)), t117.dh('p3-second'), 'borrowed')), '%"waiting_for_approval"%', 'a second phone on seat 3 waits');
select is(t117.door(format('select public.judge_door_me(%s, %s)', t117.th(t117.tk(3)), t117.dh('p3-second'))), 'ERR|42501|device_not_approved', 'the second phone cannot read until approved');
-- a phone that was replaced (dropped) may ask again: it goes back to pending
insert into app.judge_devices (pass_id, device_hash, state) select pass_id, sha256(convert_to('device:p3-old', 'UTF8')), 'dropped' from tok where seat = 3;
select t117.has(t117.door(format('select public.judge_door_claim(%s, %s, %L)', t117.th(t117.tk(3)), t117.dh('p3-old'), 'old phone')), '%"waiting_for_approval"%', 'a dropped phone that claims again waits for approval');
select is((select state from app.judge_devices where device_hash = sha256(convert_to('device:p3-old', 'UTF8'))), 'pending', 'and it is pending again, so the organiser can approve it');
select is((select state from app.judge_devices d join tok t on t.pass_id = d.pass_id where t.seat = 3 and d.device_hash = sha256(convert_to('device:p3', 'UTF8'))), 'approved', 'and the approved phone stays approved');
select t117.has(t117.door(format('select public.judge_door_me(%s, %s)', t117.th(t117.tk(3)), t117.dh('p3'))), '%"ready"%', 'and the first phone still works');

-- ============ a unit, and the judge's own view ============
select t117.has(t117.as_user(t117.u(1), format('select public.judge_unit_open(%L, gen_random_uuid(), %L, ''match'', %L, ''Match 1'', %L)',
  t117.u(100), t117.u(300), t117.u(900), '[{"key":"left","label":"Ada"}]')), 'ok', 'a format opens a unit');
create temp table unit as select id from app.judge_units where event_id = t117.u(300);
grant all on unit to public;
select is((select count(*)::int from jsonb_object_keys(t117.door(format('select public.judge_door_me(%s, %s)', t117.th(t117.tk(2)), t117.dh('p2')))::jsonb)
  k where k not in ('state', 'judge', 'event', 'device', 'units')), 0, 'the judge view has only the whitelisted keys');
select is(t117.door(format('select public.judge_door_me(%s, %s)', t117.th(t117.tk(2)), t117.dh('p2')))::jsonb -> 'units' -> 0 -> 'definition' ->> 'key', 'sens_v1', 'a sensory seat is handed the sensory sheet');
select is(t117.door(format('select public.judge_door_me(%s, %s)', t117.th(t117.tk(3)), t117.dh('p3')))::jsonb -> 'units' -> 0 -> 'definition' ->> 'key', 'tech_v1', 'a technical seat is handed the technical sheet');

-- ============ submit ============
create function t117.submit(seat int, dev text, op uuid, ans text) returns text language sql as $$
  select t117.door(format('select public.judge_door_submit(%s, %s, %L, %L, ''left'', %L)', t117.th(t117.tk(seat)), t117.dh(dev), op, (select id from unit), ans))
$$;
select is(t117.submit(2, 'p2', t117.u(501), '{"taste": 3}'), 'ERR|22023|sheet_invalid', 'a sheet off the step is refused');
select is(t117.submit(2, 'p2', t117.u(502), '{"clean": 5}'), 'ERR|22023|sheet_invalid', 'a technical sheet is refused for a sensory seat');
select is(t117.submit(2, 'p2', t117.u(503), '{"taste": 6}'), '{"version": 1, "submitted": true}', 'the sensory judge submits');
select is(t117.submit(2, 'p2', t117.u(503), '{"taste": 6}'), '{"version": 1, "submitted": true}', 'the same operation again returns the first answer');
select is(t117.submit(2, 'p2', t117.u(504), '{"taste": 8}'), 'ERR|P0001|already_submitted', 'a second sheet for the same seat is refused');
select is((select count(*)::int from app.judge_submissions where seat = 2), 1, 'one stored sheet for the seat');
select is(app.judge_unit_progress((select id from unit)) ->> 'complete', 'false', 'one of three is not all in');
select is(t117.as_user(t117.u(1), format('select public.judge_review_sheets(%L, %L)', t117.u(100), (select id from unit))), 'P0001|not_all_in|judge_review_sheets: not every judge has submitted', 'review is refused until every seat is in');
select is(t117.submit(3, 'p3-second', t117.u(506), '{"clean": 9, "grade": "a", "late": false}'), 'ERR|42501|device_not_approved', 'the unapproved second phone cannot submit');
select t117.has(t117.submit(3, 'p3', t117.u(507), '{"clean": 9, "grade": "b", "late": true, "comment": "ok"}'), '%"submitted": true%', 'the technical judge submits');
select t117.has(t117.submit(1, 'h1', t117.u(508), '{"clean": 6, "grade": "a", "late": false}'), '%"submitted": true%', 'the head judge submits');
select is(app.judge_unit_progress((select id from unit)) ->> 'complete', 'true', 'three of three is all in');
select is(jsonb_array_length(t117.org_call(t117.u(1), format('select public.judge_review_sheets(%L, %L)', t117.u(100), (select id from unit)))::jsonb -> 'sheets'), 3, 'the organiser can now review all three sheets');

-- ============ reopen, adopt, confirm ============
select is(t117.as_user(t117.u(1), format('select public.judge_reopen_seat(%L, gen_random_uuid(), %L, 2, ''  '')', t117.u(100), (select id from unit))), '22023|reason_required|judge_reopen_seat: a reason is required', 'a reopen needs a reason');
select is(t117.as_user(t117.u(1), format('select public.judge_reopen_seat(%L, gen_random_uuid(), %L, 2, ''wrong sheet'')', t117.u(100), (select id from unit))), 'ok', 'the organiser reopens seat 2');
select is((select state from app.judge_submissions where seat = 2 and version = 1), 'superseded', 'the old sheet is superseded, not deleted');
select is(app.judge_unit_progress((select id from unit)) ->> 'complete', 'false', 'and the unit is no longer all in');
select is(t117.submit(2, 'p2', t117.u(509), '{"taste": 8}'), '{"version": 2, "submitted": true}', 'the seat submits again as version 2');
select is(jsonb_array_length(t117.org_call(t117.u(1), format('select public.judge_unit_adopt(%L, %L)', t117.u(100), (select id from unit)))::jsonb -> 'sheets'), 3, 'adopt returns the three current sheets');
select is(t117.as_user(t117.u(1), format('select public.judge_unit_mark_confirmed(%L, gen_random_uuid(), %L)', t117.u(100), (select id from unit))), 'ok', 'the format marks the unit confirmed');
select is((select cardinality(used_submission_ids) from app.judge_units where id = (select id from unit)), 3, 'the confirm recorded the three submissions it used');
select is(t117.as_user(t117.u(1), format('select public.judge_reopen_seat(%L, gen_random_uuid(), %L, 2, ''too late'')', t117.u(100), (select id from unit))), 'P0001|unit_confirmed|judge_reopen_seat: the unit is confirmed', 'a confirmed unit cannot be reopened');

-- ============ the head judge's view ============
select is(t117.door(format('select public.judge_door_head_view(%s, %s, null)', t117.th(t117.tk(3)), t117.dh('p3'))), 'ERR|42501|grant_required', 'a technical judge has no head view');
update events set ended_at = null where id = t117.u(300);
update app.judge_units set state = 'locked' where id = (select id from unit);
select is(t117.door(format('select public.judge_door_head_view(%s, %s, null)', t117.th(t117.tk(1)), t117.dh('h1'))), 'ERR|42501|grant_required', 'the head judge cannot see sheets while the competition is still running');
select is(t117.org_call(t117.u(1), format('select public.judge_grant_head_view(%L, gen_random_uuid(), %L, ''event'', null, ''chief judge asked'')', t117.u(100), (select pass_id from tok where seat = 1)))::jsonb ? 'grant_id', true, 'the organiser grants the view');
select is(jsonb_array_length(t117.door(format('select public.judge_door_head_view(%s, %s, null)', t117.th(t117.tk(1)), t117.dh('h1')))::jsonb -> 'sheets'), 3, 'with the grant the head judge reads all three sheets');
select is(t117.as_user(t117.u(1), format('select public.judge_grant_head_view(%L, gen_random_uuid(), %L, ''event'', null, null)', t117.u(100), (select pass_id from tok where seat = 3))), 'P0001|not_head|judge_grant_head_view: only a head judge can be given this view', 'only a head judge can be given the view');
update app.judge_view_grants set revoked_at = now();
select is(t117.door(format('select public.judge_door_head_view(%s, %s, null)', t117.th(t117.tk(1)), t117.dh('h1'))), 'ERR|42501|grant_required', 'a revoked grant refuses again');
update public.events set ended_at = now(), ended_via = 'organiser' where id = t117.u(300);
select is(jsonb_array_length(t117.door(format('select public.judge_door_head_view(%s, %s, null)', t117.th(t117.tk(1)), t117.dh('h1')))::jsonb -> 'sheets'), 3, 'once the event has ended the head judge can read the sheets without a grant');

-- ============ a revoked or replaced judge's sheet stops counting ============
update app.judge_units set state = 'confirmed' where id = (select id from unit); -- an earlier step set it back to locked by hand
-- (an open second unit, one sheet from seat 3 inserted directly: the door path is covered above)
create temp table unit2 as select gen_random_uuid() as id;
grant all on unit2 to public;
insert into app.judge_units (id, org_id, event_id, unit_kind, unit_id, title, subjects)
  select id, t117.u(100), t117.u(300), 'match', gen_random_uuid(), 'Match 2', '[{"key": "s1", "label": "S1"}]'::jsonb from unit2;
insert into app.judge_submissions (org_id, event_id, unit_id, pass_id, seat, role, subject_key, version, answers, definition_key, definition_version, operation_id)
  select t117.u(100), t117.u(300), u.id, t.pass_id, 3, 'technical', 's1', 1, '{"clean": 5}'::jsonb, 'tech_v1', 1, gen_random_uuid()
    from unit2 u, tok t where t.seat = 3;
select is((select count(*)::int from app.judge_submissions where unit_id = (select id from unit2) and state = 'submitted'), 1, 'seat 3 has one current sheet on the second unit');
select is(t117.org_call(t117.u(1), format('select public.judge_issue_pass(%L, gen_random_uuid(), %L, 3, ''technical'', ''Replacement'')', t117.u(100), t117.u(300))) like '{%"token"%', true, 'the organiser replaces seat 3 (a new token comes back)');
select is((select state || '/' || superseded_reason from app.judge_submissions where unit_id = (select id from unit2)), 'superseded/pass reissued', 'the replaced judge''s sheet on an open unit is superseded, with the reason');
select is((select string_agg(seat || state, ',' order by seat, version) from app.judge_submissions where unit_id = (select id from unit)), '1submitted,2superseded,2submitted,3submitted', 'while the confirmed unit''s record is left as it was');
select is((select count(*)::int from app.judge_audit where action = 'head.view'), 2, 'each head view of other judges'' sheets is logged');

-- ============ definitions with a decimal point never reach a raw cast error ============
select is(app.judge_definition_problems((t117.defs() -> 0) || '{"cups": 2.0}'), '[]'::jsonb, 'a definition with cups 2.0 is accepted');
select lives_ok($$select app.judge_answer_problems((t117.defs() -> 0) || '{"cups": 2.0}', '{"clean": 7, "grade": "a", "late": false}')$$, 'and checking an answer against it does not raise');
select lives_ok($$select app.judge_answer_problems(jsonb_set(t117.defs() -> 0, '{lines,3,max_length}', '20.0'), '{"clean": 7, "grade": "a", "late": false, "comment": "ok"}')$$, 'nor does a max_length of 20.0');

-- ============ revoke and expiry: the same refusal ============
select is(t117.as_user(t117.u(1), format('select public.judge_revoke_pass(%L, gen_random_uuid(), %L)', t117.u(100), (select pass_id from tok where seat = 3))), 'ok', 'the organiser revokes seat 3');
select is(t117.door(format('select public.judge_door_me(%s, %s)', t117.th(t117.tk(3)), t117.dh('p3'))), 'ERR|28000|pass_unavailable', 'a revoked pass is pass_unavailable, identical to an unknown token');
update app.judge_passes set expires_at = now() - interval '1 minute' where id = (select pass_id from tok where seat = 2);
select is(t117.door(format('select public.judge_door_me(%s, %s)', t117.th(t117.tk(2)), t117.dh('p2'))), 'ERR|28000|pass_unavailable', 'an expired pass is pass_unavailable too');

-- ============ append-only ============
select throws_ok($$update app.judge_submissions set answers = '{"taste": 8}'$$, '23001', null, 'a submitted sheet cannot be edited');
select throws_ok($$update app.judge_audit set action = 'x'$$, '23001', null, 'the audit log cannot be edited');
select throws_ok($$update app.judge_passes set event_id = gen_random_uuid()$$, '23001', null, 'a pass cannot move to another event');

-- ============ privileges ============
select is((select count(*)::int from information_schema.role_table_grants where table_schema = 'app' and table_name like 'judge\_%'
  and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC')), 0, 'no API role holds a privilege on any judging table');
select is((select string_agg(p.oid::regprocedure::text, ',' order by p.proname) from pg_proc p where p.pronamespace = 'public'::regnamespace
  and p.proname like 'judge\_door\_%' and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))),
  null, 'the judge doors are executable by neither anon nor authenticated');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'judge\_%'
  and p.proname not like 'judge\_door\_%' and has_function_privilege('anon', p.oid, 'execute')), 0, 'no organiser function is executable by anon');


-- ============ another organisation, and anonymous callers ============
select is(t117.as_user(t117.u(2), format('select public.judge_progress(%L, %L)', t117.u(200), (select id from unit))), 'P0001||judge_progress: event not found', 'a member of another organisation cannot read progress, even naming their own organisation');
select is(t117.as_user(t117.u(2), format('select public.judge_review_sheets(%L, %L)', t117.u(100), (select id from unit))), 'P0001||judge_review_sheets: event not found', 'nor review sheets, naming the owner organisation');
select is(t117.as_user(t117.u(2), format('select public.judge_list_passes(%L, %L)', t117.u(100), t117.u(300))), 'P0001||judge_list_passes: event not found', 'nor list the passes');
select is(t117.as_user(t117.u(2), format('select public.judge_revoke_pass(%L, gen_random_uuid(), %L)', t117.u(100), (select pass_id from tok where seat = 1))), 'P0001||judge_revoke_pass: event not found', 'nor revoke a pass');
select is(t117.as_user(t117.u(2), format('select public.judge_reopen_seat(%L, gen_random_uuid(), %L, 1, ''x'')', t117.u(200), (select id from unit))), 'P0001||judge_reopen_seat: event not found', 'nor reopen a seat of a unit that is not theirs');
select is(t117.as_user(t117.u(2), format('select public.judge_grant_head_view(%L, gen_random_uuid(), %L, ''event'', null, null)', t117.u(200), (select pass_id from tok where seat = 1))), 'P0001||judge_grant_head_view: event not found', 'nor grant a head view');
select is(t117.as_user(t117.u(3), format('select public.judge_list_passes(%L, %L)', t117.u(100), t117.u(300))), 'P0001||judge_list_passes: event not found', 'a signed-in stranger belonging to nobody is refused too');
select is(t117.try_anon('select public.judge_list_passes(null, null)'), '42501', 'an anonymous caller cannot run an organiser function');
select is(t117.try_anon(format('select public.judge_door_me(%s, %s)', t117.th(t117.tk(1)), t117.dh('h1'))), '42501', 'an anonymous caller cannot run a door');
select is((select count(*)::int from tok t where t117.org_call(t117.u(1), format('select public.judge_list_passes(%L, %L)', t117.u(100), t117.u(300))) like '%' || t.token || '%'), 0, 'the organiser''s pass listing never contains a token');

select * from finish();
rollback;
