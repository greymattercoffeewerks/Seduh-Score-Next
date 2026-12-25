-- Open results submission (no account). A person who ran a competition elsewhere sends the final placings through the
-- results-submit Edge Function (bot check, rate limits, emailed 6-digit code). The page can only ADD a row to a holding table
-- that no API role can read or change. The owner reviews each row in the World Console; approving creates a results-only event
-- under the community organisation and publishes it as Organiser-reported through the existing results-only publisher.
--
-- Reuses from 20261222100000_org_signup_requests.sql, without a second copy: public.signup_allow (rate limits) and
-- public.signup_code (the code store, keyed here by 'results:' || email so a code for one flow never opens the other).
--
-- Reviewed by: security-reviewer (hard gate), schema-guardian.

-- ============ platform data (no API role has table access) ============
create table app.results_public_settings (
  singleton        boolean primary key default true check (singleton),
  -- the organisation that holds every approved open submission; set by the owner (owner SQL), never by an API
  community_org_id uuid not null references public.orgs (id)
);
alter table app.results_public_settings enable row level security;
revoke all on app.results_public_settings from public, anon, authenticated, service_role;

create table app.results_public_submissions (
  id               uuid primary key default gen_random_uuid(),
  status           text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'expired')),
  sender_name      text not null check (char_length(sender_name) between 1 and 80 and sender_name !~ '[[:cntrl:]]'),
  sender_email     text not null check (sender_email = lower(sender_email) and char_length(sender_email) <= 254),
  -- who the sender says organised the event: free text, shown on the public page as "Organised by ..."
  organiser_name   text not null check (char_length(organiser_name) between 1 and 120 and organiser_name !~ '[[:cntrl:]]'),
  -- optional evidence, https only, never fetched by us; the owner opens it by hand
  -- https only, no whitespace or control characters, 12 to 300 characters in all (the form and the Edge Function use 300). The length
  -- is its own check: a regex repeat count above 255 is refused by Postgres ("invalid repetition count(s)").
  proof_url        text check (proof_url is null or (proof_url ~ '^https://[^[:space:][:cntrl:]]+$' and char_length(proof_url) between 12 and 300)),
  event_name       text not null check (char_length(event_name) between 1 and 120 and event_name !~ '[[:cntrl:]]'),
  event_date       date,
  venue            text check (venue is null or (char_length(venue) between 1 and 120 and venue !~ '[[:cntrl:]]')),
  city             text check (city is null or (char_length(city) between 1 and 80 and city !~ '[[:cntrl:]]')),
  competition_name text check (competition_name is null or (char_length(competition_name) between 1 and 160 and competition_name !~ '[[:cntrl:]]')),
  -- [{place, name, team, country}] rebuilt by app.results_public_rebuild_placings: 1 to 64 rows
  placings         jsonb not null check (jsonb_typeof(placings) = 'array' and jsonb_array_length(placings) between 1 and 64),
  consent_at       timestamptz not null,
  email_verified_at timestamptz not null,
  -- keyed hash of the caller's network address (never the address): a signal for the owner's review, not a limit
  source_fp        text not null check (char_length(source_fp) <= 128),
  created_at       timestamptz not null default now(),
  reviewed_by      uuid,
  reviewed_at      timestamptz,
  decision_note    text check (decision_note is null or (char_length(decision_note) between 1 and 500 and decision_note !~ '[[:cntrl:]]')),
  check_method     text check (check_method is null or check_method in ('confirmed_with_contact', 'found_on_group_page', 'known_to_me')),
  event_id         uuid,
  expires_at       timestamptz not null default now() + interval '30 days',
  check ((status = 'approved') = (event_id is not null)),
  check ((status in ('approved', 'rejected')) = (reviewed_at is not null))
);
create index results_public_queue on app.results_public_submissions (status, created_at);
create index results_public_sender on app.results_public_submissions (sender_email);
create index results_public_fp on app.results_public_submissions (source_fp, created_at);
-- the same sender cannot have the same event waiting twice
create unique index results_public_one_pending on app.results_public_submissions
  (sender_email, lower(event_name), coalesce(event_date, date '0001-01-01')) where status = 'pending';
