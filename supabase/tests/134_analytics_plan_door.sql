-- Plan check for the Cup Taster analytics rows (migration 20270114100000, key cup_taster_analytics). Proves:
--   * DARK: with the key unenforced a Community member gets the stage's rows;
--   * the rows are the NORMAL heats' only: a tiebreak heat's entry and result never come back;
--   * enforced: Community is refused (42501 / entitlement_required / detail cup_taster_analytics), Annual gets the rows;
--   * a stranger and an unknown stage get the standard refusal (no plan hint); anon cannot execute the door.
begin;
select plan(9);

create schema t134;
grant usage on schema t134 to anon, authenticated, service_role;

create function t134.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000134' || lpad(n::text, 4, '0'))::uuid
$$;

-- Runs `select <expr>` as a signed-in person: the value as text, or "SQLSTATE|hint|detail|message".
create function t134.as_user(uid uuid, expr text) returns text language plpgsql as $$
declare res text; h text; d text; m text;
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', uid)::text, true);
  perform set_config('request.jwt.claim.sub', uid::text, true);
  begin
    execute 'select (' || expr || ')::text' into res;
  exception when others then
    get stacked diagnostics h = pg_exception_hint, d = pg_exception_detail, m = message_text;
    res := sqlstate || '|' || coalesce(h, '') || '|' || coalesce(d, '') || '|' || m;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return res;
end $$;
grant execute on all functions in schema t134 to anon, authenticated, service_role;

insert into auth.users (id, email) values
  (t134.u(11), 't134-c@test.seduh-next'),
  (t134.u(12), 't134-a@test.seduh-next');
insert into orgs (id, name, slug) values (t134.u(100), 'T134 C', 't134-c'), (t134.u(200), 'T134 A', 't134-a');
insert into org_members (org_id, user_id, role) values
  (t134.u(100), t134.u(11), 'owner'), (t134.u(200), t134.u(12), 'owner');
insert into entitlement_grants (org_id, tier, source) values (t134.u(200), 'annual', 'manual');
insert into events (id, org_id, format, name) values
  (t134.u(101), t134.u(100), 'cup_taster', 'C E1'), (t134.u(201), t134.u(200), 'cup_taster', 'A E1');
insert into event_entries (id, event_id, display_name) values
  (t134.u(102), t134.u(101), 'Cupper 1'), (t134.u(103), t134.u(101), 'Cupper 2'), (t134.u(202), t134.u(201), 'Cupper A');
insert into ct_stages (id, event_id, kind, ordinal, set_count, duration_secs) values
  (t134.u(104), t134.u(101), 'prelims', 1, 1, 480), (t134.u(204), t134.u(201), 'prelims', 1, 1, 480);
insert into ct_sets (id, stage_id, position) values (t134.u(105), t134.u(104), 1), (t134.u(205), t134.u(204), 1);
insert into ct_heats (id, stage_id, heat_number, kind, duration_secs) values
  (t134.u(106), t134.u(104), 1, 'normal', 480),
  (t134.u(107), t134.u(104), 1, 'tiebreak', 480),
  (t134.u(206), t134.u(204), 1, 'normal', 480);
insert into ct_heat_entries (id, heat_id, entry_id, station) values
  (t134.u(108), t134.u(106), t134.u(102), 'Table'),
  (t134.u(109), t134.u(107), t134.u(103), 'Table'),
  (t134.u(208), t134.u(206), t134.u(202), 'Table');
insert into ct_results (id, heat_entry_id, set_id, correct) values
  (t134.u(110), t134.u(108), t134.u(105), true),
  (t134.u(111), t134.u(109), t134.u(105), false),
  (t134.u(210), t134.u(208), t134.u(205), true);

-- DARK
select is(t134.as_user(t134.u(11), format('jsonb_array_length(public.cup_taster_analytics_rows(%L)->''results'')', t134.u(104))),
  '1', 'dark: a Community member gets the stage''s rows while the key is unenforced');
select is(t134.as_user(t134.u(11), format('public.cup_taster_analytics_rows(%L)->''results''->0->>''heat_entry_id''', t134.u(104))),
  t134.u(108)::text, 'only the normal heat''s result comes back, never the tiebreak heat''s');
select is(t134.as_user(t134.u(11), format('jsonb_array_length(public.cup_taster_analytics_rows(%L)->''heat_entries'')', t134.u(104))),
  '1', 'only the normal heat''s entry comes back');

update app.entitlement_keys set enforced = true where key = 'cup_taster_analytics';

select is(t134.as_user(t134.u(11), format('public.cup_taster_analytics_rows(%L)', t134.u(104))),
  '42501|entitlement_required|cup_taster_analytics|entitlement_required',
  'enforced: a Community organisation is refused with the plan hint and the key');
select is(t134.as_user(t134.u(12), format('jsonb_array_length(public.cup_taster_analytics_rows(%L)->''results'')', t134.u(204))),
  '1', 'enforced: an Annual organisation gets its rows');
select is(t134.as_user(t134.u(12), format('public.cup_taster_analytics_rows(%L)', t134.u(104))),
  '42501|||cup_taster_analytics_rows: stage not found',
  'a member of another organisation gets the standard refusal, with no plan hint');
select is(t134.as_user(t134.u(11), format('public.cup_taster_analytics_rows(%L)', gen_random_uuid())),
  '42501|||cup_taster_analytics_rows: stage not found',
  'an unknown stage gets the same standard refusal');

select is(has_function_privilege('anon', 'public.cup_taster_analytics_rows(uuid)', 'execute'), false,
  'anon cannot execute the door');
select is(has_function_privilege('authenticated', 'public.cup_taster_analytics_rows(uuid)', 'execute'), true,
  'signed-in callers can execute it (membership is checked inside)');

select * from finish();
rollback;
