-- Competitor registration: one email may register more than one BTC team in an event (owner decision, 2026-12-22).
-- Before: a second registration with the same email was refused (registration_already_registered) for every format.
-- Now: for BTC the refusal is the same email AND the same team name (case-insensitive, trimmed); a different team name
-- under the same email is accepted. Cup Taster and Throwdown keep one registration per email. Only a registration that
-- still holds a place counts, as before. Nothing else in submit_registration changes (same signature, same grants:
-- service role only), and no table, index or policy changes. pgTAP 105 covers both sides.
--
-- rollback (restores the 20261213100000 body):
-- create or replace function public.submit_registration(
--   p_org_slug text, p_event_id uuid, p_contact jsonb, p_members jsonb, p_consent boolean, p_website text
-- )
-- returns jsonb
-- language plpgsql
-- volatile
-- security definer
-- set search_path = ''
-- as $$
-- declare
--   e        public.events;
--   o        public.orgs;
--   s        public.registration_settings;
--   v_why    text;
--   v_email  text;
--   v_contact jsonb;
--   v_members jsonb := '[]'::jsonb;
--   v_ref    text;
--   v_id     uuid;
--   v_at     timestamptz;
--   i        int;
-- begin
--   -- the honeypot (a box people never see) and the consent tick
--   if coalesce(btrim(p_website), '') <> '' or p_consent is distinct from true then
--     raise exception 'submit_registration: the form was not filled in' using errcode = '22023', hint = 'registration_bad_request';
--   end if;
--   if octet_length(coalesce(p_contact::text, '')) > 4096 or octet_length(coalesce(p_members::text, '')) > 4096 then
--     raise exception 'submit_registration: the form was not filled in' using errcode = '22023', hint = 'registration_bad_request';
--   end if;
--
--   select * into e from public.events where id = p_event_id;
--   if found then
--     select * into o from public.orgs where id = e.org_id;
--   end if;
--   if not found or o.slug is distinct from p_org_slug then
--     raise exception 'submit_registration: registration not found' using errcode = 'P0001', hint = 'registration_not_found';
--   end if;
--
--   -- one at a time per event: the place limit and the duplicate check see every earlier registration
--   select * into s from public.registration_settings where event_id = p_event_id for update;
--   v_why := app.registration_open_problem(p_event_id);
--   if v_why = 'not_open' then
--     raise exception 'submit_registration: registration is not open' using errcode = 'P0001', hint = 'registration_not_open';
--   elsif v_why = 'closed' then
--     raise exception 'submit_registration: registration has closed' using errcode = 'P0001', hint = 'registration_closed';
--   elsif v_why = 'full' then
--     raise exception 'submit_registration: every place is taken' using errcode = 'P0001', hint = 'registration_full';
--   elsif v_why is not null then
--     raise exception 'submit_registration: this event is closed' using errcode = 'P0001', hint = 'registration_event_closed';
--   end if;
--
--   -- the event's throttle comes first: a refusal below (invalid, already registered) must not be a free probe
--   if (select count(*) from public.event_registrations r
--        where r.event_id = p_event_id and r.registered_at > now() - interval '10 minutes') >= 30 then
--     raise exception 'submit_registration: too many registrations just now, try again in a few minutes'
--       using errcode = 'P0001', hint = 'registration_too_busy';
--   end if;
--
--   v_why := app.registration_draft_problem(e.format, p_contact, p_members);
--   if v_why is not null then
--     raise exception 'submit_registration: % is not valid', v_why using errcode = '22023', hint = 'registration_invalid', detail = v_why;
--   end if;
--
--   v_email := lower(app.registration_trim(p_contact ->> 'email'));
--   if exists (select 1 from public.event_registrations r
--               where r.event_id = p_event_id and r.email = v_email and app.registration_holds_place(r.id)) then
--     raise exception 'submit_registration: this email is already registered for this event'
--       using errcode = 'P0001', hint = 'registration_already_registered';
--   end if;
--
--   -- only the known fields are kept, trimmed
--   if e.format = 'btc' then
--     v_contact := jsonb_strip_nulls(jsonb_build_object(
--       'teamName', app.registration_trim(p_contact ->> 'teamName'),
--       'cafe', nullif(app.registration_trim(coalesce(p_contact ->> 'cafe', '')), ''),
--       'country', p_contact ->> 'country',
--       'email', v_email,
--       'phone', p_contact ->> 'phone'));
--     for i in 0..3 loop
--       v_members := v_members || jsonb_build_array(jsonb_build_object(
--         'name', app.registration_trim(p_members -> i ->> 'name'), 'dob', p_members -> i ->> 'dob'));
--     end loop;
--   else
--     v_contact := jsonb_strip_nulls(jsonb_build_object(
--       'name', app.registration_trim(p_contact ->> 'name'),
--       'email', v_email,
--       'phone', p_contact ->> 'phone',
--       'country', p_contact ->> 'country',
--       'cafe', nullif(app.registration_trim(coalesce(p_contact ->> 'cafe', '')), ''),
--       'dob', p_contact ->> 'dob'));
--   end if;
--
--   loop
--     v_ref := app.new_registration_reference(s.ref_prefix);
--     exit when not exists (select 1 from public.event_registrations r where r.event_id = p_event_id and r.reference = v_ref);
--   end loop;
--
--   insert into public.event_registrations (event_id, reference, contact, members, email)
--   values (p_event_id, v_ref, v_contact, v_members, v_email)
--   returning id, registered_at into v_id, v_at;
--
--   return jsonb_build_object(
--     'registration_id', v_id,
--     'reference', v_ref,
--     'registered_at', v_at,
--     'event_name', e.name,
--     'org_name', o.name,
--     'is_test', e.is_test,
--     'fee', jsonb_build_object(
--       'mode', s.fee_mode,
--       'note', s.fee_note,
--       'due_at', case when s.fee_mode = 'deadline' then v_at + make_interval(hours => s.fee_deadline_hours) end));
-- end;
-- $$;
-- -- Only the registration-submit Edge Function calls this (it checks the Cloudflare Turnstile challenge first, which the
-- -- database cannot do), so nobody can skip the challenge by calling the database directly.
-- revoke all on function public.submit_registration(text, uuid, jsonb, jsonb, boolean, text) from public, anon, authenticated;
-- grant execute on function public.submit_registration(text, uuid, jsonb, jsonb, boolean, text) to service_role;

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
  -- One email may register several teams (a coach or cafe entering two), but not the same team twice: for BTC the
  -- clash is the same email AND the same team name (case-insensitive, trimmed); every other format stays one per email.
  if exists (select 1 from public.event_registrations r
              where r.event_id = p_event_id and r.email = v_email and app.registration_holds_place(r.id)
                and (e.format <> 'btc'
                     or lower(app.registration_trim(r.contact ->> 'teamName'))
                        = lower(app.registration_trim(p_contact ->> 'teamName')))) then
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
