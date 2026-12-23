-- Multi-device judging, practice run (pretend judges, one whole event). Proves, through the real functions (one direct update backdates the event end), the
-- order of play the owner described (13 to 19 Dec 2026):
--   * an organiser sets up the sheets and issues the full panel of 9 passes (1 head, 4 sensory, 4 technical); a 10th seat
--     and a second head are refused;
--   * every judge's phone claims its pass and waits; nobody reads a sheet until the organiser approves THAT phone;
--   * judges never see each other: a judge's own view holds only their seat, a draft is private to the seat, and what the
--     organiser can read before every judge is in (progress) carries no points, names of other judges' answers or totals;
--   * the organiser cannot review or adopt the sheets until all 9 judges have submitted EVERY subject of the match;
--   * the head judge cannot reopen anyone before the finish line, can at it, and the reopened judge submits again;
--   * review, adopt and confirm record exactly the 9 x 2 current sheets; a confirmed unit cannot be reopened;
--   * after the event ends every pass (QR) is refused with the one pass_unavailable answer.
begin;
select plan(39);

create schema t139;
grant usage on schema t139 to anon, authenticated, service_role;

create function t139.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000139' || lpad(n::text, 4, '0'))::uuid
$$;
create function t139.org_call(uid uuid, stmt text) returns text language plpgsql as $$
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
create function t139.door(stmt text) returns text language plpgsql as $$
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
create function t139.th(tok text) returns text language sql immutable as $$
  select format('%L::bytea', '\x' || encode(sha256(convert_to(tok, 'UTF8')), 'hex'))
$$;
create function t139.dh(dev text) returns text language sql immutable as $$ select t139.th('device:' || dev) $$;

insert into auth.users (id, email) values (t139.u(1), 't139@test.seduh-next');
insert into orgs (id, name, slug) values (t139.u(100), 'T138', 't139');
insert into org_members (org_id, user_id, role) values (t139.u(100), t139.u(1), 'owner');
insert into events (id, org_id, format, name) values (t139.u(300), t139.u(100), 'btc', 'Practice run');

-- two sheets: sensory (tasting) and technical (skill); the head judge uses the technical one
create function t139.defs() returns jsonb language sql immutable as $$
  select jsonb_build_array(
    jsonb_build_object('key', 'tech_v1', 'version', 1, 'cups', 1, 'roles', jsonb_build_array('technical', 'head'),
      'lines', jsonb_build_array(jsonb_build_object('key', 'clean', 'label', 'Cleanliness', 'kind', 'points', 'min', 0, 'max', 10, 'step', 1))),
    jsonb_build_object('key', 'sens_v1', 'version', 1, 'cups', 1, 'roles', jsonb_build_array('sensory'),
      'lines', jsonb_build_array(jsonb_build_object('key', 'taste', 'label', 'Taste', 'kind', 'points', 'min', 0, 'max', 8, 'step', 1))))
$$;
create function t139.rmap() returns jsonb language sql immutable as $$
  select jsonb_build_object('technical', 'tech_v1', 'head', 'tech_v1', 'sensory', 'sens_v1')
$$;

-- ============ organiser: sheets and the panel ============
select is(t139.org_call(t139.u(1), format('select public.judge_config_save(%L, gen_random_uuid(), %L, %L, %L, false, 12)', t139.u(100), t139.u(300), t139.defs(), t139.rmap())) like 'ERR%', false, 'the organiser saves the sheets');

-- seat 1 head, 2-5 sensory, 6-9 technical; the token of seat n is tok(n)
create temp table tok (seat int primary key, pass_id uuid, token text, role text);
grant all on tok to public;
do $$
declare r jsonb; i int; rl text;
begin
  for i in 1 .. 9 loop
    rl := case when i = 1 then 'head' when i <= 5 then 'sensory' else 'technical' end;
    r := t139.org_call(t139.u(1), format('select public.judge_issue_pass(%L, gen_random_uuid(), %L, %s, %L, %L)', t139.u(100), t139.u(300), i, rl, 'Judge ' || i))::jsonb;
    insert into tok values (i, (r ->> 'pass_id')::uuid, r ->> 'token', rl);
  end loop;
end $$;
create function t139.tk(n int) returns text language sql stable as $$ select token from tok where seat = n $$;
select is((select count(*)::int from tok where token is not null and length(token) = 43), 9, 'nine passes issued, one QR token each');
select is((select count(distinct token)::int from tok), 9, 'and every token is different');
select is(t139.org_call(t139.u(1), format('select public.judge_issue_pass(%L, gen_random_uuid(), %L, 10, ''technical'', ''Tenth'')', t139.u(100), t139.u(300))) like 'ERR|22023|pass_invalid%', true, 'a tenth seat is refused (up to 9 judges)');
select is(t139.org_call(t139.u(1), format('select public.judge_issue_pass(%L, gen_random_uuid(), %L, 9, ''head'', ''Second head'')', t139.u(100), t139.u(300))) like 'ERR|P0001|head_exists%', true, 'a second head judge is refused');

