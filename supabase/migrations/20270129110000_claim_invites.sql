-- Seduh Score Next · Seduh ID: "Email me my Seduh ID link" (spec: EVENT-CLAIM-LINK-SPEC.md, part 2).
--
-- A registrant may tick a box on the registration form. It is stored as a timestamp (`claim_invite_at`, null = not ticked) and
-- changes nothing else about the registration. When the organiser makes the event's claim link they may also email the
-- registrants who ticked: the Edge Function `claim-invite-send` calls `claim_invites_begin` AS THE ORGANISER with the link's raw
-- token (which is never stored), receives the addresses once, and sends one email each. Each registration is stamped
-- (`claim_invite_sent_at`) in the same transaction, so a second click sends nothing; a failed send is released again.
-- The email says only the event name and the link: no placing, and no text the registrant wrote.
--
--   * public.submit_registration: same function as 20270108100000, one added column in the insert.
--   * public.event_claim_link_status: adds `invites` (how many ticked, on the roster, unsent), for the organiser's card.
--   * public.claim_invites_begin(event, token): a member of the event's organisation, a live event link whose token matches,
--     a published non-test event. Returns {event_name, org_name, items: [{id, email}]} (at most 300), stamping them.
--   * public.claim_invites_release(event, ids): a member; clears the stamp on those ids (a failed send can be tried again).
--
-- rollback (run in this order, BEFORE rolling back 20270129100000; the two restore steps name the exact file and lines to run):
--   drop function if exists public.claim_invites_release(uuid, uuid[]);
--   drop function if exists public.claim_invites_begin(uuid, text);
--   -- restore event_claim_link_status without `invites`: run lines 149-178 of 20270129100000_event_claim_link.sql
--   --   (the `create function public.event_claim_link_status`), preceded by this and followed by its revoke/grant lines 315 and 320:
--   drop function if exists public.event_claim_link_status(uuid);
--   -- restore submit_registration without the tick box: run lines 207-329 of 20270108100000_registration_same_email_other_team.sql
--   --   (its `create or replace function public.submit_registration`, through the revoke and grant on lines 328-329).
--   alter table public.event_registrations drop constraint if exists event_registrations_claim_invite_order;
--   alter table public.event_registrations drop column if exists claim_invite_sent_at, drop column if exists claim_invite_at;

alter table public.event_registrations
  add column claim_invite_at timestamptz,
  add column claim_invite_sent_at timestamptz,
  add constraint event_registrations_claim_invite_order check (claim_invite_sent_at is null or claim_invite_at is not null);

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

  -- the tick box "Email me my Seduh ID link when results are published" (2026-12-26): a timestamp, never a contact field
  insert into public.event_registrations (event_id, reference, contact, members, email, claim_invite_at)
  values (p_event_id, v_ref, v_contact, v_members, v_email,
          case when p_contact ->> 'claimInvite' = 'true' and e.format <> 'btc' then now() end)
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

