-- Organiser branding BR-F2 (20261220100000): an event's sponsors. Who may set them, what they accept, the permission tick
-- (kept per logo), the Branding+ key, what the public door shows, the closed window, the promote question and the sweep.
-- Cross-organisation access is in 040 (table) and 041 (functions).
begin;
select plan(36);

create schema b110;
grant usage on schema b110 to anon, authenticated;
create function b110.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-b110-' || lpad(n::text, 12, '0'))::uuid
$$;
create function b110.path(org int, c text, ext text default 'png') returns text language sql immutable as $$
  select b110.u(org)::text || '/' || repeat(c, 64) || '.' || ext
$$;
create function b110.try(stmt text) returns text language plpgsql as $$
declare v_hint text;
begin
  execute stmt;
  return 'ok';
exception when others then
  get stacked diagnostics v_hint = pg_exception_hint;
  return trim(sqlstate || ' ' || coalesce(v_hint, ''));
end $$;
-- a one-sponsor list with the tick; a list is jsonb
create function b110.one(org int, c text, nm text, tick boolean default true) returns jsonb language sql immutable as $$
  select jsonb_build_array(jsonb_build_object('name', nm, 'logo_path', b110.path(org, c), 'permission', tick))
$$;
create function b110.door(org int, ev int) returns jsonb language sql as $$
  select public.public_event_branding(b110.u(org), b110.u(ev))
$$;
grant execute on all functions in schema b110 to anon, authenticated;

insert into auth.users (id, email) values
  (b110.u(1), 'owner@b110.test'), (b110.u(2), 'organiser@b110.test'), (b110.u(3), 'stranger@b110.test');
insert into orgs (id, name, slug) values (b110.u(100), 'Alpha Coffee', 'b110-alpha'), (b110.u(200), 'Beta Coffee', 'b110-beta');
insert into org_members (org_id, user_id, role) values
  (b110.u(100), b110.u(1), 'owner'), (b110.u(100), b110.u(2), 'organiser'), (b110.u(200), b110.u(3), 'owner');
insert into events (id, org_id, format, name) values
  (b110.u(101), b110.u(100), 'cup_taster', 'Alpha one'), (b110.u(102), b110.u(100), 'cup_taster', 'Alpha two'),
  (b110.u(201), b110.u(200), 'cup_taster', 'Beta one');
-- the organisation has a kit, so the door has something to say
insert into org_branding (org_id, display_name) values (b110.u(100), 'Alpha');

-- ============ privileges ============
select ok(not has_table_privilege('anon', 'public.event_sponsors', 'select,insert,update,delete')
      and not has_table_privilege('authenticated', 'public.event_sponsors', 'insert,update,delete'),
  'anon holds nothing, and a signed-in caller cannot write the table');
select ok(not has_function_privilege('anon', 'public.event_set_sponsors(uuid,jsonb)', 'execute')
      and not has_function_privilege('anon', 'public.event_clear_sponsors(uuid)', 'execute'),
  'anon can run neither writer');

-- ============ the writers: who, and what they accept ============
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-b110-000000000003';
select is(b110.try($$select public.event_set_sponsors(b110.u(101), '[]'::jsonb)$$), '42501', 'a stranger cannot set sponsors');
set local request.jwt.claim.sub = '00000000-0000-0000-b110-000000000002';
select is(b110.try($$select public.event_set_sponsors(b110.u(101), null)$$), 'P0001 branding_invalid', 'no list');
select is(b110.try($$select public.event_set_sponsors(b110.u(101), '{}'::jsonb)$$), 'P0001 branding_invalid', 'an object, not a list');
select is(b110.try($$select public.event_set_sponsors(b110.u(101), b110.one(100, 'a', repeat('n', 61)))$$), 'P0001 branding_invalid', 'a 61-character name');
select is(b110.try($$select public.event_set_sponsors(b110.u(101), b110.one(100, 'a', E'a\nb'))$$), 'P0001 branding_invalid', 'a control character in the name');
select is(b110.try($$select public.event_set_sponsors(b110.u(101), b110.one(100, 'a', '   '))$$), 'P0001 branding_invalid', 'a blank name');
select is(b110.try($$select public.event_set_sponsors(b110.u(101), b110.one(200, 'a', 'Rival'))$$), 'P0001 branding_invalid', 'a logo in ANOTHER organisation''s folder');
select is(b110.try($$select public.event_set_sponsors(b110.u(101), jsonb_build_array(jsonb_build_object('name', 'X', 'logo_path', b110.path(100, 'a', 'svg'), 'permission', true)))$$), 'P0001 branding_invalid', 'an SVG logo');
select is(b110.try($$select public.event_set_sponsors(b110.u(101), jsonb_build_array(jsonb_build_object('name', 'X', 'logo_path', 'https://evil.example/x.png', 'permission', true)))$$), 'P0001 branding_invalid', 'a URL instead of a path');
select is(b110.try($$select public.event_set_sponsors(b110.u(101), (select jsonb_agg(jsonb_build_object('name', 's' || n, 'logo_path', b110.path(100, 'a'), 'permission', true)) from generate_series(1, 13) n))$$), 'P0001 branding_invalid', 'thirteen sponsors');
select is(b110.try($$select public.event_set_sponsors(b110.u(101), b110.one(100, 'a', 'Acme', false))$$), 'P0001 sponsor_permission', 'a logo without the tick');
select is(b110.try($$select public.event_set_sponsors(b110.u(101), jsonb_build_array(jsonb_build_object('name', 'Acme', 'logo_path', b110.path(100, 'a'))))$$), 'P0001 sponsor_permission', 'a logo with no tick at all');
select is((select count(*)::int from event_sponsors), 0, 'nothing was written by the refusals');