-- ============ every phone claims and waits; the organiser approves each one ============
do $$
declare i int;
begin
  for i in 1 .. 9 loop
    perform t139.door(format('select public.judge_door_claim(%s, %s, %L)', t139.th(t139.tk(i)), t139.dh('p' || i), 'phone ' || i));
  end loop;
end $$;
select is(t139.door(format('select public.judge_door_me(%s, %s)', t139.th(t139.tk(4)), t139.dh('p4'))), 'ERR|42501|device_not_approved', 'a claimed phone reads nothing before the organiser approves it');
do $$
declare i int; d uuid;
begin
  for i in 1 .. 9 loop
    select d2.id into d from app.judge_devices d2 where d2.pass_id = (select pass_id from tok where seat = i) and d2.state = 'pending';
    perform t139.org_call(t139.u(1), format('select public.judge_approve_device(%L, gen_random_uuid(), %L, %L, false)', t139.u(100), (select pass_id from tok where seat = i), d));
  end loop;
end $$;
select is((select count(*)::int from app.judge_devices where state = 'approved'), 9, 'nine phones approved');

-- ============ the match: two subjects, nine judges ============
select is(t139.org_call(t139.u(1), format('select public.judge_unit_open(%L, gen_random_uuid(), %L, ''match'', %L, ''Final'', %L)', t139.u(100), t139.u(300), t139.u(900),
  '[{"key":"left","label":"Ada"},{"key":"right","label":"Bo"}]')) like 'ERR%', false, 'a format opens the match for judging');
create temp table unit as select id from app.judge_units where event_id = t139.u(300);
grant all on unit to public;
create function t139.me(n int) returns jsonb language sql as $$
  select t139.door(format('select public.judge_door_me(%s, %s)', t139.th(t139.tk(n)), t139.dh('p' || n)))::jsonb
$$;
-- each judge is handed the sheet of their own role and nothing of any other judge
select is(t139.me(3) -> 'units' -> 0 -> 'definition' ->> 'key', 'sens_v1', 'a sensory judge gets the sensory sheet');
select is(t139.me(7) -> 'units' -> 0 -> 'definition' ->> 'key', 'tech_v1', 'a technical judge gets the technical sheet');
select is((select count(*)::int from tok t where t.seat <> 3 and t139.me(3)::text like '%' || t.token || '%'), 0, 'a judge''s view holds no other judge''s token');
select is(t139.me(3)::text like '%Judge 4%' or t139.me(3)::text like '%Judge 7%', false, 'nor any other judge''s name');

create function t139.submit(seat int, subj text, ans text, op uuid default gen_random_uuid()) returns text language sql as $$
  select t139.door(format('select public.judge_door_submit(%s, %s, %L, %L, %L, %L)', t139.th(t139.tk(seat)), t139.dh('p' || seat), op, (select id from unit), subj, ans))
$$;
create function t139.answer(seat int, subj text) returns text language sql immutable as $$
  select case when seat <= 5 and seat > 1 then format('{"taste": %s}', 3 + (seat + (subj = 'right')::int) % 5)
              else format('{"clean": %s}', 4 + (seat + (subj = 'right')::int) % 6) end
$$;

-- drafts are private to their seat
select is(t139.door(format('select public.judge_door_save_draft(%s, %s, gen_random_uuid(), %L, ''left'', 1, %L)', t139.th(t139.tk(3)), t139.dh('p3'), (select id from unit), '{"taste": 7}')) like '%"saved"%', true, 'a judge saves a draft');
select is(t139.me(4)::text like '%"taste": 7%' or t139.me(4)::text like '%"taste":7%', false, 'another judge never sees that draft');
select is(t139.me(3) -> 'units' -> 0 -> 'own' -> 'left' -> 'answers' ->> 'taste', '7', 'the judge sees their own draft after a reload');

-- seats 2..9 submit the LEFT subject only; seat 1 (head) has not scored at all
do $$
declare i int;
begin
  for i in 2 .. 9 loop
    perform t139.submit(i, 'left', t139.answer(i, 'left'));
  end loop;
end $$;
select is(app.judge_unit_progress((select id from unit)) ->> 'complete', 'false', 'eight judges on one subject of two is not all in');
select is(app.judge_unit_progress((select id from unit))::text ~ '(taste|clean|answers|points|score)', false, 'what the organiser sees before everyone is in carries no points or answers');
select is(t139.org_call(t139.u(1), format('select public.judge_review_sheets(%L, %L)', t139.u(100), (select id from unit))) like 'ERR|P0001|not_all_in%', true, 'the organiser cannot review sheets before all are in');
select is(t139.org_call(t139.u(1), format('select public.judge_unit_adopt(%L, %L)', t139.u(100), (select id from unit))) like 'ERR|P0001|not_all_in%', true, 'nor adopt them');
select is(t139.org_call(t139.u(1), format('select public.judge_unit_mark_confirmed(%L, gen_random_uuid(), %L)', t139.u(100), (select id from unit))) like 'ERR|P0001|not_all_in%', true, 'nor confirm them');
select is(t139.door(format('select public.judge_door_head_view(%s, %s, null)', t139.th(t139.tk(1)), t139.dh('p1'))), 'ERR|42501|grant_required', 'the head judge cannot read other judges'' sheets yet');
select is(t139.door(format('select public.judge_door_reopen_seat(%s, %s, gen_random_uuid(), %L, ''left'', 3, ''retaste'')', t139.th(t139.tk(1)), t139.dh('p1'), (select id from unit))), 'ERR|42501|grant_required', 'and cannot reopen anyone before every judge has scored every subject');
select is(t139.door(format('select public.judge_door_reopen_seat(%s, %s, gen_random_uuid(), %L, ''left'', 3, ''retaste'')', t139.th(t139.tk(6)), t139.dh('p6'), (select id from unit))), 'ERR|42501|grant_required', 'a technical judge cannot reopen anyone at all');

