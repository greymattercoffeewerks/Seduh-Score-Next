-- Organiser branding BR-B1 (20261215100000): the two tables' privileges, the four writers (who may call them, what they
-- accept, the entitlement and the window lock) and what the public door tells an anonymous screen.
-- Cross-organisation access is in 040 (tables) and 041 (functions).
begin;
select plan(60);

create schema b106;
grant usage on schema b106 to anon, authenticated;
create function b106.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-b106-' || lpad(n::text, 12, '0'))::uuid
$$;
-- a valid object path in an organisation's folder
create function b106.path(org int, c text, ext text default 'png') returns text language sql immutable as $$
  select b106.u(org)::text || '/' || repeat(c, 64) || '.' || ext
$$;
-- 'ok', or 'SQLSTATE hint' of what refused it
create function b106.try(stmt text) returns text language plpgsql as $$
declare v_hint text;
begin
  execute stmt;
  return 'ok';
exception when others then
  get stacked diagnostics v_hint = pg_exception_hint;
  return trim(sqlstate || ' ' || coalesce(v_hint, ''));
end $$;
create function b106.door(org int, ev int default null) returns jsonb language sql as $$
  select public.public_event_branding(b106.u(org), case when ev is null then null else b106.u(ev) end)
$$;
grant execute on all functions in schema b106 to anon, authenticated;

insert into auth.users (id, email) values
  (b106.u(1), 'owner@b106.test'), (b106.u(2), 'organiser@b106.test'), (b106.u(3), 'stranger@b106.test');
insert into orgs (id, name, slug) values (b106.u(100), 'Alpha Coffee', 'b106-alpha'), (b106.u(200), 'Beta Coffee', 'b106-beta');
insert into org_members (org_id, user_id, role) values
  (b106.u(100), b106.u(1), 'owner'), (b106.u(100), b106.u(2), 'organiser'), (b106.u(200), b106.u(3), 'owner');
insert into events (id, org_id, format, name) values
  (b106.u(101), b106.u(100), 'cup_taster', 'Alpha one'), (b106.u(102), b106.u(100), 'cup_taster', 'Alpha two'),
  (b106.u(201), b106.u(200), 'cup_taster', 'Beta one');

-- ============ privileges ============
select ok(not has_table_privilege('anon', 'public.org_branding', 'select,insert,update,delete')
      and not has_table_privilege('anon', 'public.event_branding', 'select,insert,update,delete'),
  'anon holds nothing on either table');
select ok(not has_table_privilege('authenticated', 'public.org_branding', 'insert,update,delete')
      and not has_table_privilege('authenticated', 'public.event_branding', 'insert,update,delete'),
  'a signed-in caller cannot write either table');
select ok(not has_function_privilege('anon', 'public.org_set_branding(uuid,text,text,text,text)', 'execute')
      and not has_function_privilege('anon', 'public.org_clear_branding(uuid)', 'execute')
      and not has_function_privilege('anon', 'public.event_set_banner(uuid,text,text,text)', 'execute')
      and not has_function_privilege('anon', 'public.event_clear_banner(uuid)', 'execute'),
  'anon can run none of the writers');
select ok(not has_function_privilege('authenticated', 'app.event_banner_guard(text,uuid)', 'execute'),
  'the internal guard is not callable by the API');

-- ============ nothing set ============
set local role anon;
select is(b106.door(100), null, 'nothing set: the door answers nothing for the organisation');
select is(b106.door(100, 101), null, '...or for its event');
select is(public.public_event_branding(b106.u(999), null), null, '...or for an organisation that does not exist');
reset role;

-- ============ the brand kit: owner only ============
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-b106-000000000002';
select is(b106.try($$select public.org_set_branding(b106.u(100), 'X', null, null, null)$$), '42501', 'an organiser who is not an owner is refused');
set local request.jwt.claim.sub = '00000000-0000-0000-b106-000000000003';
select is(b106.try($$select public.org_set_branding(b106.u(100), 'X', null, null, null)$$), '42501', 'another organisation''s owner is refused');

