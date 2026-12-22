-- Competitor registration: one email may register more than one BTC team in an event (owner decision, 2026-12-22).
-- Before: one live registration per email in an event, for every format. Now, for BTC, a clash is the same email AND the
-- same team name (case-insensitive, trimmed); a different team name under the same email is fine. Cup Taster and
-- Throwdown keep one live registration per email. Only a registration that still holds a place counts, as before.
-- The rule lives in three functions and all three change together, so the organiser can restore a withdrawn team or tick
-- a late fee on an auto-released one exactly when a new registration of it would be accepted:
--   public.submit_registration, public.set_registration_withdrawn (restore), public.set_registration_fee (late tick).
-- Nothing else in them changes (same signatures, same grants), and no table, index or policy changes. pgTAP 105 covers it.
--
-- rollback (restores the 20261213100000 bodies):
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
--
-- create or replace function public.set_registration_fee(p_org_id uuid, p_registration_id uuid, p_received_on date, p_note text)
-- returns void
-- language plpgsql
-- volatile
-- security definer
-- set search_path = ''
-- as $$
-- begin
--   perform app.registration_guard('set_registration_fee', p_org_id,
--     (select r.event_id from public.event_registrations r where r.id = p_registration_id));
--   if p_received_on is not null and (p_received_on > current_date + 1 or p_received_on < date '2020-01-01') then
--     raise exception 'set_registration_fee: the date is not a real payment date' using errcode = '22023', hint = 'registration_fee_date';
--   end if;
--   -- A late tick on a registration whose place was auto-released gives it a place back: like a restore, it must still fit
--   -- (the place limit, and one live registration per email), checked under the same lock as a new registration.
--   if p_received_on is not null and not coalesce(app.registration_holds_place(p_registration_id), true)
--      and (select r.withdrawn_at from public.event_registrations r where r.id = p_registration_id) is null then
--     perform 1 from public.registration_settings s
--       where s.event_id = (select r.event_id from public.event_registrations r where r.id = p_registration_id) for update;
--     if exists (select 1 from public.event_registrations r
--                  join public.event_registrations me on me.id = p_registration_id
--                 where r.event_id = me.event_id and r.email = me.email and r.id <> me.id and app.registration_holds_place(r.id)) then
--       raise exception 'set_registration_fee: this email has another live registration'
--         using errcode = 'P0001', hint = 'registration_already_registered';
--     end if;
--     if (select s.place_limit from public.registration_settings s join public.event_registrations me on me.event_id = s.event_id
--          where me.id = p_registration_id)
--        <= (select count(*) from public.event_registrations r join public.event_registrations me on me.event_id = r.event_id
--             where me.id = p_registration_id and app.registration_holds_place(r.id)) then
--       raise exception 'set_registration_fee: every place is taken' using errcode = 'P0001', hint = 'registration_full';
--     end if;
--   end if;
--   update public.event_registrations
--      set fee_received_on = p_received_on, fee_note = nullif(btrim(coalesce(p_note, '')), '')
--    where id = p_registration_id;
-- end;
-- $$;
-- revoke all on function public.set_registration_fee(uuid, uuid, date, text) from public, anon;
-- grant execute on function public.set_registration_fee(uuid, uuid, date, text) to authenticated;
--
-- create or replace function public.set_registration_withdrawn(p_org_id uuid, p_registration_id uuid, p_withdrawn boolean)
-- returns void
-- language plpgsql
-- volatile
-- security definer
-- set search_path = ''
-- as $$
-- begin
--   perform app.registration_guard('set_registration_withdrawn', p_org_id,
--     (select r.event_id from public.event_registrations r where r.id = p_registration_id));
--   if p_withdrawn is null then
--     raise exception 'set_registration_withdrawn: say withdrawn or not' using errcode = '22023', hint = 'registration_bad_request';
--   end if;
--   if not p_withdrawn then
--     -- a restore must still fit: the place limit and one live registration per email (someone may have taken the place)
--     perform 1 from public.registration_settings s where s.event_id = (select event_id from public.event_registrations where id = p_registration_id) for update;
--     if exists (select 1 from public.event_registrations r
--                  join public.event_registrations me on me.id = p_registration_id
--                 where r.event_id = me.event_id and r.email = me.email and r.id <> me.id and app.registration_holds_place(r.id))
--        and (select withdrawn_at from public.event_registrations where id = p_registration_id) is not null then
--       raise exception 'set_registration_withdrawn: this email has another live registration' using errcode = 'P0001', hint = 'registration_already_registered';
--     end if;
--     if (select withdrawn_at from public.event_registrations where id = p_registration_id) is not null
--        and (select s.place_limit from public.registration_settings s join public.event_registrations me on me.event_id = s.event_id
--              where me.id = p_registration_id) <= (select count(*) from public.event_registrations r join public.event_registrations me
--              on me.event_id = r.event_id where me.id = p_registration_id and app.registration_holds_place(r.id)) then
--       raise exception 'set_registration_withdrawn: every place is taken' using errcode = 'P0001', hint = 'registration_full';
--     end if;
--   end if;
--   update public.event_registrations
--      set withdrawn_at = case when p_withdrawn then coalesce(withdrawn_at, now()) end
--    where id = p_registration_id;
-- end;
-- $$;
-- revoke all on function public.set_registration_withdrawn(uuid, uuid, boolean) from public, anon;
-- grant execute on function public.set_registration_withdrawn(uuid, uuid, boolean) to authenticated;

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
                 join public.events ev on ev.id = me.event_id
                where r.event_id = me.event_id and r.email = me.email and r.id <> me.id and app.registration_holds_place(r.id)
                  and (ev.format <> 'btc'
                       or lower(app.registration_trim(r.contact ->> 'teamName'))
                          = lower(app.registration_trim(me.contact ->> 'teamName')))) then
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
                 join public.events ev on ev.id = me.event_id
                where r.event_id = me.event_id and r.email = me.email and r.id <> me.id and app.registration_holds_place(r.id)
                  and (ev.format <> 'btc'
                       or lower(app.registration_trim(r.contact ->> 'teamName'))
                          = lower(app.registration_trim(me.contact ->> 'teamName'))))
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
