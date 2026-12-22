-- Plan check for the Cup Taster report (migration 20270114100000, key cup_taster_report). Proves, as the REAL roles:
--   * DARK: with the key unenforced (the seed) every organisation's member gets through, whatever the plan;
--   * enforced: a Community organisation is refused with 42501 / entitlement_required / detail cup_taster_report, an
--     Annual one and one with a per_event grant get through;
--   * a stranger and an unknown event get the standard refusal (no entitlement hint: no oracle on other tenants);
--   * switching the key off again lets the Community organisation back in; anon cannot execute the door.
begin;
select plan(9);

create schema t133;
grant usage on schema t133 to anon, authenticated, service_role;

create function t133.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000133' || lpad(n::text, 4, '0'))::uuid
$$;

-- "SQLSTATE|hint|detail|message" of a statement run as a signed-in person, or 'ok'
create function t133.as_user(uid uuid, stmt text) returns text language plpgsql as $$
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
grant execute on all functions in schema t133 to anon, authenticated, service_role;

insert into auth.users (id, email) values
  (t133.u(11), 't133-c@test.seduh-next'),
  (t133.u(12), 't133-a@test.seduh-next'),
  (t133.u(13), 't133-p@test.seduh-next');
insert into orgs (id, name, slug) values
  (t133.u(100), 'T133 C', 't133-c'), (t133.u(200), 'T133 A', 't133-a'), (t133.u(300), 'T133 P', 't133-p');
insert into org_members (org_id, user_id, role) values
  (t133.u(100), t133.u(11), 'owner'), (t133.u(200), t133.u(12), 'owner'), (t133.u(300), t133.u(13), 'owner');
insert into entitlement_grants (org_id, tier, source) values (t133.u(200), 'annual', 'manual'), (t133.u(300), 'per_event', 'manual');
insert into events (id, org_id, format, name) values
  (t133.u(101), t133.u(100), 'cup_taster', 'C E1'),
  (t133.u(201), t133.u(200), 'cup_taster', 'A E1'),
  (t133.u(301), t133.u(300), 'cup_taster', 'P E1');

-- DARK
select is(t133.as_user(t133.u(11), format('select public.cup_taster_require_report(%L)', t133.u(101))), 'ok',
  'dark: a Community member gets through while the key is unenforced');

update app.entitlement_keys set enforced = true where key = 'cup_taster_report';

select is(t133.as_user(t133.u(11), format('select public.cup_taster_require_report(%L)', t133.u(101))),
  '42501|entitlement_required|cup_taster_report|entitlement_required',
  'enforced: a Community organisation is refused with the plan hint and the key');
select is(t133.as_user(t133.u(12), format('select public.cup_taster_require_report(%L)', t133.u(201))), 'ok',
  'enforced: an Annual organisation gets through');
select is(t133.as_user(t133.u(13), format('select public.cup_taster_require_report(%L)', t133.u(301))), 'ok',
  'enforced: a per_event organisation gets through');
select is(t133.as_user(t133.u(12), format('select public.cup_taster_require_report(%L)', t133.u(101))),
  '42501|||cup_taster_require_report: event not found',
  'a member of another organisation gets the standard refusal, with no plan hint');
select is(t133.as_user(t133.u(11), format('select public.cup_taster_require_report(%L)', gen_random_uuid())),
  '42501|||cup_taster_require_report: event not found',
  'an unknown event gets the same standard refusal');

update app.entitlement_keys set enforced = false where key = 'cup_taster_report';
select is(t133.as_user(t133.u(11), format('select public.cup_taster_require_report(%L)', t133.u(101))), 'ok',
  'switching the key off lets the Community organisation back in');

select is(has_function_privilege('anon', 'public.cup_taster_require_report(uuid)', 'execute'), false,
  'anon cannot execute the door');
select is(has_function_privilege('authenticated', 'public.cup_taster_require_report(uuid)', 'execute'), true,
  'signed-in callers can execute it (membership is checked inside)');

select * from finish();
rollback;