set local request.jwt.claim.sub = '00000000-0000-0000-b106-000000000001';
select is(b106.try($$select public.org_set_branding(b106.u(100), repeat('a', 61), null, null, null)$$), 'P0001 branding_invalid', 'a 61-character name');
select is(b106.try($$select public.org_set_branding(b106.u(100), E'a\nb', null, null, null)$$), 'P0001 branding_invalid', 'a control character in the name');
select is(b106.try($$select public.org_set_branding(b106.u(100), null, '#fff', null, null)$$), 'P0001 branding_invalid', 'a short colour');
select is(b106.try($$select public.org_set_branding(b106.u(100), null, 'red', null, null)$$), 'P0001 branding_invalid', 'a colour name');
select is(b106.try($$select public.org_set_branding(b106.u(100), null, null, b106.path(200, 'a'), null)$$), 'P0001 branding_invalid', 'a logo in ANOTHER organisation''s folder');
select is(b106.try($$select public.org_set_branding(b106.u(100), null, null, b106.path(100, 'a', 'svg'), null)$$), 'P0001 branding_invalid', 'an SVG logo');
select is(b106.try($$select public.org_set_branding(b106.u(100), null, null, 'https://evil.example/x.png', null)$$), 'P0001 branding_invalid', 'a URL instead of a path');
select is(b106.try($$select public.org_set_branding(b106.u(100), null, null, b106.u(100)::text || '/../' || repeat('a', 64) || '.png', null)$$), 'P0001 branding_invalid', 'a path that climbs');
select is(b106.try($$select public.org_set_branding(b106.u(100), null, null, b106.path(100, 'a'), repeat('a', 121))$$), 'P0001 branding_invalid', 'a 121-character logo alt');
select is(b106.try($$select public.org_set_branding(b106.u(100), '  Alpha  ', '#1A237E', b106.path(100, 'a'), 'Alpha logo')$$), 'ok', 'a valid kit');
select results_eq(
  $$select display_name, accent_hex, logo_alt, updated_at is not null from org_branding$$,
  $$values ('Alpha', '#1a237e', 'Alpha logo', true)$$,
  'stored trimmed and lower-cased, and the owner reads it');
set local request.jwt.claim.sub = '00000000-0000-0000-b106-000000000003';
select is((select count(*)::int from org_branding), 0, 'another organisation reads nothing');

-- ============ banners: any member ============
set local request.jwt.claim.sub = '00000000-0000-0000-b106-000000000003';
select is(b106.try($$select public.event_set_banner(b106.u(101), null, null, null)$$), '42501', 'a stranger cannot set a banner');
set local request.jwt.claim.sub = '00000000-0000-0000-b106-000000000002';
select is(b106.try($$select public.event_set_banner(b106.u(101), b106.path(200, 'b'), null, null)$$), 'P0001 branding_invalid', 'a banner in another organisation''s folder');
select is(b106.try($$select public.event_set_banner(b106.u(101), null, b106.path(200, 'b'), null)$$), 'P0001 branding_invalid', 'a portrait banner in another organisation''s folder');
select is(b106.try($$select public.event_set_banner(b106.u(101), b106.path(100, 'b'), null, repeat('a', 121))$$), 'P0001 branding_invalid', 'a 121-character banner alt');
select is(b106.try($$select public.event_set_banner(b106.u(101), b106.path(100, 'b', 'jpg'), b106.path(100, 'c', 'webp'), 'Poster')$$), 'ok', 'an organiser sets both banners');
reset role;

-- ============ the door ============
set local role anon;
select is(b106.door(100),
  jsonb_build_object('display_name', 'Alpha', 'accent_hex', '#1a237e',
    'logo_url', '/storage/v1/object/public/branding/' || b106.path(100, 'a'), 'logo_alt', 'Alpha logo',
    'banner_landscape_url', null, 'banner_portrait_url', null, 'banner_alt', null, 'sponsors', '[]'::jsonb),
  'the organisation''s answer: the kit, no banners');
select is(b106.door(100, 101),
  b106.door(100) || jsonb_build_object(
    'banner_landscape_url', '/storage/v1/object/public/branding/' || b106.path(100, 'b', 'jpg'),
    'banner_portrait_url', '/storage/v1/object/public/branding/' || b106.path(100, 'c', 'webp'),
    'banner_alt', 'Poster'),
  'its event adds the banners');
select is(b106.door(100, 102) ->> 'banner_landscape_url', null, 'another event of the same organisation has none');
select is(b106.door(200, 101), null, 'naming one organisation with another''s event answers nothing');
select is(b106.door(200), null, 'and another organisation never sees this brand');
reset role;

