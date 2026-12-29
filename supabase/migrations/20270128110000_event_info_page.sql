-- Seduh Score Next · competition info page + places bar data (owner approved the mockup, 26 Dec 2026)
--
-- Why: an organiser who takes registrations gets one public page to share: when, where, fee, rules PDF, updates and a
-- briefing link. The registration form and this page draw the same "places taken" bar.
--
-- Tables (tenant tables, scoped through event_id, parent frozen; members READ them, nobody writes them directly):
--   * event_info_pages    one row per event: published or not, the organiser's words, the rules PDF's path.
--   * event_info_updates  short dated posts ("Briefing moved to 8 PM"), at most 30 per event.
--
-- Doors:
--   * public.public_event_info(org slug, event)                anon: the published page, or null. NEVER the briefing link.
--   * public.public_event_briefing_link(org slug, event, ref)  anon: the link, only for the reference of a registration
--                                                               that still holds a place.
--   * app.registration_email_payload                          also returns info_path (the confirmation email's link).
--   * public.public_registration_form                           also returns place_limit, taken (only when the bar is
--                                                               to be shown) and info_page.
--   * organiser (members, app.registration_guard first): save_event_info_page, set_event_info_rules,
--     post_event_info_update, delete_event_info_update.
--
-- Publishing follows the registration page's plan key (registration_page), as opening registration does.
--
-- Storage: bucket event-rules, PUBLIC read by exact path (the rules are public), PDF only, 5 MB. A member uploads to
-- {org_id}/{event_id}/{uuid}.pdf and may remove files of their own organisation; at most 5 files per event. The path
-- holds two random ids but a file stays readable while it exists, published page or not. Deleting an event leaves its
-- file behind (no sweep yet).
--
-- rollback:
--   drop trigger if exists trg_event_rules_limit on storage.objects;
--   drop function if exists app.event_rules_limit();
--   drop policy if exists event_rules_insert on storage.objects;
--   drop policy if exists event_rules_read on storage.objects;
--   drop policy if exists event_rules_delete on storage.objects;
--   drop function if exists app.event_rules_allowed(text, boolean);
--   -- the bucket: empty it through the Storage API first, then
--   --   select set_config('storage.allow_delete_query', 'true', true);
--   --   delete from storage.buckets where id = 'event-rules';
--   drop function if exists public.delete_event_info_update(uuid, uuid);
--   drop function if exists public.post_event_info_update(uuid, uuid, text);
--   drop function if exists public.set_event_info_rules(uuid, uuid, text, text);
--   drop function if exists public.save_event_info_page(uuid, uuid, jsonb);
--   drop function if exists public.public_event_briefing_link(text, uuid, text);
--   drop function if exists public.public_event_info(text, uuid);
--   -- public_registration_form as it was (20261213100000), BEFORE the tables below go:
--   create or replace function public.public_registration_form(p_org_slug text, p_event_id uuid)
--   returns jsonb
--   language plpgsql
--   stable
--   security definer
--   set search_path = ''
--   as $$
--   declare
--     e public.events;
--     o public.orgs;
--     s public.registration_settings;
--     v_taken int;
--   begin
--     select * into e from public.events where id = p_event_id;
--     if not found then return null; end if;
--     select * into o from public.orgs where id = e.org_id;
--     if o.slug is distinct from p_org_slug then return null; end if;
--     select * into s from public.registration_settings where event_id = p_event_id;
--     if not found then return null; end if;
--     select count(*) into v_taken from public.event_registrations r where r.event_id = p_event_id and app.registration_holds_place(r.id);
--     return jsonb_build_object(
--       'org_name', o.name,
--       'event_name', e.name,
--       'format', e.format,
--       'is_test', e.is_test,
--       'closed_reason', app.registration_open_problem(p_event_id),
--       'closes_at', s.closes_at,
--       'places_left', case when s.place_limit is null then null else greatest(s.place_limit - v_taken, 0) end,
--       'fee', jsonb_build_object('mode', s.fee_mode, 'deadline_hours', s.fee_deadline_hours, 'note', s.fee_note,
--                                  'auto_release', s.auto_release));
--   end;
--   $$;
--   -- the email payload as it was (20261213100000), also BEFORE the tables go:
--   create or replace function app.registration_email_payload(p_registration_id uuid)
--   returns jsonb
--   language sql
--   stable
--   security definer
--   set search_path = ''
--   as $$
--     select jsonb_build_object(
--       'registration_id', r.id,
--       'to', r.email,
--       'reference', r.reference,
--       'registered_at', r.registered_at,
--       'event_name', e.name,
--       'org_name', o.name,
--       'is_test', e.is_test,
--       'fee', jsonb_build_object(
--         'mode', coalesce(s.fee_mode, 'none'),
--         'note', s.fee_note,
--         'due_at', case when s.fee_mode = 'deadline' then r.registered_at + make_interval(hours => s.fee_deadline_hours) end))
--       from public.event_registrations r
--       join public.events e on e.id = r.event_id
--       join public.orgs o on o.id = e.org_id
--       left join public.registration_settings s on s.event_id = r.event_id
--      where r.id = p_registration_id
--   $$;
--   drop table if exists event_info_updates;
--   drop table if exists event_info_pages;
--   drop function if exists app.check_event_info_page();

-- ============ tables ============

create table event_info_pages (
  event_id      uuid primary key references events(id) on delete cascade,
  is_published  boolean not null default false,
  when_text     text,
  venue_text    text,
  map_url       text,
  about         text,
  contact_text  text,
  briefing_text text,
  briefing_url  text,
  show_places   boolean not null default true,
  rules_path    text,
  rules_name    text,
  updated_at    timestamptz not null default now(),
  updated_by    uuid references auth.users(id) on delete set null,
  constraint event_info_pages_when check (char_length(when_text) between 1 and 120),
  constraint event_info_pages_venue check (char_length(venue_text) between 1 and 200),
  constraint event_info_pages_map check (char_length(map_url) <= 500 and map_url ~ '^https://[^[:space:]"<>\\]+$'),
  constraint event_info_pages_about check (char_length(about) between 1 and 2000),
  constraint event_info_pages_contact check (char_length(contact_text) between 1 and 200),
  constraint event_info_pages_briefing check (char_length(briefing_text) between 1 and 120),
  constraint event_info_pages_briefing_url check (
    char_length(briefing_url) <= 500 and briefing_url ~ '^https://[^[:space:]"<>\\]+$'),
  constraint event_info_pages_rules check ((rules_path is null) = (rules_name is null)),
  constraint event_info_pages_rules_name check (char_length(rules_name) between 1 and 120)
);
alter table event_info_pages enable row level security;

create table event_info_updates (
  id        uuid primary key default gen_random_uuid(),
  event_id  uuid not null references events(id) on delete cascade,
  body      text not null,
  posted_at timestamptz not null default now(),
  posted_by uuid references auth.users(id) on delete set null,
  constraint event_info_updates_body check (char_length(body) between 1 and 500)
);
alter table event_info_updates enable row level security;
create index event_info_updates_event_time on event_info_updates (event_id, posted_at desc);

create trigger trg_event_info_pages_set_updated_at
  before update on event_info_pages
  for each row execute function app.set_updated_at();
create trigger trg_event_info_pages_event_immutable
  before update on event_info_pages
  for each row execute function app.forbid_parent_change('event_id');
create trigger trg_event_info_updates_event_immutable
  before update on event_info_updates
  for each row execute function app.forbid_parent_change('event_id');

create policy event_info_pages_read on event_info_pages
  for select using (app.is_org_member(app.org_id_for_event(event_id)));
create policy event_info_updates_read on event_info_updates
  for select using (app.is_org_member(app.org_id_for_event(event_id)));

do $pol$
declare
  t text;
begin
  foreach t in array array['event_info_pages', 'event_info_updates'] loop
    execute format(
      'create policy %I on public.%I as restrictive for all to authenticated using (not (select app.window_lock_on()) or not coalesce((event_id) in (select app.window_locked_events()), false)) with check (not (select app.window_lock_on()) or not coalesce((event_id) in (select app.window_locked_events()), false))',
      t || '_window_lock', t);
  end loop;
end
$pol$;

revoke all on event_info_pages, event_info_updates from anon, authenticated;
grant select on event_info_pages to authenticated;
grant select on event_info_updates to authenticated;

-- Publishing is the registration page's plan key, checked on the transition (as app.check_registration_page does).
create function app.check_event_info_page()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid := app.org_id_for_event_internal(new.event_id);
  v_allowed boolean;
begin
  perform app.refuse_non_member(v_org, 'event_info_pages');
  if not new.is_published or (tg_op = 'UPDATE' and old.is_published) then
    return new;
  end if;
  begin
    v_allowed := app.has_entitlement(v_org, 'registration_page', new.event_id);
  exception when others then
    raise warning 'registration_page lookup unavailable (%)', sqlstate;
    return new;
  end;
  if v_allowed is false then
    raise exception 'entitlement_required'
      using errcode = '42501', hint = 'entitlement_required', detail = 'registration_page';
  end if;
  return new;
end;
$$;
revoke all on function app.check_event_info_page() from public, anon, authenticated, service_role;
create trigger trg_check_event_info_page
  after insert or update on event_info_pages
  for each row execute function app.check_event_info_page();

-- ============ the organiser's functions ============

-- The whole form at once. Keys: published, show_places (booleans), when, venue, map_url, about, contact,
-- briefing, briefing_url (strings; blank clears). The rules PDF has its own function.
create function public.save_event_info_page(p_org_id uuid, p_event_id uuid, p_page jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform app.registration_guard('save_event_info_page', p_org_id, p_event_id);
  if (select e.format from public.events e where e.id = p_event_id) not in ('cup_taster', 'throwdown', 'btc') then
    raise exception 'save_event_info_page: this event type does not take registrations'
      using errcode = 'P0001', hint = 'registration_format';
  end if;
  if jsonb_typeof(p_page) is distinct from 'object' or octet_length(p_page::text) > 16384 then
    raise exception 'save_event_info_page: bad page' using errcode = '22023', hint = 'registration_bad_request';
  end if;
  insert into public.event_info_pages
    (event_id, is_published, show_places, when_text, venue_text, map_url, about, contact_text, briefing_text,
     briefing_url, updated_by)
  values
    (p_event_id,
     coalesce((p_page ->> 'published')::boolean, false),
     coalesce((p_page ->> 'show_places')::boolean, true),
     nullif(app.registration_trim(p_page ->> 'when'), ''),
     nullif(app.registration_trim(p_page ->> 'venue'), ''),
     nullif(app.registration_trim(p_page ->> 'map_url'), ''),
     nullif(app.registration_trim(p_page ->> 'about'), ''),
     nullif(app.registration_trim(p_page ->> 'contact'), ''),
     nullif(app.registration_trim(p_page ->> 'briefing'), ''),
     nullif(app.registration_trim(p_page ->> 'briefing_url'), ''),
     auth.uid())
  on conflict (event_id) do update set
    is_published = excluded.is_published, show_places = excluded.show_places, when_text = excluded.when_text,
    venue_text = excluded.venue_text, map_url = excluded.map_url, about = excluded.about,
    contact_text = excluded.contact_text, briefing_text = excluded.briefing_text,
    briefing_url = excluded.briefing_url, updated_by = excluded.updated_by;
end;
$$;
revoke all on function public.save_event_info_page(uuid, uuid, jsonb) from public, anon;
grant execute on function public.save_event_info_page(uuid, uuid, jsonb) to authenticated;

-- Point the page at an uploaded PDF (null removes). The file must be in this organisation's and event's own folder.
create function public.set_event_info_rules(p_org_id uuid, p_event_id uuid, p_path text, p_name text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform app.registration_guard('set_event_info_rules', p_org_id, p_event_id);
  if p_path is not null and (
       p_path !~ ('^' || p_org_id::text || '/' || p_event_id::text || '/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.pdf$')
       or not exists (select 1 from storage.objects o where o.bucket_id = 'event-rules' and o.name = p_path)) then
    raise exception 'set_event_info_rules: that file is not there' using errcode = '22023', hint = 'info_rules_missing';
  end if;
  insert into public.event_info_pages (event_id, rules_path, rules_name, updated_by)
  values (p_event_id, p_path,
          case when p_path is not null then coalesce(nullif(left(app.registration_trim(p_name), 120), ''), 'rules.pdf') end,
          auth.uid())
  on conflict (event_id) do update set
    rules_path = excluded.rules_path, rules_name = excluded.rules_name, updated_by = excluded.updated_by;
end;
$$;
revoke all on function public.set_event_info_rules(uuid, uuid, text, text) from public, anon;
grant execute on function public.set_event_info_rules(uuid, uuid, text, text) to authenticated;

create function public.post_event_info_update(p_org_id uuid, p_event_id uuid, p_body text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_body text := app.registration_trim(coalesce(p_body, ''));
  v_id uuid;
begin
  perform app.registration_guard('post_event_info_update', p_org_id, p_event_id);
  if char_length(v_body) not between 1 and 500 then
    raise exception 'post_event_info_update: 1 to 500 characters' using errcode = '22023', hint = 'info_update_length';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('event-info-updates/' || p_event_id::text, 0));
  if (select count(*) from public.event_info_updates u where u.event_id = p_event_id) >= 30 then
    raise exception 'post_event_info_update: delete an old update first' using errcode = 'P0001', hint = 'info_update_limit';
  end if;
  insert into public.event_info_updates (event_id, body, posted_by) values (p_event_id, v_body, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.post_event_info_update(uuid, uuid, text) from public, anon;
grant execute on function public.post_event_info_update(uuid, uuid, text) to authenticated;

create function public.delete_event_info_update(p_org_id uuid, p_update_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform app.registration_guard('delete_event_info_update', p_org_id,
    (select u.event_id from public.event_info_updates u where u.id = p_update_id));
  delete from public.event_info_updates where id = p_update_id;
end;
$$;
revoke all on function public.delete_event_info_update(uuid, uuid) from public, anon;
grant execute on function public.delete_event_info_update(uuid, uuid) to authenticated;

-- ============ the public doors ============

create function public.public_event_info(p_org_slug text, p_event_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  e public.events;
  o public.orgs;
  p public.event_info_pages;
  s public.registration_settings;
  v_taken int;
begin
  select * into e from public.events where id = p_event_id;
  if not found then return null; end if;
  select * into o from public.orgs where id = e.org_id;
  if o.slug is distinct from p_org_slug then return null; end if;
  select * into p from public.event_info_pages where event_id = p_event_id;
  -- a closed (window-locked) workspace serves nothing, as live_sessions does, so a page can never be stuck public
  if not found or not p.is_published or app.event_window_locked(p_event_id) then return null; end if;
  select * into s from public.registration_settings where event_id = p_event_id;
  select count(*) into v_taken from public.event_registrations r
   where r.event_id = p_event_id and app.registration_holds_place(r.id);
  return jsonb_build_object(
    'org_name', o.name,
    'event_name', e.name,
    'is_test', e.is_test,
    'when', p.when_text,
    'venue', p.venue_text,
    'map_url', p.map_url,
    'about', p.about,
    'contact', p.contact_text,
    'briefing', p.briefing_text,
    'has_briefing_link', p.briefing_url is not null,
    'rules_path', p.rules_path,
    'rules_name', p.rules_name,
    'has_registration', s.event_id is not null,
    'closed_reason', case when s.event_id is not null then app.registration_open_problem(p_event_id) end,
    'closes_at', s.closes_at,
    'show_places', p.show_places and s.event_id is not null,
    'place_limit', case when p.show_places then s.place_limit end,
    'taken', case when p.show_places and s.event_id is not null then v_taken end,
    'fee', case when s.event_id is not null then jsonb_build_object('mode', s.fee_mode, 'note', s.fee_note) end,
    'updates', coalesce((select jsonb_agg(jsonb_build_object('body', u.body, 'posted_at', u.posted_at)
                                          order by u.posted_at desc)
                           from public.event_info_updates u where u.event_id = p_event_id), '[]'::jsonb));
end;
$$;
revoke all on function public.public_event_info(text, uuid) from public, service_role;
grant execute on function public.public_event_info(text, uuid) to anon, authenticated;

-- The briefing link, for someone who holds a registration's reference (30^8 possibilities per prefix). One answer
-- (null) for every miss: unknown event, unpublished page, wrong reference, withdrawn or released registration.
create function public.public_event_briefing_link(p_org_slug text, p_event_id uuid, p_reference text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select p.briefing_url
    from public.event_info_pages p
    join public.events e on e.id = p.event_id
    join public.orgs o on o.id = e.org_id
    join public.event_registrations r on r.event_id = p.event_id
   where p.event_id = p_event_id and p.is_published and o.slug = p_org_slug
     and r.reference = upper(app.registration_trim(left(p_reference, 40)))
     and app.registration_holds_place(r.id)
     and not app.event_window_locked(p.event_id)
$$;
revoke all on function public.public_event_briefing_link(text, uuid, text) from public, service_role;
grant execute on function public.public_event_briefing_link(text, uuid, text) to anon, authenticated;

-- As 20261213100000, plus place_limit, taken (totals only) and whether there is an info page to link to.
create or replace function public.public_registration_form(p_org_slug text, p_event_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  e public.events;
  o public.orgs;
  s public.registration_settings;
  p public.event_info_pages;
  v_taken int;
  v_show boolean;
begin
  select * into e from public.events where id = p_event_id;
  if not found then return null; end if;
  select * into o from public.orgs where id = e.org_id;
  if o.slug is distinct from p_org_slug then return null; end if;
  select * into s from public.registration_settings where event_id = p_event_id;
  if not found then return null; end if;
  select * into p from public.event_info_pages where event_id = p_event_id;
  select count(*) into v_taken from public.event_registrations r where r.event_id = p_event_id and app.registration_holds_place(r.id);
  -- the bar: off when the organiser unticked it; a count with no limit only when they published a page that shows it
  v_show := coalesce(p.show_places, true) and (s.place_limit is not null or coalesce(p.is_published, false));
  return jsonb_build_object(
    'org_name', o.name,
    'event_name', e.name,
    'format', e.format,
    'is_test', e.is_test,
    'closed_reason', app.registration_open_problem(p_event_id),
    'closes_at', s.closes_at,
    -- the organiser's "show places" tick hides every number, not only the bar (closed_reason still says when full)
    'places_left', case when coalesce(p.show_places, true) and s.place_limit is not null then greatest(s.place_limit - v_taken, 0) end,
    'place_limit', case when coalesce(p.show_places, true) then s.place_limit end,
    'taken', case when v_show then v_taken end,
    'info_page', coalesce(p.is_published, false) and not app.event_window_locked(p_event_id),
    'fee', jsonb_build_object('mode', s.fee_mode, 'deadline_hours', s.fee_deadline_hours, 'note', s.fee_note,
                               'auto_release', s.auto_release));
end;
$$;

-- As 20261213100000, plus info_path for the confirmation email's link.
create or replace function app.registration_email_payload(p_registration_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'registration_id', r.id,
    'to', r.email,
    'reference', r.reference,
    'registered_at', r.registered_at,
    'event_name', e.name,
    'org_name', o.name,
    'is_test', e.is_test,
    -- the info page to link to, when there is one a visitor can open: '<slug>/<event id>'
    'info_path', (select o.slug || '/' || e.id from public.event_info_pages p
                   where p.event_id = e.id and p.is_published and not app.event_window_locked(e.id)),
    'fee', jsonb_build_object(
      'mode', coalesce(s.fee_mode, 'none'),
      'note', s.fee_note,
      'due_at', case when s.fee_mode = 'deadline' then r.registered_at + make_interval(hours => s.fee_deadline_hours) end))
    from public.event_registrations r
    join public.events e on e.id = r.event_id
    join public.orgs o on o.id = e.org_id
    left join public.registration_settings s on s.event_id = r.event_id
   where r.id = p_registration_id
$$;

-- ============ the rules PDF ============

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('event-rules', 'event-rules', true, 5242880, array['application/pdf'])
on conflict (id) do update
  set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- May the caller touch this object name? A member of the organisation in the first folder, the event in the second
-- folder that organisation's own; for a write also not a window-locked event.
create function app.event_rules_allowed(p_name text, p_write boolean)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_event uuid;
begin
  if p_name is null
     or p_name !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.pdf$' then
    return false;
  end if;
  v_org := split_part(p_name, '/', 1)::uuid;
  v_event := split_part(p_name, '/', 2)::uuid;
  if not coalesce(app.is_org_member(v_org), false)
     or app.org_id_for_event_internal(v_event) is distinct from v_org then
    return false;
  end if;
  return not (p_write and app.event_window_locked(v_event));
end;
$$;
revoke all on function app.event_rules_allowed(text, boolean) from public, anon, authenticated, service_role;
grant execute on function app.event_rules_allowed(text, boolean) to authenticated;

create policy event_rules_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'event-rules' and app.event_rules_allowed(name, true));
-- read and delete: what the Storage API needs to remove a replaced file. Anyone else reads by exact public URL only.
create policy event_rules_read on storage.objects
  for select to authenticated
  using (bucket_id = 'event-rules' and app.event_rules_allowed(name, false));
create policy event_rules_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'event-rules' and app.event_rules_allowed(name, true));

-- At most 5 files per event, held on the row itself (a policy check alone can be beaten by parallel uploads).
create function app.event_rules_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_folder text := split_part(new.name, '/', 1) || '/' || split_part(new.name, '/', 2) || '/';
begin
  perform pg_advisory_xact_lock(hashtextextended('event-rules/' || v_folder, 0));
  if (select count(*) >= 5 from storage.objects o
       where o.bucket_id = 'event-rules' and starts_with(o.name, v_folder) and o.name <> new.name) then
    raise exception 'event-rules: too many files for this event' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function app.event_rules_limit() from public, anon, authenticated, service_role;
create trigger trg_event_rules_limit
  before insert on storage.objects
  for each row when (new.bucket_id = 'event-rules')
  execute function app.event_rules_limit();
