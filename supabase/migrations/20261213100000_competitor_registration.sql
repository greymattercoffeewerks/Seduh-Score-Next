-- Seduh Score Next · competitor registration, phase 2: the database (spec: docs/specs/REGISTRATION-SPEC-DRAFT.md)
--
-- Why: an organiser opens registration for an event, people register through a public form, and each registration
-- gets a reference number the organiser collects fees against. Seduh Score takes, holds and checks NO payment: "fee
-- received" is the organiser's own note (a date). The pure rules are in src/core/registration{Engine,Gate,Ref}.js
-- (phase 1); this migration is the same rules where a stranger can reach them.
--
-- Tables (tenant tables, scoped through event_id, parent frozen; members READ them, nobody writes them directly):
--   * registration_settings  one row per event: open or not, place limit, closing time, fee rule, fee note, the
--                            reference prefix. Written only by save_registration_settings.
--   * event_registrations    one row per registration: the reference, the contact details and (BTC) the four team
--                            members as jsonb, the organiser's fee note and date, withdrawn / on-roster stamps, and
--                            the confirmation email counters. Written only by the functions below.
--
-- Status is DERIVED, never stored (app.registration_status, the SQL twin of core/registrationGate.js
-- deriveRegistrationStatus): withdrawn | on_roster | ready | awaiting_payment | lapsed. Only `ready` may be put on the
-- roster (mark_registration_on_roster checks it).
--
-- Doors:
--   * public.public_registration_form(org slug, event)     anon: what the public form needs (name, format, open or
--                                                           closed and why, places left, fee rule, is_test).
--   * public.submit_registration(org slug, event, ...)      SERVICE ROLE ONLY, called by the registration-submit Edge
--                                                           Function after its Cloudflare Turnstile check: validates (required fields, email, E.164 phone,
--                                                           country code, 18+ for every competitor, BTC = 4), honeypot,
--                                                           one live registration per email per event, at most 30 per
--                                                           event in 10 minutes, place limit (serialised), closing time,
--                                                           window lock; issues the reference; returns what the
--                                                           thank-you page and the email need.
--   * organiser (members, SECURITY DEFINER, app.registration_guard first: membership, the event's organisation,
--     the Per-event window lock): save_registration_settings, set_registration_fee, set_registration_withdrawn,
--     mark_registration_on_roster, registration_email_resend_begin.
--   * service role only (the registration-submit and registration-email Edge Functions): registration_email_first_begin
--     (the submitter's confirmation, proved by id + reference, within 30 minutes, until one is sent) and
--     registration_email_mark_sent.
--
-- Personal data: names, email, phone, country, cafe and dates of birth are visible to the event's organisation only
-- (members read policy), never to anon (no grant), never to another organisation; nothing goes to a third party
-- except the email itself (Resend delivers it). Test events (events.is_test) work the same way, so a live test can be
-- run on one; the form and the email say TEST.
--
-- rollback (in this order):
--   drop function if exists public.registration_email_mark_sent(uuid);
--   drop function if exists public.registration_email_first_begin(uuid, text);
--   drop function if exists public.registration_email_resend_begin(uuid, uuid);
--   drop function if exists app.registration_email_payload(uuid);
--   drop function if exists public.mark_registration_on_roster(uuid, uuid, uuid);
--   drop function if exists public.set_registration_withdrawn(uuid, uuid, boolean);
--   drop function if exists public.set_registration_fee(uuid, uuid, date, text);
--   drop function if exists public.save_registration_settings(uuid, uuid, boolean, integer, timestamptz, text, integer, text, text, boolean);
--   drop function if exists public.submit_registration(text, uuid, jsonb, jsonb, boolean, text);
--   drop function if exists public.public_registration_form(text, uuid);
--   drop function if exists app.registration_guard(text, uuid, uuid);
--   drop function if exists app.registration_draft_problem(text, jsonb, jsonb);
--   drop function if exists app.registration_text_ok(jsonb, text, int, boolean);
--   drop function if exists app.registration_trim(text);
--   drop function if exists app.registration_adult(jsonb, text);
--   drop function if exists app.registration_open_problem(uuid);
--   drop function if exists app.registration_holds_place(uuid);
--   drop function if exists app.registration_status(timestamptz, date, timestamptz, timestamptz, text, integer, timestamptz);
--   drop function if exists app.new_registration_reference(text);
--   drop policy if exists event_registrations_window_lock on public.event_registrations;
--   drop policy if exists registration_settings_window_lock on public.registration_settings;
--   drop table if exists event_registrations;
--   drop table if exists registration_settings;

-- ============ tables ============

create table registration_settings (
  event_id           uuid primary key references events(id) on delete cascade,
  is_open            boolean not null default false,
  place_limit        integer,
  closes_at          timestamptz,
  fee_mode           text not null default 'none',
  fee_deadline_hours integer,
  fee_note           text,
  ref_prefix         text not null default 'SS',
  auto_release       boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  updated_by         uuid references auth.users(id) on delete set null,
  constraint registration_settings_place_limit check (place_limit is null or place_limit between 1 and 1000),
  constraint registration_settings_fee_mode check (fee_mode in ('none', 'deadline', 'open')),
  constraint registration_settings_fee_deadline check (
    (fee_mode = 'deadline' and fee_deadline_hours is not null and fee_deadline_hours between 1 and 1440)
    or (fee_mode <> 'deadline' and fee_deadline_hours is null)),
  constraint registration_settings_fee_note check (fee_note is null or char_length(fee_note) between 1 and 300),
  constraint registration_settings_ref_prefix check (ref_prefix ~ '^[A-Z0-9]{2,6}$')
);
alter table registration_settings enable row level security;

create trigger trg_registration_settings_set_updated_at
  before update on registration_settings
  for each row execute function app.set_updated_at();
create trigger trg_registration_settings_event_immutable
  before update on registration_settings
  for each row execute function app.forbid_parent_change('event_id');

create table event_registrations (
  id               uuid primary key default gen_random_uuid(),
  event_id         uuid not null references events(id) on delete cascade,
  reference        text not null,
  contact          jsonb not null,
  members          jsonb not null default '[]'::jsonb,
  email            text not null,
  registered_at    timestamptz not null default now(),
  fee_received_on  date,
  fee_note         text,
  withdrawn_at     timestamptz,
  on_roster_at     timestamptz,
  roster_ref       uuid,
  email_sends      smallint not null default 0,
  email_last_at    timestamptz,
  email_sent_at    timestamptz,
  constraint event_registrations_reference_unique unique (event_id, reference),
  constraint event_registrations_reference_shape check (
    reference ~ '^[A-Z0-9]{2,6}-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{4}$'),
  constraint event_registrations_contact_object check (jsonb_typeof(contact) = 'object'),
  constraint event_registrations_members_array check (jsonb_typeof(members) = 'array'),
  constraint event_registrations_email check (char_length(email) between 3 and 254 and email = lower(email)),
  constraint event_registrations_fee_note check (fee_note is null or char_length(fee_note) between 1 and 300),
  constraint event_registrations_roster check ((on_roster_at is null) = (roster_ref is null)),
  constraint event_registrations_email_sends check (email_sends between 0 and 32000)
);
alter table event_registrations enable row level security;
create index event_registrations_event_time on event_registrations (event_id, registered_at);
create index event_registrations_event_email on event_registrations (event_id, email);

create trigger trg_event_registrations_event_immutable
  before update on event_registrations
  for each row execute function app.forbid_parent_change('event_id');

create policy registration_settings_read on registration_settings
  for select using (app.is_org_member(app.org_id_for_event(event_id)));
create policy event_registrations_read on event_registrations
  for select using (app.is_org_member(app.org_id_for_event(event_id)));

-- the Per-event window lock (20261023140000, test 056): a closed workspace is closed here too, as on every event table
do $pol$
declare
  t text;
begin
  foreach t in array array['registration_settings', 'event_registrations'] loop
    execute format(
      'create policy %I on public.%I as restrictive for all to authenticated using (not (select app.window_lock_on()) or not coalesce((event_id) in (select app.window_locked_events()), false)) with check (not (select app.window_lock_on()) or not coalesce((event_id) in (select app.window_locked_events()), false))',
      t || '_window_lock', t);
  end loop;
end
$pol$;

revoke all on registration_settings, event_registrations from anon, authenticated;
grant select on registration_settings to authenticated;
grant select on event_registrations to authenticated;

-- ============ derived status (the SQL twin of core/registrationGate.js) ============

create or replace function app.registration_status(
  p_registered_at timestamptz, p_fee_received_on date, p_withdrawn_at timestamptz, p_on_roster_at timestamptz,
  p_fee_mode text, p_deadline_hours integer, p_now timestamptz
)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_withdrawn_at is not null then 'withdrawn'
    when p_on_roster_at is not null then 'on_roster'
    when coalesce(p_fee_mode, 'none') = 'none' or p_fee_received_on is not null then 'ready'
    when p_fee_mode = 'open' then 'awaiting_payment'
    when p_registered_at + make_interval(hours => p_deadline_hours) <= p_now then 'lapsed'
    else 'awaiting_payment'
  end
$$;
revoke all on function app.registration_status(timestamptz, date, timestamptz, timestamptz, text, integer, timestamptz)
  from public, anon, authenticated, service_role;

-- Whether a registration takes one of the event's places: not withdrawn, and not lapsed while the organiser has
-- "auto-release unpaid places after the deadline" on (then the place goes back without anyone withdrawing it).
create or replace function app.registration_holds_place(p_registration_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select r.withdrawn_at is null
         and not (coalesce(s.auto_release, false)
                  and app.registration_status(r.registered_at, r.fee_received_on, r.withdrawn_at, r.on_roster_at,
                                              s.fee_mode, s.fee_deadline_hours, now()) = 'lapsed')
    from public.event_registrations r
    left join public.registration_settings s on s.event_id = r.event_id
   where r.id = p_registration_id
$$;
revoke all on function app.registration_holds_place(uuid) from public, anon, authenticated, service_role;

-- ============ helpers ============

-- A new reference for an event: prefix-XXXX-XXXX from the read-aloud alphabet (core/registrationRef.js), crypto random.
create or replace function app.new_registration_reference(p_prefix text)
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_alpha constant text := '23456789ABCDEFGHJKMNPQRSTVWXYZ';
  v_bytes bytea := extensions.gen_random_bytes(8);
  v_out   text := '';
  i       int;
begin
  for i in 0..7 loop
    -- 30 letters; 256 is not a multiple of 30, the small bias (6 of 256) does not matter for a reference
    v_out := v_out || substr(v_alpha, (get_byte(v_bytes, i) % 30) + 1, 1);
  end loop;
  return p_prefix || '-' || left(v_out, 4) || '-' || right(v_out, 4);
end;
$$;
revoke all on function app.new_registration_reference(text) from public, anon, authenticated, service_role;

-- Whitespace off both ends, including the no-break and zero-width spaces a phone keyboard or a paste can leave
-- (JavaScript's trim() takes the first; btrim() takes neither).
create or replace function app.registration_trim(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(p, '^[\s\u00a0\u200b\ufeff]+|[\s\u00a0\u200b\ufeff]+$', '', 'g')
$$;
revoke all on function app.registration_trim(text) from public, anon, authenticated, service_role;

-- A text field of a draft: present (when required), a string, trimmed, 1 to max characters.
create or replace function app.registration_text_ok(p_obj jsonb, p_key text, p_max int, p_required boolean)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when p_obj -> p_key is null or p_obj -> p_key = 'null'::jsonb or app.registration_trim(coalesce(p_obj ->> p_key, '')) = ''
      then not p_required and (p_obj -> p_key is null or p_obj -> p_key = 'null'::jsonb or jsonb_typeof(p_obj -> p_key) = 'string')
    else jsonb_typeof(p_obj -> p_key) = 'string' and char_length(app.registration_trim(p_obj ->> p_key)) between 1 and p_max
  end
$$;
revoke all on function app.registration_text_ok(jsonb, text, int, boolean) from public, anon, authenticated, service_role;

-- A date of birth that is a real past date (YYYY-MM-DD) of someone 18 or older today.
create or replace function app.registration_adult(p_obj jsonb, p_key text)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  v text := p_obj ->> p_key;
  d date;
begin
  if jsonb_typeof(p_obj -> p_key) is distinct from 'string' or v !~ '^\d{4}-\d{2}-\d{2}$' then
    return false;
  end if;
  begin
    d := v::date;
  exception when others then
    return false;
  end;
  if to_char(d, 'YYYY-MM-DD') <> v then
    return false;
  end if;
  return d <= (current_date - interval '18 years')::date and d >= date '1900-01-01';
end;
$$;
revoke all on function app.registration_adult(jsonb, text) from public, anon, authenticated, service_role;

-- What is wrong with a draft for an event of this format: the path of the first problem ('contact.email',
-- 'members.2.dob', 'members'), or null when it is fine. BTC is a team (team name, contact, four competitors 18+);
-- every other format is one person 18+ (core/registrationEngine.js PERSON_SPEC, formats/btc/registrationSpec.js).
create or replace function app.registration_draft_problem(p_format text, p_contact jsonb, p_members jsonb)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  i int;
  m jsonb;
begin
  if jsonb_typeof(p_contact) is distinct from 'object' then return 'contact'; end if;
  if p_format = 'btc' then
    if not app.registration_text_ok(p_contact, 'teamName', 200, true) then return 'contact.teamName'; end if;
  else
    if not app.registration_text_ok(p_contact, 'name', 200, true) then return 'contact.name'; end if;
  end if;
  if not app.registration_text_ok(p_contact, 'email', 254, true)
     or app.registration_trim(p_contact ->> 'email') !~ '^[^\s@\u00a0]+@[^\s@\u00a0]+\.[^\s@\u00a0]+$' then
    return 'contact.email';
  end if;
  if jsonb_typeof(p_contact -> 'phone') is distinct from 'string' or not coalesce(app.is_e164(p_contact ->> 'phone'), false) then
    return 'contact.phone';
  end if;
  if jsonb_typeof(p_contact -> 'country') is distinct from 'string' or (p_contact ->> 'country') !~ '^[A-Z]{2}$' then
    return 'contact.country';
  end if;
  if not app.registration_text_ok(p_contact, 'cafe', 200, false) then return 'contact.cafe'; end if;

  if p_format = 'btc' then
    if jsonb_typeof(p_members) is distinct from 'array' or jsonb_array_length(p_members) <> 4 then return 'members'; end if;
    for i in 0..3 loop
      m := p_members -> i;
      if jsonb_typeof(m) is distinct from 'object' then return 'members.' || i; end if;
      if not app.registration_text_ok(m, 'name', 200, true) then return 'members.' || i || '.name'; end if;
      if not app.registration_adult(m, 'dob') then return 'members.' || i || '.dob'; end if;
    end loop;
  else
    if not app.registration_adult(p_contact, 'dob') then return 'contact.dob'; end if;
    if p_members is not null and p_members <> '[]'::jsonb then return 'members'; end if;
  end if;
  return null;
end;
$$;
revoke all on function app.registration_draft_problem(text, jsonb, jsonb) from public, anon, authenticated, service_role;

-- Why the public form is closed right now ('not_open', 'closed', 'full', 'event_closed'), or null when it is open.
create or replace function app.registration_open_problem(p_event_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s public.registration_settings;
begin
  select * into s from public.registration_settings where event_id = p_event_id;
  if not found or not s.is_open then return 'not_open'; end if;
  if s.closes_at is not null and s.closes_at <= now() then return 'closed'; end if;
  if app.event_window_locked(p_event_id) then return 'event_closed'; end if;
  if s.place_limit is not null
     and (select count(*) from public.event_registrations r where r.event_id = p_event_id and app.registration_holds_place(r.id))
         >= s.place_limit then
    return 'full';
  end if;
  return null;
end;
$$;
revoke all on function app.registration_open_problem(uuid) from public, anon, authenticated, service_role;

-- The organiser functions' guard: a member, the event of the organisation named, and not a closed (window-locked)
-- workspace. One answer for a wrong organisation, a non-member and an unknown event.
create or replace function app.registration_guard(p_fn text, p_org_id uuid, p_event_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_org_id is null or p_event_id is null
     or not app.is_org_member(p_org_id)
     or app.org_id_for_event_internal(p_event_id) is distinct from p_org_id then
    raise exception '%: event not found', p_fn using errcode = '42501';
  end if;
  if app.event_window_locked(p_event_id) then
    raise exception '%: this event is closed', p_fn using errcode = '42501', hint = 'event_window_locked';
  end if;
end;
$$;
revoke all on function app.registration_guard(text, uuid, uuid) from public, anon, authenticated, service_role;

-- ============ the public doors ============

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
  v_taken int;
begin
  select * into e from public.events where id = p_event_id;
  if not found then return null; end if;
  select * into o from public.orgs where id = e.org_id;
  if o.slug is distinct from p_org_slug then return null; end if;
  select * into s from public.registration_settings where event_id = p_event_id;
  if not found then return null; end if;
  select count(*) into v_taken from public.event_registrations r where r.event_id = p_event_id and app.registration_holds_place(r.id);
  return jsonb_build_object(
    'org_name', o.name,
    'event_name', e.name,
    'format', e.format,
    'is_test', e.is_test,
    'closed_reason', app.registration_open_problem(p_event_id),
    'closes_at', s.closes_at,
    'places_left', case when s.place_limit is null then null else greatest(s.place_limit - v_taken, 0) end,
    'fee', jsonb_build_object('mode', s.fee_mode, 'deadline_hours', s.fee_deadline_hours, 'note', s.fee_note,
                               'auto_release', s.auto_release));
end;
$$;
revoke all on function public.public_registration_form(text, uuid) from public, service_role;
grant execute on function public.public_registration_form(text, uuid) to anon, authenticated;

create or replace function public.submit_registration(
  p_org_slug text, p_event_id uuid, p_contact jsonb, p_members jsonb, p_consent boolean, p_website text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  e        public.events;
  o        public.orgs;
  s        public.registration_settings;
  v_why    text;
  v_email  text;
  v_contact jsonb;
  v_members jsonb := '[]'::jsonb;
  v_ref    text;
  v_id     uuid;
  v_at     timestamptz;
  i        int;
begin
  -- the honeypot (a box people never see) and the consent tick
  if coalesce(btrim(p_website), '') <> '' or p_consent is distinct from true then
    raise exception 'submit_registration: the form was not filled in' using errcode = '22023', hint = 'registration_bad_request';
  end if;
  if octet_length(coalesce(p_contact::text, '')) > 4096 or octet_length(coalesce(p_members::text, '')) > 4096 then
    raise exception 'submit_registration: the form was not filled in' using errcode = '22023', hint = 'registration_bad_request';
  end if;

  select * into e from public.events where id = p_event_id;
  if found then
    select * into o from public.orgs where id = e.org_id;
  end if;
  if not found or o.slug is distinct from p_org_slug then
    raise exception 'submit_registration: registration not found' using errcode = 'P0001', hint = 'registration_not_found';
  end if;

  -- one at a time per event: the place limit and the duplicate check see every earlier registration
  select * into s from public.registration_settings where event_id = p_event_id for update;
  v_why := app.registration_open_problem(p_event_id);
  if v_why = 'not_open' then
    raise exception 'submit_registration: registration is not open' using errcode = 'P0001', hint = 'registration_not_open';
  elsif v_why = 'closed' then
    raise exception 'submit_registration: registration has closed' using errcode = 'P0001', hint = 'registration_closed';
  elsif v_why = 'full' then
    raise exception 'submit_registration: every place is taken' using errcode = 'P0001', hint = 'registration_full';
  elsif v_why is not null then
    raise exception 'submit_registration: this event is closed' using errcode = 'P0001', hint = 'registration_event_closed';
  end if;

  -- the event's throttle comes first: a refusal below (invalid, already registered) must not be a free probe
  if (select count(*) from public.event_registrations r
       where r.event_id = p_event_id and r.registered_at > now() - interval '10 minutes') >= 30 then
    raise exception 'submit_registration: too many registrations just now, try again in a few minutes'
      using errcode = 'P0001', hint = 'registration_too_busy';
  end if;

  v_why := app.registration_draft_problem(e.format, p_contact, p_members);
  if v_why is not null then
    raise exception 'submit_registration: % is not valid', v_why using errcode = '22023', hint = 'registration_invalid', detail = v_why;
  end if;

  v_email := lower(app.registration_trim(p_contact ->> 'email'));
  if exists (select 1 from public.event_registrations r
              where r.event_id = p_event_id and r.email = v_email and app.registration_holds_place(r.id)) then
    raise exception 'submit_registration: this email is already registered for this event'
      using errcode = 'P0001', hint = 'registration_already_registered';
  end if;

  -- only the known fields are kept, trimmed
  if e.format = 'btc' then
    v_contact := jsonb_strip_nulls(jsonb_build_object(
      'teamName', app.registration_trim(p_contact ->> 'teamName'),
      'cafe', nullif(app.registration_trim(coalesce(p_contact ->> 'cafe', '')), ''),
      'country', p_contact ->> 'country',
      'email', v_email,
      'phone', p_contact ->> 'phone'));
    for i in 0..3 loop
      v_members := v_members || jsonb_build_array(jsonb_build_object(
        'name', app.registration_trim(p_members -> i ->> 'name'), 'dob', p_members -> i ->> 'dob'));
    end loop;
  else
    v_contact := jsonb_strip_nulls(jsonb_build_object(
      'name', app.registration_trim(p_contact ->> 'name'),
      'email', v_email,
      'phone', p_contact ->> 'phone',
      'country', p_contact ->> 'country',
      'cafe', nullif(app.registration_trim(coalesce(p_contact ->> 'cafe', '')), ''),
      'dob', p_contact ->> 'dob'));
  end if;

  loop
    v_ref := app.new_registration_reference(s.ref_prefix);
    exit when not exists (select 1 from public.event_registrations r where r.event_id = p_event_id and r.reference = v_ref);
  end loop;

  insert into public.event_registrations (event_id, reference, contact, members, email)
  values (p_event_id, v_ref, v_contact, v_members, v_email)
  returning id, registered_at into v_id, v_at;

  return jsonb_build_object(
    'registration_id', v_id,
    'reference', v_ref,
    'registered_at', v_at,
    'event_name', e.name,
    'org_name', o.name,
    'is_test', e.is_test,
    'fee', jsonb_build_object(
      'mode', s.fee_mode,
      'note', s.fee_note,
      'due_at', case when s.fee_mode = 'deadline' then v_at + make_interval(hours => s.fee_deadline_hours) end));
end;
$$;
-- Only the registration-submit Edge Function calls this (it checks the Cloudflare Turnstile challenge first, which the
-- database cannot do), so nobody can skip the challenge by calling the database directly.
revoke all on function public.submit_registration(text, uuid, jsonb, jsonb, boolean, text) from public, anon, authenticated;
grant execute on function public.submit_registration(text, uuid, jsonb, jsonb, boolean, text) to service_role;

-- ============ the organiser's functions ============

create or replace function public.save_registration_settings(
  p_org_id uuid, p_event_id uuid, p_is_open boolean, p_place_limit integer, p_closes_at timestamptz,
  p_fee_mode text, p_fee_deadline_hours integer, p_fee_note text, p_ref_prefix text, p_auto_release boolean default false
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_note text := nullif(btrim(coalesce(p_fee_note, '')), '');
begin
  perform app.registration_guard('save_registration_settings', p_org_id, p_event_id);
  if (select e.format from public.events e where e.id = p_event_id) not in ('cup_taster', 'throwdown', 'btc') then
    raise exception 'save_registration_settings: this event type does not take registrations'
      using errcode = 'P0001', hint = 'registration_format';
  end if;
  insert into public.registration_settings
    (event_id, is_open, place_limit, closes_at, fee_mode, fee_deadline_hours, fee_note, ref_prefix, auto_release, updated_by)
  values
    (p_event_id, coalesce(p_is_open, false), p_place_limit, p_closes_at, coalesce(p_fee_mode, 'none'),
     case when p_fee_mode = 'deadline' then p_fee_deadline_hours end, v_note, coalesce(nullif(btrim(p_ref_prefix), ''), 'SS'),
     coalesce(p_auto_release, false) and coalesce(p_fee_mode, 'none') = 'deadline', auth.uid())
  on conflict (event_id) do update set
    is_open = excluded.is_open, place_limit = excluded.place_limit, closes_at = excluded.closes_at,
    fee_mode = excluded.fee_mode, fee_deadline_hours = excluded.fee_deadline_hours, fee_note = excluded.fee_note,
    ref_prefix = excluded.ref_prefix, auto_release = excluded.auto_release, updated_by = excluded.updated_by;
end;
$$;
revoke all on function public.save_registration_settings(uuid, uuid, boolean, integer, timestamptz, text, integer, text, text, boolean) from public, anon;
grant execute on function public.save_registration_settings(uuid, uuid, boolean, integer, timestamptz, text, integer, text, text, boolean) to authenticated;

-- "Fee received" is the organiser's own note: a date (null takes the tick off) and an optional note (how, how much).
create or replace function public.set_registration_fee(p_org_id uuid, p_registration_id uuid, p_received_on date, p_note text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform app.registration_guard('set_registration_fee', p_org_id,
    (select r.event_id from public.event_registrations r where r.id = p_registration_id));
  if p_received_on is not null and (p_received_on > current_date + 1 or p_received_on < date '2020-01-01') then
    raise exception 'set_registration_fee: the date is not a real payment date' using errcode = '22023', hint = 'registration_fee_date';
  end if;
  -- A late tick on a registration whose place was auto-released gives it a place back: like a restore, it must still fit
  -- (the place limit, and one live registration per email), checked under the same lock as a new registration.
  if p_received_on is not null and not coalesce(app.registration_holds_place(p_registration_id), true)
     and (select r.withdrawn_at from public.event_registrations r where r.id = p_registration_id) is null then
    perform 1 from public.registration_settings s
      where s.event_id = (select r.event_id from public.event_registrations r where r.id = p_registration_id) for update;
    if exists (select 1 from public.event_registrations r
                 join public.event_registrations me on me.id = p_registration_id
                where r.event_id = me.event_id and r.email = me.email and r.id <> me.id and app.registration_holds_place(r.id)) then
      raise exception 'set_registration_fee: this email has another live registration'
        using errcode = 'P0001', hint = 'registration_already_registered';
    end if;
    if (select s.place_limit from public.registration_settings s join public.event_registrations me on me.event_id = s.event_id
         where me.id = p_registration_id)
       <= (select count(*) from public.event_registrations r join public.event_registrations me on me.event_id = r.event_id
            where me.id = p_registration_id and app.registration_holds_place(r.id)) then
      raise exception 'set_registration_fee: every place is taken' using errcode = 'P0001', hint = 'registration_full';
    end if;
  end if;
  update public.event_registrations
     set fee_received_on = p_received_on, fee_note = nullif(btrim(coalesce(p_note, '')), '')
   where id = p_registration_id;
end;
$$;
revoke all on function public.set_registration_fee(uuid, uuid, date, text) from public, anon;
grant execute on function public.set_registration_fee(uuid, uuid, date, text) to authenticated;

create or replace function public.set_registration_withdrawn(p_org_id uuid, p_registration_id uuid, p_withdrawn boolean)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform app.registration_guard('set_registration_withdrawn', p_org_id,
    (select r.event_id from public.event_registrations r where r.id = p_registration_id));
  if p_withdrawn is null then
    raise exception 'set_registration_withdrawn: say withdrawn or not' using errcode = '22023', hint = 'registration_bad_request';
  end if;
  if not p_withdrawn then
    -- a restore must still fit: the place limit and one live registration per email (someone may have taken the place)
    perform 1 from public.registration_settings s where s.event_id = (select event_id from public.event_registrations where id = p_registration_id) for update;
    if exists (select 1 from public.event_registrations r
                 join public.event_registrations me on me.id = p_registration_id
                where r.event_id = me.event_id and r.email = me.email and r.id <> me.id and app.registration_holds_place(r.id))
       and (select withdrawn_at from public.event_registrations where id = p_registration_id) is not null then
      raise exception 'set_registration_withdrawn: this email has another live registration' using errcode = 'P0001', hint = 'registration_already_registered';
    end if;
    if (select withdrawn_at from public.event_registrations where id = p_registration_id) is not null
       and (select s.place_limit from public.registration_settings s join public.event_registrations me on me.event_id = s.event_id
             where me.id = p_registration_id) <= (select count(*) from public.event_registrations r join public.event_registrations me
             on me.event_id = r.event_id where me.id = p_registration_id and app.registration_holds_place(r.id)) then
      raise exception 'set_registration_withdrawn: every place is taken' using errcode = 'P0001', hint = 'registration_full';
    end if;
  end if;
  update public.event_registrations
     set withdrawn_at = case when p_withdrawn then coalesce(withdrawn_at, now()) end
   where id = p_registration_id;
end;
$$;
revoke all on function public.set_registration_withdrawn(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_registration_withdrawn(uuid, uuid, boolean) to authenticated;

-- Record that a READY registration is now on the roster: p_roster_ref is the event entry (one person) or the BTC team
-- the organiser created for it, in the same event. Anything not ready is refused (registration_not_ready).
create or replace function public.mark_registration_on_roster(p_org_id uuid, p_registration_id uuid, p_roster_ref uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r public.event_registrations;
  s public.registration_settings;
begin
  select * into r from public.event_registrations where id = p_registration_id for update;
  perform app.registration_guard('mark_registration_on_roster', p_org_id, r.event_id);
  if r.on_roster_at is not null then
    if r.roster_ref = p_roster_ref then return; end if;
    -- moved only when the roster row it named is gone (the organiser deleted and recreated the entry or team)
    if exists (select 1 from public.event_entries x where x.id = r.roster_ref)
       or exists (select 1 from public.btc_teams t where t.id = r.roster_ref) then
      raise exception 'mark_registration_on_roster: this registration is already on the roster'
        using errcode = 'P0001', hint = 'registration_on_roster';
    end if;
  end if;
  select * into s from public.registration_settings where event_id = r.event_id;
  if r.withdrawn_at is not null then
    raise exception 'mark_registration_on_roster: only a ready registration can go on the roster'
      using errcode = 'P0001', hint = 'registration_not_ready';
  end if;
  if r.on_roster_at is null and app.registration_status(r.registered_at, r.fee_received_on, r.withdrawn_at, r.on_roster_at,
                             s.fee_mode, s.fee_deadline_hours, now()) <> 'ready' then
    raise exception 'mark_registration_on_roster: only a ready registration can go on the roster'
      using errcode = 'P0001', hint = 'registration_not_ready';
  end if;
  if p_roster_ref is null
     or not (exists (select 1 from public.event_entries x where x.id = p_roster_ref and x.event_id = r.event_id)
             or exists (select 1 from public.btc_teams t where t.id = p_roster_ref and t.event_id = r.event_id)) then
    raise exception 'mark_registration_on_roster: the roster entry is not in this event'
      using errcode = 'P0001', hint = 'registration_roster_ref';
  end if;
  update public.event_registrations set on_roster_at = now(), roster_ref = p_roster_ref where id = p_registration_id;
end;
$$;
revoke all on function public.mark_registration_on_roster(uuid, uuid, uuid) from public, anon;
grant execute on function public.mark_registration_on_roster(uuid, uuid, uuid) to authenticated;

-- ============ the confirmation email (the registration-submit and registration-email Edge Functions send it) ============

-- What the email says, for one registration: the event's and organiser's words only. Nothing the registrant typed goes
-- into it (no name, no team name, no date of birth), because whoever fills in the form chooses the address.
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
revoke all on function app.registration_email_payload(uuid) from public, anon, authenticated, service_role;

-- The submitter's confirmation: proved by the id AND the reference the form returned, within 30 minutes of registering,
-- until one is actually sent (a failed send may be retried a minute later, three tries in all). Service role only (the Edge Functions);
-- null when any of that does not hold.
create or replace function public.registration_email_first_begin(p_registration_id uuid, p_reference text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  update public.event_registrations
     set email_sends = email_sends + 1, email_last_at = now()
   where id = p_registration_id and reference = p_reference and email_sent_at is null and email_sends < 3 and withdrawn_at is null
     and (email_last_at is null or email_last_at < now() - interval '1 minute')
     and registered_at > now() - interval '30 minutes';
  if not found then return null; end if;
  return app.registration_email_payload(p_registration_id);
end;
$$;
revoke all on function public.registration_email_first_begin(uuid, text) from public, anon, authenticated;
grant execute on function public.registration_email_first_begin(uuid, text) to service_role;

-- The organiser's "send the email again": a member of the event's organisation, at most 5 sends per registration in
-- all and one a minute. The Edge Function calls it with the caller's own token, so auth.uid() is the organiser and the
-- guard checks their membership (it is SECURITY DEFINER: it reads and writes with the owner's rights after that check).
create or replace function public.registration_email_resend_begin(p_org_id uuid, p_registration_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r public.event_registrations;
begin
  select * into r from public.event_registrations where id = p_registration_id for update;
  perform app.registration_guard('registration_email_resend_begin', p_org_id, r.event_id);
  if r.withdrawn_at is not null then
    raise exception 'registration_email_resend_begin: this registration was withdrawn'
      using errcode = 'P0001', hint = 'registration_withdrawn';
  end if;
  if r.email_sends >= 5 or (r.email_last_at is not null and r.email_last_at > now() - interval '1 minute') then
    raise exception 'registration_email_resend_begin: too many emails for this registration'
      using errcode = 'P0001', hint = 'registration_email_limit';
  end if;
  update public.event_registrations set email_sends = email_sends + 1, email_last_at = now() where id = p_registration_id;
  return app.registration_email_payload(p_registration_id);
end;
$$;
revoke all on function public.registration_email_resend_begin(uuid, uuid) from public, anon;
grant execute on function public.registration_email_resend_begin(uuid, uuid) to authenticated;

create or replace function public.registration_email_mark_sent(p_registration_id uuid)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  update public.event_registrations set email_sent_at = now() where id = p_registration_id;
$$;
revoke all on function public.registration_email_mark_sent(uuid) from public, anon, authenticated;
grant execute on function public.registration_email_mark_sent(uuid) to service_role;
