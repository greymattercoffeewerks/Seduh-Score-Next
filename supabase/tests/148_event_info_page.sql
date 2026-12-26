-- The competition info page (20270128100000): the two anonymous doors, the organiser's functions, the publish plan gate
-- and the rules PDF's Storage rules. The cross-organisation matrices (040, 041) and window lock (056) cover the rest.
begin;
select plan(60);

create schema t148;
grant usage on schema t148 to anon, authenticated, service_role;
create function t148.hint(stmt text) returns text language plpgsql as $$
declare h text; st text;
begin
  execute stmt;
  raise exception using errcode = 'P9999', message = 'sentinel';
exception when others then
  get stacked diagnostics h = pg_exception_hint, st = returned_sqlstate;
  if st = 'P9999' then return 'ok'; end if;
  return coalesce(nullif(h, ''), st);
end $$;
grant execute on all functions in schema t148 to anon, authenticated, service_role;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000148a1', 'info-a@test.seduh-next'),
  ('00000000-0000-0000-0000-0000000148b1', 'info-b@test.seduh-next');
insert into orgs (id, name, slug) values
  ('00000000-0000-0000-0148-00000000000a', 'Info Org A', 'info-org-a'),
  ('00000000-0000-0000-0148-00000000000b', 'Info Org B', 'info-org-b');
insert into org_members (org_id, user_id, role) values
  ('00000000-0000-0000-0148-00000000000a', '00000000-0000-0000-0000-0000000148a1', 'organiser'),
  ('00000000-0000-0000-0148-00000000000b', '00000000-0000-0000-0000-0000000148b1', 'owner');
insert into events (id, org_id, format, name) values
  ('00000000-0000-0000-0148-000000000e01', '00000000-0000-0000-0148-00000000000a', 'cup_taster', 'Info Cup'),
  ('00000000-0000-0000-0148-000000000e02', '00000000-0000-0000-0148-00000000000b', 'cup_taster', 'Other Cup');
insert into registration_settings (event_id, is_open, place_limit) values
  ('00000000-0000-0000-0148-000000000e01', true, 4);
insert into event_registrations (id, event_id, reference, contact, email, withdrawn_at) values
  ('00000000-0000-0000-0148-000000000d01', '00000000-0000-0000-0148-000000000e01', 'SS-2345-6789', '{"name":"Secret Name"}', 'one@test.seduh-next', null),
  ('00000000-0000-0000-0148-000000000d02', '00000000-0000-0000-0148-000000000e01', 'SS-9876-5432', '{"name":"Gone"}', 'two@test.seduh-next', now());

-- ============ the organiser ============
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000148b1';
select is(t148.hint($$ select public.save_event_info_page('00000000-0000-0000-0148-00000000000a', '00000000-0000-0000-0148-000000000e01', '{}') $$),
  '42501', 'another organisation cannot save the page');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000148a1';
select lives_ok($$ select public.save_event_info_page('00000000-0000-0000-0148-00000000000a', '00000000-0000-0000-0148-000000000e01',
  '{"published": false, "when": "  Sat 23 Jan  ", "venue": "Hall", "map_url": "https://maps.example/x", "about": "About",
    "contact": "hello@example.com", "briefing": "Fri 8 PM", "briefing_url": "https://meet.example/abc"}') $$,
  'an organiser (not only an owner) saves a draft');
select is((select when_text from event_info_pages where event_id = '00000000-0000-0000-0148-000000000e01'), 'Sat 23 Jan', 'text is trimmed');
select is(t148.hint($$ select public.save_event_info_page('00000000-0000-0000-0148-00000000000a', '00000000-0000-0000-0148-000000000e01',
  '{"map_url": "javascript:alert(1)"}') $$), '23514', 'a map link that is not https is refused');
select is(t148.hint($$ select public.save_event_info_page('00000000-0000-0000-0148-00000000000a', '00000000-0000-0000-0148-000000000e01',
  '{"briefing_url": "https://x.example/\"><script>"}') $$), '23514', 'a briefing link with quotes or brackets is refused');