-- ============ defaults ============
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-b106-000000000001';
select is(b106.try($$select public.org_set_branding(b106.u(100), null, '#1a237e', null, 'orphan alt')$$), 'ok', 'a colour alone');
select results_eq($$select logo_path, logo_alt from org_branding$$, $$values (null::text, null::text)$$, 'replacing the kit clears the logo and its alt text');
reset role;
select is(b106.door(100) ->> 'display_name', 'Alpha Coffee', 'with no display name the door uses the organisation''s name');
select is(b106.door(100) ->> 'logo_url', null, 'and no logo address');

-- ============ replacing and removing ============
set local role authenticated;
select is(b106.try($$select public.event_set_banner(b106.u(101), b106.path(100, 'e'), null, null)$$), 'ok', 'replacing banners');
select results_eq($$select banner_landscape_path, banner_portrait_path, banner_alt from event_branding$$,
  $$values (b106.path(100, 'e'), null::text, null::text)$$, 'the new set replaces the old one');
select is(b106.try($$select public.org_set_branding(b106.u(100), chr(8203), null, null, null)$$), 'ok', 'a name that draws nothing');
select is((select count(*)::int from org_branding), 0, 'counts as empty: an all-empty kit removes the row');
reset role;
select is(b106.door(100), null, 'and the organisation is unbranded again');
select is(b106.door(100, 101) ->> 'display_name', null, 'banners alone put no name on screen (the identity is the owner''s)');
set local role authenticated;
select is(b106.try($$select public.event_set_banner(b106.u(101), null, null, 'alt only')$$), 'ok', 'no banner at all');
select is((select count(*)::int from event_branding), 0, 'removes the event''s row');
select is(b106.try($$select public.org_set_branding(b106.u(100), 'Alpha', null, null, null)$$), 'ok', 'a kit again');
reset role;

-- ============ the entitlement ============
update app.entitlement_keys set enforced = true where key = 'audience_branding';
select is(b106.door(100, 101), null, 'enforced: a Community organisation''s screens are unbranded');
set local role authenticated;
select is(b106.try($$select public.org_set_branding(b106.u(100), 'X', null, null, null)$$), 'P0001 branding_not_allowed', 'and it cannot set a kit');
select is(b106.try($$select public.event_set_banner(b106.u(101), null, null, null)$$), 'P0001 branding_not_allowed', 'or a banner');
reset role;

-- a Per-event grant on ONE event: the kit can be set, that event is branded, the organisation alone and others are not
insert into entitlement_grants (org_id, event_id, tier, source) values (b106.u(100), b106.u(101), 'per_event', 'manual');
set local role authenticated;
select is(b106.try($$select public.org_set_branding(b106.u(100), 'Alpha', null, null, null)$$), 'ok', 'a grant on one event is enough to set the kit');
reset role;
select is(b106.door(100, 101) ->> 'display_name', 'Alpha', 'the granted event is branded');
select is(b106.door(100, 102), null, 'an event without the grant is not');
select is(b106.door(100), null, 'nor is the organisation on its own');

-- ============ clearing never needs the entitlement ============
delete from entitlement_grants where org_id = b106.u(100);
set local role authenticated;
select is(b106.try($$select public.event_clear_banner(b106.u(101))$$), 'ok', 'a lapsed organisation can clear a banner');
select is(b106.try($$select public.org_clear_branding(b106.u(100))$$), 'ok', 'and its kit');
reset role;
select is((select count(*)::int from org_branding) + (select count(*)::int from event_branding), 0, 'both rows are gone');

-- ============ a closed Per-event window ============
update app.entitlement_keys set enforced = false where key = 'audience_branding';
set local role authenticated;
select is(b106.try($$select public.event_set_banner(b106.u(102), b106.path(100, 'd'), null, null)$$), 'ok', 'a banner on an open event');
reset role;
select ok(b106.door(100, 102) is not null, 'and the door serves it');
insert into entitlement_grants (org_id, event_id, tier, source, valid_from, valid_until)
  values (b106.u(100), b106.u(102), 'per_event', 'manual', now() - interval '6 days', now() - interval '1 day');
update app.entitlement_keys set enforced = true where key = 'event_window_lock';
select is(b106.door(100, 102), null, 'window ended: the door answers nothing for the event');
set local role authenticated;
select is(b106.try($$select public.event_set_banner(b106.u(102), null, null, null)$$), 'P0001 event_closed', 'its banners cannot be changed');
select is(b106.try($$select public.event_clear_banner(b106.u(102))$$), 'P0001 event_closed', 'or cleared');
select is((select count(*)::int from event_branding), 0, 'and the organiser reads no row of the closed event');
reset role;

select * from finish();
rollback;
