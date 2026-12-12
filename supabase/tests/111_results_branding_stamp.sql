-- Organiser branding BR-F3 (20261221100000): the organiser's logo and the event's sponsors are stamped into a published
-- result (the printed sheet is a frozen copy). What is stamped, from where, under which plan, that a publisher cannot
-- plant them, that a republish refreshes them, and that the sweep keeps a logo a published result still shows.
begin;
select plan(19);

create schema b111;
grant usage on schema b111 to anon, authenticated;
create function b111.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-b111-' || lpad(n::text, 12, '0'))::uuid
$$;
create function b111.path(org int, c text, ext text default 'png') returns text language sql immutable as $$
  select b111.u(org)::text || '/' || repeat(c, 64) || '.' || ext
$$;
create function b111.url(org int, c text) returns text language sql immutable as $$
  select '/storage/v1/object/public/branding/' || b111.path(org, c)
$$;
grant execute on all functions in schema b111 to anon, authenticated;

insert into orgs (id, name, slug) values (b111.u(100), 'Alpha Coffee', 'b111-alpha'), (b111.u(200), 'Beta Coffee', 'b111-beta');
insert into events (id, org_id, format, name) values
  (b111.u(101), b111.u(100), 'cup_taster', 'Alpha one'), (b111.u(102), b111.u(100), 'cup_taster', 'Alpha two'),
  (b111.u(103), b111.u(100), 'cup_taster', 'Alpha three'),
  (b111.u(201), b111.u(200), 'cup_taster', 'Beta one');
insert into org_branding (org_id, display_name, logo_path, logo_alt) values (b111.u(100), 'Alpha', b111.path(100, 'a'), 'Alpha roasters');
insert into event_sponsors (event_id, org_id, position, name, logo_path) values
  (b111.u(101), b111.u(100), 2, 'Second', b111.path(100, 'c')),
  (b111.u(101), b111.u(100), 1, 'First', b111.path(100, 'b'));

-- ============ what is stamped ============
insert into public_results (org_id, event_id, payload) values (b111.u(100), b111.u(101), '{"eventName":"Alpha one"}');
select is((select payload ->> 'org_logo_url' from public_results where event_id = b111.u(101)), b111.url(100, 'a'),
  'the organiser''s logo address, in the door''s relative form');
select is((select payload ->> 'org_logo_alt' from public_results where event_id = b111.u(101)), 'Alpha roasters', 'and its description');
select is((select payload -> 'org_sponsors' from public_results where event_id = b111.u(101)),
  jsonb_build_array(jsonb_build_object('name', 'First', 'logo_url', b111.url(100, 'b')),
                    jsonb_build_object('name', 'Second', 'logo_url', b111.url(100, 'c'))),
  'the sponsors, name and logo address only, in show order');
select is((select payload ->> 'eventName' from public_results where event_id = b111.u(101)), 'Alpha one', 'the rest of the payload is kept');

-- ============ an event with nothing to show ============
insert into public_results (org_id, event_id, payload) values (b111.u(100), b111.u(102), '{"eventName":"Alpha two"}');
select is((select payload ? 'org_sponsors' from public_results where event_id = b111.u(102)), false, 'no sponsors, no key');
insert into public_results (org_id, event_id, payload) values (b111.u(200), b111.u(201), '{"eventName":"Beta one"}');
select is((select payload ? 'org_logo_url' or payload ? 'org_logo_alt' or payload ? 'org_sponsors' from public_results where event_id = b111.u(201)), false,
  'an organisation with no kit and no sponsors gets nothing, and never another organisation''s');

-- ============ a publisher cannot plant them ============
update public_results set payload = '{"org_logo_url":"https://evil.example/x.png","org_sponsors":[{"name":"Planted","logo_url":"https://evil.example/y.png"}]}'
  where event_id = b111.u(201);
select is((select payload ? 'org_logo_url' or payload ? 'org_sponsors' from public_results where event_id = b111.u(201)), false,
  'planted keys are dropped, not kept');
update public_results set payload = jsonb_set(payload, '{org_sponsors}', '[{"name":"Planted","logo_url":"https://evil.example/y.png"}]')
  where event_id = b111.u(101);