create or replace function public.event_claim_link_status(p_event_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  l     app.seduh_event_claim_links%rowtype;
  v_published boolean;
begin
  v_org := app.org_id_for_event(p_event_id);
  perform app.refuse_non_member(v_org, 'events');
  if v_org is null then
    raise exception 'new row violates row-level security policy for table "events"' using errcode = '42501';
  end if;
  v_published := exists (select 1 from public.public_results pr where pr.event_id = p_event_id)
                 and not exists (select 1 from public.events e where e.id = p_event_id and e.is_test is true);
  select * into l from app.seduh_event_claim_links x where x.event_id = p_event_id and x.revoked_at is null;
  return jsonb_build_object(
    'can_issue', v_published,
    'state', case when l.id is null then 'none' when l.expires_at <= now() then 'expired' else 'open' end,
    'expires_at', l.expires_at,
    'listed', (select count(*) from public.event_entries en
                 join public.people p on p.id = en.person_id
                 join app.seduh_identities i on i.id = p.global_person_id and i.status = 'active'
                where en.event_id = p_event_id and not en.withdrawn and v_published),
    'invites', (select count(*) from public.event_registrations r
                 where r.event_id = p_event_id and v_published and r.claim_invite_at is not null
                   and not exists (select 1 from public.events ev where ev.id = p_event_id and ev.format = 'btc')
                   and r.claim_invite_sent_at is null and r.withdrawn_at is null and r.on_roster_at is not null));
end;
$$;

create function public.claim_invites_begin(p_event_id uuid, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org     uuid;
  v_items   jsonb;
  v_name    text;
  v_orgname text;
begin
  v_org := app.org_id_for_event(p_event_id);
  perform app.refuse_non_member(v_org, 'events');
  if v_org is null then
    raise exception 'new row violates row-level security policy for table "events"' using errcode = '42501';
  end if;
  -- the raw token must be this event's live link: the email carries it, so it must work
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' or not exists (
       select 1 from app.seduh_event_claim_links l
        where l.event_id = p_event_id and l.revoked_at is null and l.expires_at > now()
          and l.token_hash = app.seduh_claim_token_hash(p_token)) then
    raise exception 'That claim link is not the open one for this event.' using errcode = 'P0001', hint = 'link_invalid';
  end if;
  select e.name, o.name into v_name, v_orgname
    from public.events e join public.orgs o on o.id = e.org_id
   where e.id = p_event_id and e.is_test is not true and exists (select 1 from public.public_results pr where pr.event_id = e.id);
  if v_name is null then
    raise exception 'Publish the results first.' using errcode = 'P0001', hint = 'results_not_published';
  end if;
  with picked as (
    select r.id, r.email from public.event_registrations r
     where r.event_id = p_event_id and r.claim_invite_at is not null and r.claim_invite_sent_at is null
       and r.withdrawn_at is null and r.on_roster_at is not null
       -- BTC results are not in the Seduh ID record feed, so a BTC team member can never be listed: no invites for BTC
       and not exists (select 1 from public.events ev where ev.id = p_event_id and ev.format = 'btc')
       -- a competitor who has no Seduh ID yet is not on the claim page's list, so this email would lead nowhere: they are
       -- emailed by the sweep (claim_invites_sweep_begin) once their ID exists.
       and not (exists (select 1 from public.event_entries x where x.id = r.roster_ref)
                and not exists (select 1 from public.event_entries x
                                  join public.people pp on pp.id = x.person_id
                                  join app.seduh_identities ii on ii.id = pp.global_person_id and ii.status = 'active'
                                 where x.id = r.roster_ref))
       -- someone who already holds an open claim link (an organiser's, or the sweep's) is not sent a second, different one
       and not exists (select 1 from public.event_entries x
                         join public.people pp on pp.id = x.person_id
                         join app.seduh_claim_links cl on cl.identity_id = pp.global_person_id
                        where x.id = r.roster_ref and cl.used_at is null and cl.revoked_at is null and cl.expires_at > now())
     order by r.registered_at
     limit 300
     for update),
  stamped as (
    update public.event_registrations r set claim_invite_sent_at = now() from picked p where r.id = p.id
    returning p.id, p.email)
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'email', s.email)), '[]'::jsonb) into v_items from stamped s;
  return jsonb_build_object('event_name', left(v_name, 120), 'org_name', left(v_orgname, 120), 'items', v_items);
end;
$$;

create function public.claim_invites_release(p_event_id uuid, p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  v_org := app.org_id_for_event(p_event_id);
  perform app.refuse_non_member(v_org, 'events');
  if v_org is null then
    raise exception 'new row violates row-level security policy for table "events"' using errcode = '42501';
  end if;
  update public.event_registrations r set claim_invite_sent_at = null
   where r.event_id = p_event_id and r.id = any (coalesce(p_ids, '{}'::uuid[]))
     and r.claim_invite_sent_at > now() - interval '15 minutes'; -- only a send that has just failed, never an old, delivered one
end;
$$;

revoke all on function public.claim_invites_begin(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.claim_invites_release(uuid, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.claim_invites_begin(uuid, text) to authenticated;
grant execute on function public.claim_invites_release(uuid, uuid[]) to authenticated;
