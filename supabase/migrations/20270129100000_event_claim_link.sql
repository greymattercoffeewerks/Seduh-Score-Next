-- Seduh Score Next · Seduh ID: ONE claim link per event (spec: EVENT-CLAIM-LINK-SPEC.md).
--
-- The organiser shares one reusable link (and QR code) for a published event. A competitor opens it, taps their name in the
-- list, and the existing claim path takes over. This migration adds NO new way to get an ID: the event link only MINTS an
-- ordinary personal claim link (2 hours, single use) for the chosen person, and `claim_seduh_id` then applies exactly the
-- rules it always did (claimant check, trusted-email test, operator approval).
--
--   app.seduh_event_claim_links           one row per issued event link: SHA-256 of the token only, 30 days, revocable;
--                                         at most one open link per event. No policy and no API grant (owner/doors only).
--   app.seduh_claim_links.event_link_id   marks a personal link that an event link minted (so it can be told apart from an
--                                         organiser-issued one: an organiser's open link is never replaced by a mint)
--   public.issue_event_claim_link(event)  organiser, ONCE: returns the raw token (43 URL-safe characters)
--   public.revoke_event_claim_link(event) organiser
--   public.event_claim_link_status(event) organiser: open / none and the expiry (never a token)
--   public.public_event_claim_roster(tok) anon: the event's name and the names of people who entered it and already have a
--                                         Seduh ID that is unclaimed, with an opaque per-link key. No phone, email or id.
--   public.seduh_event_claim_mint(tok, k) SERVICE ROLE ONLY (the `seduh-event-claim` Edge Function): mints the personal link
--
-- Who is listed: an entry of a published, non-test event whose person has an ACTIVE (not opted-out, not merged) identity.
-- Names are the roster's own display names, which the event's published results payload itself shows.
--
-- Abuse limits: a personal link minted this way lasts 2 hours; at most 5 mints per person per hour and 300 per event link per
-- hour; a person whose identity already has an organiser-issued open link, an open account or a waiting claim is refused.
--
-- rollback (run as written, in this order, AFTER rolling back 20270129120000 and 20270129110000):
--   drop function if exists public.seduh_event_claim_mint(text, text);
--   drop function if exists public.public_event_claim_roster(text);
--   drop function if exists public.event_claim_link_status(uuid);
--   drop function if exists public.revoke_event_claim_link(uuid);
--   drop function if exists public.issue_event_claim_link(uuid);
--   drop function if exists app.seduh_event_claim_key(text, uuid);
--   alter table app.seduh_claim_links drop column if exists event_link_id;
--   drop table if exists app.seduh_event_claim_links;
--   alter table app.seduh_claim_audit drop constraint if exists seduh_claim_audit_action_vocab;
--   alter table app.seduh_claim_audit add constraint seduh_claim_audit_action_vocab
--     check (action in ('claim_link.issue', 'claim_link.revoke', 'claim.complete', 'claim.undo',
--                       'membership.confirm', 'membership.unconfirm', 'membership.remove', 'photo.remove',
--                       'result_dispute.open', 'result_dispute.withdraw', 'result_dispute.resolve',
--                       'claim.request', 'claim.reject', 'join.create')) not valid;
--   (`not valid`: the audit log is append-only, so any rows already written with the new actions stay; only new rows are checked.)

create table app.seduh_event_claim_links (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references public.events (id) on delete cascade,
  org_id      uuid not null references public.orgs (id) on delete cascade,
  created_by  uuid references auth.users (id) on delete set null,
  token_hash  text not null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '30 days',
  revoked_at  timestamptz,
  constraint seduh_event_claim_links_hash_key unique (token_hash),
  constraint seduh_event_claim_links_hash_shape check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint seduh_event_claim_links_window check (expires_at > created_at and expires_at <= created_at + interval '30 days')
);
create unique index seduh_event_claim_links_one_open on app.seduh_event_claim_links (event_id) where revoked_at is null;
create index seduh_event_claim_links_org on app.seduh_event_claim_links (org_id);
alter table app.seduh_event_claim_links enable row level security;
revoke all on app.seduh_event_claim_links from public, anon, authenticated, service_role;

create trigger trg_seduh_event_claim_links_parent_immutable
  before update of id, event_id, org_id, token_hash on app.seduh_event_claim_links
  for each row execute function app.forbid_parent_change('id', 'event_id', 'org_id', 'token_hash');

alter table app.seduh_claim_links
  add column event_link_id uuid references app.seduh_event_claim_links (id) on delete set null;
create index seduh_claim_links_event_link on app.seduh_claim_links (event_link_id, created_at) where event_link_id is not null;

alter table app.seduh_claim_audit drop constraint seduh_claim_audit_action_vocab;
alter table app.seduh_claim_audit add constraint seduh_claim_audit_action_vocab
  check (action in ('claim_link.issue', 'claim_link.revoke', 'claim.complete', 'claim.undo',
                    'membership.confirm', 'membership.unconfirm', 'membership.remove', 'photo.remove',
                    'result_dispute.open', 'result_dispute.withdraw', 'result_dispute.resolve',
                    'claim.request', 'claim.reject', 'join.create',
                    'event_claim_link.issue', 'event_claim_link.revoke', 'claim_link.event_mint', 'claim_link.invite_mint'));

-- the opaque key of one person on one link: useless without the link's own hash, so a key cannot be carried to another event
create function app.seduh_event_claim_key(p_link_hash text, p_person_id uuid)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(sha256(convert_to(p_link_hash || ':' || p_person_id::text, 'UTF8')), 'hex');
$$;
revoke all on function app.seduh_event_claim_key(text, uuid) from public, anon, authenticated, service_role;

-- ============ organiser doors ============

create function public.issue_event_claim_link(p_event_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org   uuid;
  v_token text;
  v_id    uuid;
  v_old   integer;
begin
  v_org := app.org_id_for_event(p_event_id);
  perform app.refuse_non_member(v_org, 'events');
  if v_org is null then
    raise exception 'new row violates row-level security policy for table "events"' using errcode = '42501';
  end if;
  if exists (select 1 from public.events e where e.id = p_event_id and e.is_test is true) then
    raise exception 'A test event has no claim link.' using errcode = 'P0001', hint = 'event_is_test';
  end if;
  if not exists (select 1 from public.public_results pr where pr.event_id = p_event_id) then
    raise exception 'Publish the results first.' using errcode = 'P0001', hint = 'results_not_published';
  end if;
  update app.seduh_event_claim_links l set revoked_at = now() where l.event_id = p_event_id and l.revoked_at is null;
  get diagnostics v_old = row_count;
  v_token := translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=' || chr(10), '-_');
  insert into app.seduh_event_claim_links (event_id, org_id, created_by, token_hash)
  values (p_event_id, v_org, auth.uid(), app.seduh_claim_token_hash(v_token))
  returning id into v_id;
  perform app.seduh_claim_audit_write('event_claim_link.issue', v_org, null, null, null,
    jsonb_build_object('event_link_id', v_id, 'replaced', v_old));
  return v_token;
end;
$$;

create function public.revoke_event_claim_link(p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_id  uuid;
begin
  v_org := app.org_id_for_event(p_event_id);
  perform app.refuse_non_member(v_org, 'events');
  if v_org is null then
    raise exception 'new row violates row-level security policy for table "events"' using errcode = '42501';
  end if;
  update app.seduh_event_claim_links l set revoked_at = now()
   where l.event_id = p_event_id and l.revoked_at is null returning l.id into v_id;
  if v_id is null then
    raise exception 'There is no open claim link for this event.' using errcode = 'P0001', hint = 'no_open_link';
  end if;
  perform app.seduh_claim_audit_write('event_claim_link.revoke', v_org, null, null, null,
    jsonb_build_object('event_link_id', v_id));
end;
$$;

create function public.event_claim_link_status(p_event_id uuid)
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
                where en.event_id = p_event_id and not en.withdrawn and v_published));
end;
$$;

-- ============ the anonymous roster ============

create function public.public_event_claim_roster(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l       app.seduh_event_claim_links%rowtype;
  v_ev    record;
  v_rows  jsonb;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    return jsonb_build_object('status', 'invalid');
  end if;
  select * into l from app.seduh_event_claim_links x where x.token_hash = app.seduh_claim_token_hash(p_token);
  if l.id is null or l.revoked_at is not null then
    return jsonb_build_object('status', 'invalid');
  end if;
  if l.expires_at <= now() then
    return jsonb_build_object('status', 'expired');
  end if;
  select e.name, e.event_date, o.name as org_name into v_ev
    from public.events e join public.orgs o on o.id = e.org_id
   where e.id = l.event_id and e.is_test is not true
     and exists (select 1 from public.public_results pr where pr.event_id = e.id);
  if not found then
    return jsonb_build_object('status', 'invalid');
  end if;
  select coalesce(jsonb_agg(r.j order by r.nm), '[]'::jsonb) into v_rows
    from (
      select btrim(en.display_name) as nm,
             jsonb_build_object(
               'key', app.seduh_event_claim_key(l.token_hash, p.id),
               'name', left(btrim(en.display_name), 120),
               'state', case
                 when exists (select 1 from app.seduh_accounts a where a.identity_id = i.id and a.closed_at is null) then 'claimed'
                 when exists (select 1 from app.seduh_claim_requests q where q.identity_id = i.id and q.status = 'pending') then 'waiting'
                 else 'open' end) as j
        from public.event_entries en
        join public.people p on p.id = en.person_id
        join app.seduh_identities i on i.id = p.global_person_id and i.status = 'active'
       where en.event_id = l.event_id and not en.withdrawn and nullif(btrim(en.display_name), '') is not null
         -- only a name the organiser's published payload itself shows (a podium-only publish lists the podium only);
         -- the payload's strings are read once, not once per entrant
         and btrim(en.display_name) in (
               select jsonb_path_query(pr.payload, '$.** ? (@.type() == "string")') #>> '{}'
                 from public.public_results pr where pr.event_id = l.event_id)
       order by btrim(en.display_name), p.id
       limit 300
    ) r;
  return jsonb_build_object('status', 'ok', 'event_name', left(v_ev.name, 120), 'event_date', v_ev.event_date,
                            'organiser_name', left(v_ev.org_name, 120), 'people', v_rows);
end;
$$;

-- ============ the mint (service role only) ============

create function public.seduh_event_claim_mint(p_token text, p_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  l          app.seduh_event_claim_links%rowtype;
  v_person   uuid;
  v_identity uuid;
  v_status   text;
  v_token    text;
  v_link     uuid;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' or p_key is null or p_key !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('status', 'invalid');
  end if;
  select * into l from app.seduh_event_claim_links x where x.token_hash = app.seduh_claim_token_hash(p_token) for update;
  if l.id is null or l.revoked_at is not null then
    return jsonb_build_object('status', 'invalid');
  end if;
  if l.expires_at <= now() then
    return jsonb_build_object('status', 'expired');
  end if;
  if not exists (select 1 from public.public_results pr where pr.event_id = l.event_id)
     or exists (select 1 from public.events e where e.id = l.event_id and e.is_test is true) then
    return jsonb_build_object('status', 'invalid');
  end if;
  -- the key must belong to a person of THIS event's roster
  select p.id, p.global_person_id into v_person, v_identity
    from public.event_entries en join public.people p on p.id = en.person_id
   where en.event_id = l.event_id and not en.withdrawn and p.global_person_id is not null
     and app.seduh_event_claim_key(l.token_hash, p.id) = p_key
   limit 1;
  if v_person is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  if (select count(*) from app.seduh_claim_links x where x.event_link_id = l.id and x.created_at > now() - interval '1 hour') >= 300 then
    return jsonb_build_object('status', 'too_many');
  end if;
  select i.status into v_status from app.seduh_identities i where i.id = v_identity for update;
  if v_status is distinct from 'active' then
    return jsonb_build_object('status', 'unavailable');
  end if;
  if exists (select 1 from app.seduh_accounts a where a.identity_id = v_identity and a.closed_at is null) then
    return jsonb_build_object('status', 'claimed');
  end if;
  if exists (select 1 from app.seduh_claim_requests q where q.identity_id = v_identity and q.status = 'pending') then
    return jsonb_build_object('status', 'waiting');
  end if;
  -- an organiser's own live link is never replaced from outside: the person is told to use it
  if exists (select 1 from app.seduh_claim_links x
              where x.identity_id = v_identity and x.used_at is null and x.revoked_at is null and x.expires_at > now()
                and x.event_link_id is null) then
    return jsonb_build_object('status', 'has_link');
  end if;
  if (select count(*) from app.seduh_claim_links x
       where x.identity_id = v_identity and x.event_link_id = l.id and x.created_at > now() - interval '1 hour') >= 5 then
    return jsonb_build_object('status', 'too_many');
  end if;
  -- at most one open link per identity: retire this person's earlier minted ones (and any expired organiser link)
  update app.seduh_claim_links x set revoked_at = now()
   where x.identity_id = v_identity and x.used_at is null and x.revoked_at is null;
  v_token := translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=' || chr(10), '-_');
  insert into app.seduh_claim_links (identity_id, org_id, issued_by, token_hash, expires_at, event_link_id)
  values (v_identity, l.org_id, null, app.seduh_claim_token_hash(v_token), now() + interval '2 hours', l.id)
  returning id into v_link;
  perform app.seduh_claim_audit_write('claim_link.event_mint', l.org_id, v_identity, v_link, null,
    jsonb_build_object('event_link_id', l.id));
  return jsonb_build_object('status', 'ok', 'token', v_token);
end;
$$;

revoke all on function public.issue_event_claim_link(uuid) from public, anon, authenticated, service_role;
revoke all on function public.revoke_event_claim_link(uuid) from public, anon, authenticated, service_role;
revoke all on function public.event_claim_link_status(uuid) from public, anon, authenticated, service_role;
revoke all on function public.public_event_claim_roster(text) from public, anon, authenticated, service_role;
revoke all on function public.seduh_event_claim_mint(text, text) from public, anon, authenticated, service_role;
grant execute on function public.issue_event_claim_link(uuid) to authenticated;
grant execute on function public.revoke_event_claim_link(uuid) to authenticated;
grant execute on function public.event_claim_link_status(uuid) to authenticated;
grant execute on function public.public_event_claim_roster(text) to anon, authenticated;
grant execute on function public.seduh_event_claim_mint(text, text) to service_role;