select throws_ok($$ update event_info_pages set is_published = true $$, '42501', null, 'no direct write to the page');
select throws_ok($$ insert into event_info_updates (event_id, body) values ('00000000-0000-0000-0148-000000000e01', 'x') $$,
  '42501', null, 'no direct write to updates');
select is(t148.hint($$ select public.post_event_info_update('00000000-0000-0000-0148-00000000000a', '00000000-0000-0000-0148-000000000e01', '   ') $$),
  'info_update_length', 'an empty update is refused');
select lives_ok($$ select public.post_event_info_update('00000000-0000-0000-0148-00000000000a', '00000000-0000-0000-0148-000000000e01', 'Briefing moved') $$,
  'an update is posted');
reset role;

-- ============ anon, while unpublished ============
set local role anon;
select is(public.public_event_info('info-org-a', '00000000-0000-0000-0148-000000000e01'), null, 'an unpublished page is nothing');
select is(public.public_event_briefing_link('info-org-a', '00000000-0000-0000-0148-000000000e01', 'SS-2345-6789'), null,
  '...and gives no briefing link even with a good reference');
select throws_ok($$ select * from event_info_pages $$, '42501', null, 'anon cannot read the table');
select throws_ok($$ select * from event_info_updates $$, '42501', null, 'anon cannot read updates');
select is((public.public_registration_form('info-org-a', '00000000-0000-0000-0148-000000000e01') ->> 'info_page')::boolean, false,
  'the form does not link to an unpublished page');
select is((public.public_registration_form('info-org-a', '00000000-0000-0000-0148-000000000e01') ->> 'taken')::int, 1,
  'taken counts only registrations holding a place');
select is((public.public_registration_form('info-org-a', '00000000-0000-0000-0148-000000000e01') ->> 'place_limit')::int, 4,
  'the form gives the place limit');
reset role;

-- ============ publish ============
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000148a1';
select lives_ok($$ select public.save_event_info_page('00000000-0000-0000-0148-00000000000a', '00000000-0000-0000-0148-000000000e01',
  '{"published": true, "about": "About", "briefing_url": "https://meet.example/abc"}') $$, 'published');
reset role;

set local role anon;
select is(public.public_event_info('info-org-a', '00000000-0000-0000-0148-000000000e01') ->> 'event_name', 'Info Cup', 'the published page is public');
select is(public.public_event_info('info-org-b', '00000000-0000-0000-0148-000000000e01'), null, 'not under another organisation''s slug');
select ok(public.public_event_info('info-org-a', '00000000-0000-0000-0148-000000000e01')::text !~ 'meet\.example',
  'the page never carries the briefing link');
select ok(public.public_event_info('info-org-a', '00000000-0000-0000-0148-000000000e01')::text !~ 'Secret Name|one@test|SS-2345',
  'nor any registrant''s name, email or reference');
select is((public.public_event_info('info-org-a', '00000000-0000-0000-0148-000000000e01') ->> 'taken')::int, 1, 'it shows the total taken');
select is(jsonb_array_length(public.public_event_info('info-org-a', '00000000-0000-0000-0148-000000000e01') -> 'updates'), 1, 'and the update');
select is((public.public_registration_form('info-org-a', '00000000-0000-0000-0148-000000000e01') ->> 'info_page')::boolean, true,
  'the form links to a published page');
select is(public.public_event_briefing_link('info-org-a', '00000000-0000-0000-0148-000000000e01', ' ss-2345-6789 '),
  'https://meet.example/abc', 'a registered person''s reference gives the link');
select is(public.public_event_briefing_link('info-org-a', '00000000-0000-0000-0148-000000000e01', 'SS-2345-6788'), null, 'a wrong reference does not');
select is(public.public_event_briefing_link('info-org-a', '00000000-0000-0000-0148-000000000e01', 'SS-9876-5432'), null, 'nor a withdrawn one');
select is(public.public_event_briefing_link('info-org-b', '00000000-0000-0000-0148-000000000e01', 'SS-2345-6789'), null, 'nor another slug');
select is(public.public_event_briefing_link('info-org-b', '00000000-0000-0000-0148-000000000e02', 'SS-2345-6789'), null, 'nor another event');
reset role;