alter table app.results_public_submissions enable row level security;
revoke all on app.results_public_submissions from public, anon, authenticated, service_role;

-- ============ the organiser's name travels with the result ============
alter table public.results_only_submissions
  add column organiser_name text constraint results_only_organiser_name check (
    organiser_name is null or (char_length(organiser_name) between 1 and 120 and organiser_name !~ '[[:cntrl:]]'));
-- the public.results_only_submissions column grant (member read) is by column list; organiser_name is not granted on purpose:
-- a member of the community organisation sees nothing new, and the public payload carries it.

-- app.results_only_publish as 20261230100000, plus 'organiser_name' in the payload (null for an organisation's own submission)
create or replace function app.results_only_publish(p_submission_id uuid, p_by uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.results_only_submissions;
  e public.events;
begin
  select * into s from public.results_only_submissions where id = p_submission_id;
  select * into e from public.events where id = s.event_id;
  if s.id is null or e.id is null or e.format <> 'results_only' or e.is_test then
    raise exception 'results_only_publish: nothing to publish' using errcode = 'P0001';
  end if;
  perform set_config('app.results_only_door', 'on', true);
  insert into public.public_results (org_id, event_id, payload, published_by)
  values (s.org_id, s.event_id,
    jsonb_build_object(
      'format', 'results_only',
      'source', 'organiser_reported',
      'competition_name', s.competition_name,
      'event_name', s.event_name,
      'event_date', s.event_date,
      'venue', s.venue,
      'city', s.city,
      'placings', s.placings,
      'consent', jsonb_build_object('by_role', 'organiser', 'at', s.consent_at))
      -- only an open submission carries the group the sender named; an organisation's own payload keeps exactly its old keys
      || case when s.organiser_name is not null then jsonb_build_object('organiser_name', s.organiser_name) else '{}'::jsonb end,
    p_by)
  on conflict (event_id) do update
    set payload = excluded.payload,
        published_at = now(),
        published_by = excluded.published_by;
  perform set_config('app.results_only_door', '', true);
end;
$$;
revoke all on function app.results_only_publish(uuid, uuid) from public, anon, authenticated, service_role;

-- ============ validation (copies of the checks inside submit_results_only; that function is left untouched) ============
create or replace function app.results_public_event(p_event jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_name text; v_venue text; v_city text; v_comp text; v_raw text; v_date date;
begin
  if p_event is null or jsonb_typeof(p_event) <> 'object' then
    raise exception 'event_invalid' using errcode = '22023', hint = 'name_required';
  end if;
  if (jsonb_typeof(p_event -> 'name') not in ('string', 'null')
      or jsonb_typeof(p_event -> 'venue') not in ('string', 'null')
      or jsonb_typeof(p_event -> 'city') not in ('string', 'null')
      or jsonb_typeof(p_event -> 'competition_name') not in ('string', 'null')
      or jsonb_typeof(p_event -> 'event_date') not in ('string', 'null')) then
    raise exception 'event_invalid' using errcode = '22023', hint = 'event_invalid';
  end if;
  v_name := app.results_only_clean(p_event ->> 'name');
  if v_name is null then
    raise exception 'name_required' using errcode = '22023', hint = 'name_required';
  end if;
  v_venue := app.results_only_clean(p_event ->> 'venue');
  v_city := app.results_only_clean(p_event ->> 'city');
  v_comp := app.results_only_clean(p_event ->> 'competition_name');
  if char_length(v_name) > 120 or not app.results_only_text_ok(v_name)
     or char_length(coalesce(v_venue, '')) > 120 or not app.results_only_text_ok(v_venue)
     or char_length(coalesce(v_city, '')) > 80 or not app.results_only_text_ok(v_city)
     or char_length(coalesce(v_comp, '')) > 160 or not app.results_only_text_ok(v_comp) then
    raise exception 'event_invalid' using errcode = '22023', hint = 'event_invalid';
  end if;
  v_raw := nullif(btrim(p_event ->> 'event_date'), '');
  if v_raw is not null then
    if v_raw !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'event_invalid' using errcode = '22023', hint = 'event_invalid';
    end if;
    begin
      v_date := v_raw::date;
    exception when others then
      raise exception 'event_invalid' using errcode = '22023', hint = 'event_invalid';
    end;
  end if;
  return jsonb_build_object('name', v_name, 'venue', v_venue, 'city', v_city, 'competition_name', v_comp, 'event_date', v_date);
end;
$$;
revoke all on function app.results_public_event(jsonb) from public, anon, authenticated, service_role;

create or replace function app.results_public_rebuild_placings(p_placings jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_rows jsonb := '[]'::jsonb; v_out jsonb; v_el jsonb; v_ord integer := 0;
  v_place numeric; v_pname text; v_team text; v_country text;
begin
  if p_placings is null or jsonb_typeof(p_placings) <> 'array' or jsonb_array_length(p_placings) = 0 then
    raise exception 'placings_invalid' using errcode = '22023', hint = 'placings_invalid';
  end if;
  if jsonb_array_length(p_placings) > 64 then
    raise exception 'placings_too_many' using errcode = '22023', hint = 'placings_too_many';
  end if;
  for v_el in select value from jsonb_array_elements(p_placings) loop
    v_ord := v_ord + 1;
    if jsonb_typeof(v_el) <> 'object' or jsonb_typeof(v_el -> 'place') is distinct from 'number' then
      raise exception 'placings_invalid' using errcode = '22023', hint = 'placings_invalid';
    end if;
    v_place := (v_el ->> 'place')::numeric;
    if v_place <> trunc(v_place) or v_place < 1 or v_place > 999 then
      raise exception 'placings_invalid' using errcode = '22023', hint = 'placings_invalid';
    end if;
    if jsonb_typeof(v_el -> 'name') is distinct from 'string' then
      raise exception 'name_required' using errcode = '22023', hint = 'name_required';
    end if;
    if jsonb_typeof(v_el -> 'team') not in ('string', 'null') or jsonb_typeof(v_el -> 'country') not in ('string', 'null') then
      raise exception 'placings_invalid' using errcode = '22023', hint = 'placings_invalid';
    end if;
    v_pname := app.results_only_clean(v_el ->> 'name');
    if v_pname is null then
      raise exception 'name_required' using errcode = '22023', hint = 'name_required';
    end if;
    v_team := app.results_only_clean(v_el ->> 'team');
    v_country := upper(app.results_only_clean(v_el ->> 'country'));
    if char_length(v_pname) > 120 or not app.results_only_text_ok(v_pname)
       or char_length(coalesce(v_team, '')) > 120 or not app.results_only_text_ok(v_team)
       or (v_country is not null and v_country !~ '^[A-Z]{2}$') then
      raise exception 'placings_invalid' using errcode = '22023', hint = 'placings_invalid';
    end if;
    v_rows := v_rows || jsonb_build_array(jsonb_build_object(
      'place', v_place::integer, 'ord', v_ord, 'name', v_pname, 'team', v_team, 'country', v_country));
  end loop;
  select jsonb_agg(jsonb_build_object('place', r -> 'place', 'name', r -> 'name', 'team', r -> 'team', 'country', r -> 'country')
                   order by (r ->> 'place')::integer, (r ->> 'ord')::integer)
    into v_out from jsonb_array_elements(v_rows) r;
  return v_out;
end;
$$;
revoke all on function app.results_public_rebuild_placings(jsonb) from public, anon, authenticated, service_role;

-- Old rejected and expired rows go, with their names. Called by the public door and the admin list; no scheduler needed.
create or replace function app.results_public_purge()
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  update app.results_public_submissions set status = 'expired' where status = 'pending' and expires_at <= now();
  delete from app.results_public_submissions
   where status in ('rejected', 'expired') and coalesce(reviewed_at, expires_at) < now() - interval '30 days';
$$;
revoke all on function app.results_public_purge() from public, anon, authenticated, service_role;

-- ============ the public door (service role only: the Edge Function after the bot check, rate limits and the code) ============
create or replace function public.submit_results_public(p_form jsonb, p_digest text, p_fp text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_email  text := lower(btrim(p_form ->> 'email'));
  v_sname  text;
  v_org    text;
  v_proof  text;
  v_ev     jsonb;
  v_place  jsonb;
  v_id     uuid;
begin
  perform app.results_public_purge();
  -- the code: single use, bound to this address, never the org sign-up flow's code
  delete from app.org_signup_codes where email = 'results:' || v_email and digest = p_digest and expires_at > now();
  if not found then
    raise exception 'submit_results_public: code' using errcode = '22023', hint = 'code_invalid';
  end if;
  if p_form is null or jsonb_typeof(p_form) <> 'object' or (p_form -> 'consent') is distinct from 'true'::jsonb then
    raise exception 'submit_results_public: consent' using errcode = '22023', hint = 'consent_required';
  end if;
  if jsonb_typeof(p_form -> 'sender_name') is distinct from 'string' or jsonb_typeof(p_form -> 'organiser_name') is distinct from 'string'
     or jsonb_typeof(p_form -> 'proof_url') not in ('string', 'null') then
    raise exception 'submit_results_public: sender' using errcode = '22023', hint = 'sender_invalid';
  end if;
  v_sname := app.results_only_clean(p_form ->> 'sender_name');
  v_org := app.results_only_clean(p_form ->> 'organiser_name');
  v_proof := app.results_only_clean(p_form ->> 'proof_url');
  if v_sname is null or char_length(v_sname) > 80 or not app.results_only_text_ok(v_sname)
     or v_org is null or char_length(v_org) > 120 or not app.results_only_text_ok(v_org)
     or (v_proof is not null and (v_proof !~ '^https://[^[:space:][:cntrl:]]+$' or char_length(v_proof) not between 12 and 300 or not app.results_only_text_ok(v_proof))) then
    raise exception 'submit_results_public: sender' using errcode = '22023', hint = 'sender_invalid';
  end if;
  v_ev := app.results_public_event(p_form -> 'event');
  v_place := app.results_public_rebuild_placings(p_form -> 'placings');
  -- no more than three waiting from one address, and one fixed source cannot flood the queue
  if (select count(*) from app.results_public_submissions where sender_email = v_email and status = 'pending') >= 3 then
    raise exception 'submit_results_public: too many waiting' using errcode = 'P0001', hint = 'too_many_pending';
  end if;
  -- a global ceiling, not a per-source one: the gateway's forwarded address may be shared, so it cannot be a hard limit here
  if (select count(*) from app.results_public_submissions where status = 'pending') >= 200 then
    raise exception 'submit_results_public: busy' using errcode = 'P0001', hint = 'rate_limited';
  end if;
  begin
    insert into app.results_public_submissions
      (sender_name, sender_email, organiser_name, proof_url, event_name, event_date, venue, city, competition_name, placings,
       consent_at, email_verified_at, source_fp)
    values (v_sname, v_email, v_org, v_proof, v_ev ->> 'name', (v_ev ->> 'event_date')::date, v_ev ->> 'venue', v_ev ->> 'city',
            v_ev ->> 'competition_name', v_place, now(), now(), left(coalesce(p_fp, ''), 128))
    returning id into v_id;
  exception when unique_violation then
    raise exception 'submit_results_public: already waiting' using errcode = 'P0001', hint = 'already_submitted';
  end;
  return v_id;
end;
$$;
revoke all on function public.submit_results_public(jsonb, text, text) from public, anon, authenticated, service_role;
grant execute on function public.submit_results_public(jsonb, text, text) to service_role;

-- ============ the owner's review ============
-- Owner only (app.signup_owner_only), as the organiser sign-up decisions are.
create or replace function public.admin_list_results_public(p_status text default 'pending')
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  perform app.signup_owner_only();
  if p_status is null or p_status not in ('pending', 'approved', 'rejected') then
    raise exception 'admin_list_results_public: status' using errcode = '22023', hint = 'status_invalid';
  end if;
  perform app.results_public_purge();
  return (select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at), '[]'::jsonb) from (
    select s.id, s.status, s.sender_name, s.sender_email, s.organiser_name, s.proof_url, s.event_name, s.event_date,
           s.venue, s.city, s.competition_name, s.placings, s.consent_at, s.email_verified_at,
           s.created_at::text as created_at_exact, s.created_at, s.decision_note, s.check_method,
           split_part(s.sender_email, '@', 2) as email_domain,
           split_part(s.sender_email, '@', 2) = any (array['gmail.com','googlemail.com','yahoo.com','outlook.com','hotmail.com',
             'live.com','icloud.com','proton.me','protonmail.com','qq.com','163.com','yahoo.com.sg','yahoo.com.my','mail.com'])
             as free_email,
           (select count(*) from app.results_public_submissions o where o.sender_email = s.sender_email and o.id <> s.id
              and o.status = 'approved') as earlier_approved,
           (select count(*) from app.results_public_submissions o where o.sender_email = s.sender_email and o.id <> s.id
              and o.status = 'rejected') as earlier_rejected,
           (select count(*) from app.results_public_submissions o where o.id <> s.id
              and lower(o.event_name) = lower(s.event_name) and o.event_date is not distinct from s.event_date) as same_event_elsewhere,
           (select count(*) from app.results_public_submissions o where o.source_fp = s.source_fp and o.id <> s.id
              and o.created_at > now() - interval '7 days') as same_source_week
      from app.results_public_submissions s
     where s.status = p_status
     order by s.created_at
     limit 200) q);
end;
$$;
revoke all on function public.admin_list_results_public(text) from public, anon, authenticated, service_role;
grant execute on function public.admin_list_results_public(text) to authenticated;

create or replace function public.admin_review_results_public(
  p_id uuid, p_decision text, p_note text, p_check_method text, p_expected_created_at text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  s      app.results_public_submissions;
  v_note text;
  v_org  uuid;
  v_ev   uuid;
  v_sub  uuid;
begin
  perform app.require_platform_admin();
  perform app.signup_owner_only();
  if p_decision is null or p_decision not in ('approve', 'reject') then
    raise exception 'admin_review_results_public: decision' using errcode = '22023', hint = 'decision_invalid';
  end if;
  v_note := app.results_only_clean(p_note);
  if v_note is not null and (char_length(v_note) > 500 or not app.results_only_text_ok(v_note)) then
    raise exception 'admin_review_results_public: note' using errcode = '22023', hint = 'note_invalid';
  end if;
  select * into s from app.results_public_submissions where id = p_id for update;
  if not found or s.status <> 'pending' or s.expires_at <= now() then
    raise exception 'admin_review_results_public: closed' using errcode = 'P0001', hint = 'already_reviewed';
  end if;
  -- the owner decides on what they opened: the exact timestamp text the list returned
  if p_expected_created_at is distinct from s.created_at::text then
    raise exception 'admin_review_results_public: changed' using errcode = 'P0001', hint = 'submission_changed';
  end if;

  if p_decision = 'approve' then
    if p_check_method is null or p_check_method not in ('confirmed_with_contact', 'found_on_group_page', 'known_to_me') then
      raise exception 'admin_review_results_public: check method' using errcode = '22023', hint = 'check_method_required';
    end if;
    select community_org_id into v_org from app.results_public_settings;
    if v_org is null then
      raise exception 'admin_review_results_public: no community organisation' using errcode = 'P0001', hint = 'community_org_missing';
    end if;
    -- the event insert runs the same membership gate as every tenant write (app.refuse_non_member), so the owner must be a member
    -- of the community organisation (owner SQL, rollout step 3). Said plainly here instead of as a bare 42501 from a trigger.
    if not app.is_org_member(v_org) then
      raise exception 'admin_review_results_public: owner is not a member of the community organisation'
        using errcode = 'P0001', hint = 'community_org_member_required';
    end if;
    insert into public.events (org_id, format, name, event_date, venue, city, status, is_test, ended_at, ended_by, ended_via)
    values (v_org, 'results_only', s.event_name, s.event_date, s.venue, s.city, 'concluded', false, now(), auth.uid(), 'concluded')
    returning id into v_ev;
    insert into public.results_only_submissions
      (org_id, event_id, event_name, event_date, venue, city, competition_name, organiser_name, placings, consent_at, consent_by,
       status, submitted_by, auto_approved, reviewed_at, reviewed_by, review_note)
    values (v_org, v_ev, s.event_name, s.event_date, s.venue, s.city, s.competition_name, s.organiser_name, s.placings,
            s.consent_at, auth.uid(), 'approved', auth.uid(), false, now(), auth.uid(), v_note)
    returning id into v_sub;
    perform app.results_only_publish(v_sub, auth.uid());
    update app.results_public_submissions
       set status = 'approved', reviewed_by = auth.uid(), reviewed_at = now(), decision_note = v_note,
           check_method = p_check_method, event_id = v_ev
     where id = s.id;
  else
    update app.results_public_submissions
       set status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now(), decision_note = v_note
     where id = s.id;
  end if;

  perform app.admin_audit('results_public.' || p_decision, v_org, null,
    jsonb_build_object('submission_id', s.id, 'event_id', v_ev, 'check_method', p_check_method));
  -- the sender's address goes back to the Edge Function so it can send the decision email; it never reaches a browser
  return jsonb_build_object('submission_id', s.id, 'event_id', v_ev, 'sender_email', s.sender_email,
    'sender_name', s.sender_name, 'event_name', s.event_name, 'note', v_note,
    'status', case p_decision when 'approve' then 'approved' else 'rejected' end);
end;
$$;
revoke all on function public.admin_review_results_public(uuid, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.admin_review_results_public(uuid, text, text, text, text) to authenticated;

-- rollback:
--   drop function if exists public.admin_review_results_public(uuid, text, text, text, text);
--   drop function if exists public.admin_list_results_public(text);
--   drop function if exists public.submit_results_public(jsonb, text, text);
--   drop function if exists app.results_public_purge();
--   drop function if exists app.results_public_rebuild_placings(jsonb);
--   drop function if exists app.results_public_event(jsonb);
--   -- app.results_only_publish: the 20261230100000 body (no 'organiser_name'); run BEFORE dropping the column below
--   create or replace function app.results_only_publish(p_submission_id uuid, p_by uuid)
--   returns void
--   language plpgsql
--   security definer
--   set search_path = ''
--   as $$
--   declare
--     s public.results_only_submissions;
--     e public.events;
--   begin
--     select * into s from public.results_only_submissions where id = p_submission_id;
--     select * into e from public.events where id = s.event_id;
--     if s.id is null or e.id is null or e.format <> 'results_only' or e.is_test then
--       raise exception 'results_only_publish: nothing to publish' using errcode = 'P0001';
--     end if;
--     perform set_config('app.results_only_door', 'on', true);
--     insert into public.public_results (org_id, event_id, payload, published_by)
--     values (s.org_id, s.event_id,
--       jsonb_build_object(
--         'format', 'results_only',
--         'source', 'organiser_reported',
--         'competition_name', s.competition_name,
--         'event_name', s.event_name,
--         'event_date', s.event_date,
--         'venue', s.venue,
--         'city', s.city,
--         'placings', s.placings,
--         'consent', jsonb_build_object('by_role', 'organiser', 'at', s.consent_at)),
--       p_by)
--     on conflict (event_id) do update
--       set payload = excluded.payload,
--           published_at = now(),
--           published_by = excluded.published_by;
--     perform set_config('app.results_only_door', '', true);
--   end;
--   $$;
--   alter table public.results_only_submissions drop column if exists organiser_name;
--   drop table if exists app.results_public_submissions;
--   drop table if exists app.results_public_settings;