-- twelve is allowed, in order
select is(b110.try($$select public.event_set_sponsors(b110.u(101), (select jsonb_agg(jsonb_build_object('name', 's' || n, 'logo_path', b110.path(100, to_hex(n)), 'permission', true) order by n) from generate_series(1, 12) n))$$), 'ok', 'twelve sponsors');
select is((select string_agg(name, ',' order by position) from event_sponsors where event_id = b110.u(101)),
  's1,s2,s3,s4,s5,s6,s7,s8,s9,s10,s11,s12', 'stored in the order given');

-- the tick is kept per logo: another member saving the list again does not re-sign an unchanged logo
reset role;
update event_sponsors set permission_at = now() - interval '3 days', permission_by = b110.u(1) where event_id = b110.u(101);
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-b110-000000000002';
select is(b110.try($$select public.event_set_sponsors(b110.u(101), jsonb_build_array(
  jsonb_build_object('name', 'Renamed', 'logo_path', b110.path(100, 'a')),
  jsonb_build_object('name', 'New', 'logo_path', b110.path(100, 'e'), 'permission', true)))$$), 'ok',
  'an unchanged logo needs no new tick; a new one needs its own');
reset role;
select results_eq(
  $$select name, permission_by, permission_at < now() - interval '2 days' from event_sponsors where event_id = b110.u(101) order by position$$,
  $$values ('Renamed', b110.u(1), true), ('New', b110.u(2), false)$$,
  'the old logo kept who ticked and when; the new one records the saver');
select results_eq($$select count(*)::int from event_sponsors where event_id = b110.u(101)$$, $$values (2)$$, 'the list was replaced, not added to');

-- ============ the door ============
set local role anon;
select is(b110.door(100, 101) -> 'sponsors',
  jsonb_build_array(
    jsonb_build_object('name', 'Renamed', 'logo_url', '/storage/v1/object/public/branding/' || b110.path(100, 'a')),
    jsonb_build_object('name', 'New', 'logo_url', '/storage/v1/object/public/branding/' || b110.path(100, 'e'))),
  'the door lists name and logo address, in order, and nothing about who ticked');
select is(b110.door(100, 102) -> 'sponsors', '[]'::jsonb, 'an event with no sponsors has an empty list');
reset role;

-- ============ the Branding+ key ============
update app.entitlement_keys set enforced = true where key = 'audience_branding_plus';
select is(b110.door(100, 101) -> 'sponsors', '[]'::jsonb, 'enforced, a plan without the key: the door shows no sponsors (the rest of the brand stays)');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-b110-000000000001';
select is(b110.try($$select public.event_set_sponsors(b110.u(101), b110.one(100, 'a', 'Acme'))$$), 'P0001 branding_not_allowed', 'and it cannot be set');
select is(b110.try($$select public.event_clear_sponsors(b110.u(101))$$), 'ok', 'but it can always be cleared');
reset role;
select is((select count(*)::int from event_sponsors where event_id = b110.u(101)), 0, 'cleared');
insert into entitlement_grants (org_id, tier, source) values (b110.u(100), 'annual', 'manual');
set local role authenticated;
select is(b110.try($$select public.event_set_sponsors(b110.u(101), b110.one(100, 'a', 'Acme'))$$), 'ok', 'an Annual grant allows it');
reset role;
select is(jsonb_array_length(b110.door(100, 101) -> 'sponsors'), 1, 'and the door shows it');

-- ============ the promote question and the sweep ============
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-b110-000000000002';
select ok(public.branding_can_promote(b110.u(100), 'sponsor_logo', b110.u(101)), 'a member may publish a sponsor logo for an open event');
select ok(not public.branding_can_promote(b110.u(100), 'sponsor_logo', null), 'but not without an event');
set local request.jwt.claim.sub = '00000000-0000-0000-b110-000000000003';
select ok(not public.branding_can_promote(b110.u(100), 'sponsor_logo', b110.u(101)), 'and a stranger may not');
reset role;
delete from entitlement_grants where org_id = b110.u(100);
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-b110-000000000002';
select ok(not public.branding_can_promote(b110.u(100), 'sponsor_logo', b110.u(101)), 'a plan without the key may not');
reset role;
insert into storage.objects (bucket_id, name, owner, metadata, created_at, updated_at)
  values ('branding', b110.path(100, 'a'), null, '{}', now() - interval '3 days', now() - interval '3 days');
select ok(not exists (select 1 from public.branding_orphans(1000) o where o.name = b110.path(100, 'a')),
  'a logo a sponsor still points at is not swept');
delete from event_sponsors;
select ok(exists (select 1 from public.branding_orphans(1000) o where o.name = b110.path(100, 'a')),
  'once no sponsor points at it, it is');

-- ============ a closed Per-event window ============
update app.entitlement_keys set enforced = false where key = 'audience_branding_plus';
insert into event_sponsors (event_id, org_id, position, name, logo_path)
  values (b110.u(102), b110.u(100), 1, 'Late', b110.path(100, 'f'));
insert into entitlement_grants (org_id, event_id, tier, source, valid_from, valid_until)
  values (b110.u(100), b110.u(102), 'per_event', 'manual', now() - interval '6 days', now() - interval '1 day');
update app.entitlement_keys set enforced = true where key = 'event_window_lock';
select is(b110.door(100, 102), null, 'window ended: the door answers nothing for the event');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-b110-000000000002';
select is(b110.try($$select public.event_set_sponsors(b110.u(102), '[]'::jsonb)$$), 'P0001 event_closed', 'and its sponsors cannot be changed');
reset role;

select * from finish();
rollback;