-- ============ hiding places ============
update event_info_pages set show_places = false where event_id = '00000000-0000-0000-0148-000000000e01';
set local role anon;
select is(public.public_event_info('info-org-a', '00000000-0000-0000-0148-000000000e01') ->> 'taken', null, 'places hidden: no count');
select is(public.public_event_info('info-org-a', '00000000-0000-0000-0148-000000000e01') ->> 'place_limit', null, '...and no limit');
reset role;

-- the form obeys the same tick
set local role anon;
select is(public.public_registration_form('info-org-a', '00000000-0000-0000-0148-000000000e01') ->> 'taken', null,
  'places hidden: the form gets no count either');
select is(public.public_registration_form('info-org-a', '00000000-0000-0000-0148-000000000e01') ->> 'place_limit', null,
  '...no limit');
select is(public.public_registration_form('info-org-a', '00000000-0000-0000-0148-000000000e01') ->> 'places_left', null,
  '...and no places left');
reset role;
update event_info_pages set show_places = true, is_published = false where event_id = '00000000-0000-0000-0148-000000000e01';
update registration_settings set place_limit = null where event_id = '00000000-0000-0000-0148-000000000e01';
set local role anon;
select is(public.public_registration_form('info-org-a', '00000000-0000-0000-0148-000000000e01') ->> 'taken', null,
  'no limit and no published page: no count');
reset role;
update event_info_pages set is_published = true where event_id = '00000000-0000-0000-0148-000000000e01';
set local role anon;
select is((public.public_registration_form('info-org-a', '00000000-0000-0000-0148-000000000e01') ->> 'taken')::int, 1,
  'no limit but a published page: the count shows');
reset role;

-- at most 30 updates on a page (one is already there)
insert into event_info_updates (event_id, body)
  select '00000000-0000-0000-0148-000000000e01', 'u' || i from generate_series(1, 29) i;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000148a1';
select is(t148.hint($$ select public.post_event_info_update('00000000-0000-0000-0148-00000000000a', '00000000-0000-0000-0148-000000000e01', 'one too many') $$),
  'info_update_limit', 'a 31st update is refused');
reset role;

-- ============ the plan gate ============
update app.entitlement_keys set enforced = true where key = 'registration_page';
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000148b1';
select is(t148.hint($$ select public.save_event_info_page('00000000-0000-0000-0148-00000000000b', '00000000-0000-0000-0148-000000000e02', '{"published": true}') $$),
  'entitlement_required', 'publishing needs the registration page plan');
select lives_ok($$ select public.save_event_info_page('00000000-0000-0000-0148-00000000000b', '00000000-0000-0000-0148-000000000e02', '{"published": false}') $$,
  'saving a draft does not');
reset role;
update app.entitlement_keys set enforced = false where key = 'registration_page';

-- ============ the rules PDF ============
select results_eq($$ select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'event-rules' $$,
  $$ values (true, 5242880::bigint, array['application/pdf']) $$, 'the bucket: public read, 5 MB, PDF only');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000148a1';
select lives_ok($$ insert into storage.objects (bucket_id, name) values ('event-rules',
  '00000000-0000-0000-0148-00000000000a/00000000-0000-0000-0148-000000000e01/00000000-0000-0000-0148-0000000000f1.pdf') $$,
  'a member uploads into their own event''s folder');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('event-rules',
  '00000000-0000-0000-0148-00000000000a/00000000-0000-0000-0148-000000000e02/00000000-0000-0000-0148-0000000000f2.pdf') $$,
  '42501', null, 'not under another organisation''s event');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000148b1';
select is((select count(*)::int from storage.objects where bucket_id = 'event-rules'), 0, 'another organisation lists nothing');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('event-rules',
  '00000000-0000-0000-0148-00000000000a/00000000-0000-0000-0148-000000000e01/00000000-0000-0000-0148-0000000000f3.pdf') $$,
  '42501', null, 'and cannot upload into ours');