-- the rest of the panel finishes the second subject and the head judge scores both
do $$
declare i int;
begin
  for i in 2 .. 9 loop
    perform t139.submit(i, 'right', t139.answer(i, 'right'));
  end loop;
  perform t139.submit(1, 'left', t139.answer(1, 'left'));
end $$;
select is(app.judge_unit_progress((select id from unit)) ->> 'complete', 'false', 'one subject still missing from the head judge');
select is(t139.submit(1, 'right', t139.answer(1, 'right')) like '%"submitted": true%', true, 'the head judge submits the last sheet');
select is(app.judge_unit_progress((select id from unit)) ->> 'complete', 'true', 'nine judges on two subjects is all in');
select is((select count(*)::int from app.judge_submissions where unit_id = (select id from unit) and state = 'submitted'), 18, 'eighteen current sheets, nine per subject');

-- ============ the finish line: the head judge may now reopen one sheet ============
select is(t139.door(format('select public.judge_door_reopen_seat(%s, %s, gen_random_uuid(), %L, ''left'', 3, ''retaste'')', t139.th(t139.tk(1)), t139.dh('p1'), (select id from unit))) like '%"ok"%', true, 'the head judge reopens seat 3''s sheet for the left subject');
select is((select count(*)::int from app.judge_submissions where unit_id = (select id from unit) and state = 'submitted'), 17, 'that sheet is no longer current (kept as superseded)');
select is(t139.submit(3, 'left', '{"taste": 5}') like '%"version": 2%', true, 'the reopened judge submits again, version 2');
select is(app.judge_unit_progress((select id from unit)) ->> 'complete', 'true', 'all in again');

-- ============ organiser review, adopt, confirm ============
select is(jsonb_array_length(t139.org_call(t139.u(1), format('select public.judge_review_sheets(%L, %L)', t139.u(100), (select id from unit)))::jsonb -> 'sheets'), 18, 'the organiser can now review all 18 current sheets');
select is((select count(*)::int from jsonb_array_elements(t139.org_call(t139.u(1), format('select public.judge_unit_adopt(%L, %L)', t139.u(100), (select id from unit)))::jsonb -> 'sheets') s
  where (s ->> 'subject_key') = 'left' and (s ->> 'seat')::int = 3 and s -> 'answers' ->> 'taste' = '5'), 1, 'adopt carries the reopened judge''s NEW answer, not the old one');
select is(t139.org_call(t139.u(1), format('select public.judge_unit_mark_confirmed(%L, gen_random_uuid(), %L)', t139.u(100), (select id from unit))) like 'ERR%', false, 'the unit is confirmed');
select is((select cardinality(used_submission_ids) from app.judge_units where id = (select id from unit)), 18, 'the confirm recorded the 18 sheets it used');
select is(t139.door(format('select public.judge_door_reopen_seat(%s, %s, gen_random_uuid(), %L, ''left'', 4, ''again'')', t139.th(t139.tk(1)), t139.dh('p1'), (select id from unit))) like 'ERR|P0001|unit_confirmed%', true, 'a confirmed unit cannot be reopened by the head judge');
select is(t139.submit(4, 'left', '{"taste": 8}') like 'ERR|P0001|unit_not_open%', true, 'and a judge cannot write to it');

-- ============ the event ends: every QR stops working ============
update public.events set ended_at = now() - interval '13 hours', ended_via = 'organiser' where id = t139.u(300);
select is((select count(*)::int from generate_series(1, 9) i where t139.door(format('select public.judge_door_me(%s, %s)', t139.th(t139.tk(i)), t139.dh('p' || i))) = 'ERR|28000|pass_unavailable'), 9, 'thirteen hours after the event ended, all nine passes answer pass_unavailable');
select is((select count(*)::int from generate_series(1, 9) i where t139.door(format('select public.judge_door_me(%s, %s)', t139.th(t139.tk(i)), t139.dh('p' || i))) = 'ERR|28000|pass_unavailable') = 9
  and t139.door(format('select public.judge_door_me(%s, %s)', t139.th('nonsense-token-nonsense-token-nonsense-token'), t139.dh('p1'))) = 'ERR|28000|pass_unavailable', true, 'identical to an unknown token');

select * from finish();
rollback;