select is((select payload -> 'org_sponsors' -> 0 ->> 'name' from public_results where event_id = b111.u(101)), 'First',
  'and a planted list is replaced by the real one');

-- the same keys planted on the FIRST write are dropped too
insert into public_results (org_id, event_id, payload) values (b111.u(100), b111.u(103),
  '{"org_logo_url":"https://evil.example/x.png","org_logo_alt":"evil","org_sponsors":[{"name":"Planted","logo_url":"https://evil.example/y.png"}]}');
select is((select payload::text like '%evil%' or payload ? 'org_sponsors' from public_results where event_id = b111.u(103)), false,
  'planted keys on an insert are dropped as well (the organisation''s own logo is stamped in their place)');

-- ============ plan rules and republish ============
update app.entitlement_keys set enforced = true where key = 'audience_branding_plus';
update public_results set payload = payload where event_id = b111.u(101);
select is((select payload ? 'org_sponsors' from public_results where event_id = b111.u(101)), false,
  'without Branding+ a republish stamps no sponsors');
select is((select payload ->> 'org_logo_url' from public_results where event_id = b111.u(101)), b111.url(100, 'a'),
  'but the logo, which needs only the base key, stays');
-- the logo needs the base key: denied, a republish stamps neither the logo nor the sponsors
update app.entitlement_keys set enforced = true where key = 'audience_branding';
update public_results set payload = payload where event_id = b111.u(101);
select is((select payload ? 'org_logo_url' or payload ? 'org_logo_alt' or payload ? 'org_sponsors' from public_results where event_id = b111.u(101)), false,
  'without the base branding key a republish stamps no logo (and no sponsors)');
update app.entitlement_keys set enforced = false where key in ('audience_branding', 'audience_branding_plus');
delete from event_sponsors where event_id = b111.u(101);
update public_results set payload = payload where event_id = b111.u(101);
select is((select payload ? 'org_sponsors' from public_results where event_id = b111.u(101)), false, 'a republish after clearing drops them');

-- ============ the sweep ============
insert into event_sponsors (event_id, org_id, position, name, logo_path) values (b111.u(102), b111.u(100), 1, 'Late', b111.path(100, 'd'));
update public_results set payload = payload where event_id = b111.u(102);
delete from event_sponsors where event_id = b111.u(102);
insert into storage.objects (bucket_id, name, owner, metadata, created_at, updated_at)
  values ('branding', b111.path(100, 'd'), null, '{}', now() - interval '3 days', now() - interval '3 days'),
         ('branding', b111.path(100, 'e'), null, '{}', now() - interval '3 days', now() - interval '3 days');
select ok(not exists (select 1 from public.branding_orphans(1000) o where o.name = b111.path(100, 'd')),
  'a logo a published result still shows is not swept, though no sponsor row points at it any more');
select ok(exists (select 1 from public.branding_orphans(1000) o where o.name = b111.path(100, 'e')),
  'a logo nothing points at is');

-- a republish picks up a changed logo and description
update org_branding set logo_path = b111.path(100, 'f'), logo_alt = 'New alt' where org_id = b111.u(100);
update public_results set payload = payload where event_id = b111.u(101);
select is((select payload ->> 'org_logo_url' from public_results where event_id = b111.u(101)), b111.url(100, 'f'), 'a republish stamps the new logo');
select is((select payload ->> 'org_logo_alt' from public_results where event_id = b111.u(101)), 'New alt', 'and its new description');
-- the organiser then changes the logo again; the published copy still shows 'f', so the sweep must keep it
update org_branding set logo_path = b111.path(100, 'a') where org_id = b111.u(100);
insert into storage.objects (bucket_id, name, owner, metadata, created_at, updated_at)
  values ('branding', b111.path(100, 'f'), null, '{}', now() - interval '3 days', now() - interval '3 days');
select ok(not exists (select 1 from public.branding_orphans(1000) o where o.name = b111.path(100, 'f')),
  'a logo only a published result still shows is not swept');
delete from public_results where event_id = b111.u(101);
select ok(exists (select 1 from public.branding_orphans(1000) o where o.name = b111.path(100, 'f')),
  'once that result is unpublished, it is');

select * from finish();
rollback;