select is(t148.hint($$ select public.set_event_info_rules('00000000-0000-0000-0148-00000000000b', '00000000-0000-0000-0148-000000000e02',
  '00000000-0000-0000-0148-00000000000a/00000000-0000-0000-0148-000000000e01/00000000-0000-0000-0148-0000000000f1.pdf', 'r.pdf') $$),
  'info_rules_missing', 'nor point its page at our file');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000148a1';
select lives_ok($$ select public.set_event_info_rules('00000000-0000-0000-0148-00000000000a', '00000000-0000-0000-0148-000000000e01',
  '00000000-0000-0000-0148-00000000000a/00000000-0000-0000-0148-000000000e01/00000000-0000-0000-0148-0000000000f1.pdf', 'rules.pdf') $$,
  'the organiser attaches the uploaded file');
reset role;

-- the file cap, and nobody signed out writes
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000148a1';
select lives_ok($$ insert into storage.objects (bucket_id, name)
  select 'event-rules', '00000000-0000-0000-0148-00000000000a/00000000-0000-0000-0148-000000000e01/00000000-0000-0000-0148-0000000000a' || i || '.pdf'
    from generate_series(1, 4) i $$, 'five files fit');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('event-rules',
  '00000000-0000-0000-0148-00000000000a/00000000-0000-0000-0148-000000000e01/00000000-0000-0000-0148-0000000000a9.pdf') $$,
  '42501', null, 'a sixth does not');
reset role;
set local role anon;
select is((select count(*)::int from storage.objects where bucket_id = 'event-rules'), 0, 'anon lists nothing');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('event-rules',
  '00000000-0000-0000-0148-00000000000a/00000000-0000-0000-0148-000000000e01/00000000-0000-0000-0148-0000000000a8.pdf') $$,
  '42501', null, 'and uploads nothing');
reset role;

-- the email links to a published page only
update event_info_pages set is_published = false where event_id = '00000000-0000-0000-0148-000000000e01';
select is(app.registration_email_payload('00000000-0000-0000-0148-000000000d01') ->> 'info_path', null, 'no published page: no link');
update event_info_pages set is_published = true where event_id = '00000000-0000-0000-0148-000000000e01';
select is(app.registration_email_payload('00000000-0000-0000-0148-000000000d01') ->> 'info_path',
  'info-org-a/00000000-0000-0000-0148-000000000e01', 'a published page: its path');

-- a closed workspace serves nothing
update event_info_pages set is_published = true where event_id = '00000000-0000-0000-0148-000000000e01';
create or replace function app.event_window_locked(p_event uuid, p_at timestamptz default now()) returns boolean language sql stable security definer set search_path = '' as 'select true';
set local role anon;
select is(public.public_event_info('info-org-a', '00000000-0000-0000-0148-000000000e01'), null, 'a locked event: no page');
select is(public.public_event_briefing_link('info-org-a', '00000000-0000-0000-0148-000000000e01', 'SS-2345-6789'), null,
  '...no briefing link');
select is((public.public_registration_form('info-org-a', '00000000-0000-0000-0148-000000000e01') ->> 'info_page')::boolean, false,
  '...and the form does not link to it');
reset role;
select is(app.registration_email_payload('00000000-0000-0000-0148-000000000d01') ->> 'info_path', null, '...nor does the email');

-- ...and takes no writes
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000148a1';
select is(t148.hint($$ select public.save_event_info_page('00000000-0000-0000-0148-00000000000a', '00000000-0000-0000-0148-000000000e01', '{}') $$),
  'event_window_locked', 'locked: the page cannot be saved');
select is(t148.hint($$ select public.post_event_info_update('00000000-0000-0000-0148-00000000000a', '00000000-0000-0000-0148-000000000e01', 'late') $$),
  'event_window_locked', 'locked: no new update');
select is(t148.hint($$ select public.set_event_info_rules('00000000-0000-0000-0148-00000000000a', '00000000-0000-0000-0148-000000000e01', null, null) $$),
  'event_window_locked', 'locked: the rules cannot change');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('event-rules',
  '00000000-0000-0000-0148-00000000000a/00000000-0000-0000-0148-000000000e01/00000000-0000-0000-0148-0000000000b1.pdf') $$,
  '42501', null, 'locked: no upload');
reset role;

select * from finish();
rollback;
