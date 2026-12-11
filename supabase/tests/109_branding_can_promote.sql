-- Organiser branding BR-C1 (20261218100000): who the promote function may publish for.
begin;
select plan(18);

create schema b108;
grant usage on schema b108 to anon, authenticated;
create function b108.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-b108-' || lpad(n::text, 12, '0'))::uuid
$$;
create function b108.may(n int, org int, kind text, ev int default null) returns boolean language plpgsql as $$
declare r boolean;
begin
  perform set_config('request.jwt.claim.sub', b108.u(n)::text, true);
  set local role authenticated;
  r := public.branding_can_promote(b108.u(org), kind, case when ev is null then null else b108.u(ev) end);
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
  return r;
end $$;
grant execute on all functions in schema b108 to anon, authenticated;

insert into auth.users (id, email) values
  (b108.u(1), 'owner@b108.test'), (b108.u(2), 'organiser@b108.test'), (b108.u(3), 'stranger@b108.test');
insert into orgs (id, name, slug) values (b108.u(100), 'Alpha Coffee', 'b108-alpha'), (b108.u(200), 'Beta Coffee', 'b108-beta');
insert into org_members (org_id, user_id, role) values
  (b108.u(100), b108.u(1), 'owner'), (b108.u(100), b108.u(2), 'organiser'), (b108.u(200), b108.u(3), 'owner');
insert into events (id, org_id, format, name) values
  (b108.u(101), b108.u(100), 'cup_taster', 'Alpha one'), (b108.u(201), b108.u(200), 'cup_taster', 'Beta one');

select is((select coalesce(string_agg(r, ', ' order by r), 'none') from unnest(array['anon', 'authenticated', 'service_role', 'public']) r
            where has_function_privilege(r, 'public.branding_can_promote(uuid, text, uuid)', 'execute')), 'authenticated',
  'signed-in callers only');
select is(b108.may(1, 100, 'logo'), true, 'an owner publishes the logo');
select is(b108.may(2, 100, 'logo'), false, 'an organiser does not');
select is(b108.may(3, 100, 'logo'), false, 'nor does another organisation');
select is(b108.may(2, 100, 'banner_landscape', 101), true, 'an organiser publishes a banner');
select is(b108.may(3, 100, 'banner_portrait', 101), false, 'a stranger does not');
select is(b108.may(2, 100, 'banner_landscape', 201), false, 'not for another organisation''s event');
select is(b108.may(2, 100, 'banner_landscape'), false, 'a banner needs an event');
select is(b108.may(3, 200, 'banner_landscape', 101), false, 'nor another organisation''s event under one''s own organisation');
select is(b108.may(3, 100, 'banner_landscape', 201), false, 'nor one''s own event under another organisation');
select is(b108.may(1, 100, 'other', 101), false, 'an unknown kind is refused');

update app.entitlement_keys set enforced = true where key = 'audience_branding';
select is(b108.may(1, 100, 'logo'), false, 'no branding in the plan, no logo');
select is(b108.may(2, 100, 'banner_landscape', 101), false, '...and no banner');
insert into entitlement_grants (org_id, event_id, tier, source)
  values (b108.u(100), b108.u(101), 'per_event', 'manual');
select is(b108.may(1, 100, 'logo'), true, 'a Per-event grant allows the logo');
select is(b108.may(2, 100, 'banner_portrait', 101), true, '...and that event''s banner');

-- a Per-event window that has ended closes the event: no banner, even with the plan switch off
delete from entitlement_grants where org_id = b108.u(100);
insert into entitlement_grants (org_id, event_id, tier, source, valid_from, valid_until)
  values (b108.u(100), b108.u(101), 'per_event', 'manual', now() - interval '10 days', now() - interval '5 days');
update app.entitlement_keys set enforced = false where key = 'audience_branding';
select is(app.event_window_locked(b108.u(101)), false, 'control: with the lock off the event is open');
update app.entitlement_keys set enforced = true where key = 'event_window_lock';
select is(app.event_window_locked(b108.u(101)), true, 'control: the window lock is on');
select is(b108.may(2, 100, 'banner_landscape', 101), false, 'no banner for a closed event');

select * from finish();
rollback;
