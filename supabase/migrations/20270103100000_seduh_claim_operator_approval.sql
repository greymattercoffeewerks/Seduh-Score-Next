-- Seduh Score Next · F-01 follow-up: operator approval of Seduh ID claims that nothing independent backs
-- (owner decision 2026-12-21: "close it"; PR 733 closed the lazy attack, this closes the second-mailbox one).
--
-- DO NOT ADD A "TRUSTED EMAIL" ROUTE (decision 2026-12-22). Today NO path in the app marks a roster email as trusted: roster
-- emails come only through signed-in organiser writes (the registry, update_roster_entry), and a competitor's registration lands in
-- event_registrations, not people. The only unmarked writes are owner SQL and the service role, which the end-to-end tests use to
-- stand in for "an email nobody typed". Do not make registration or import trusted: a Seduh ID is linked to a person by PHONE
-- NUMBER and no phone is verified, so someone could register with another person's phone and their own email, be added to the
-- roster, and then claim that person's Seduh ID with a "trusted" email. Every claim without a trusted email waits for the operator,
-- and that is the intended steady state.
--
-- THE RULE. A claim completes at once only when the claimant's confirmed login email matches an email the organiser's roster
-- held for that person AND that email has never been edited (it came in with the person: registration or import).
-- Everything else waits for the platform operator:
--   no_roster_email   no person linked to the identity has an email on file
--   email_edited      the matching roster email was added or changed after the person was created
-- A claim that waits makes a row in app.seduh_claim_requests (status pending) and answers {status: 'pending'}. The operator
-- approves (the account is made exactly as an ordinary claim makes it) or rejects (the link is revoked) in the admin console.
-- (Read the DO NOT note above before changing what counts as trusted.)
-- A claim whose login email differs from an email the roster HAS is still refused outright (email_mismatch, PR 733).
--
-- WHAT THIS ADDS
--   public.people.email_edited_at        trigger-only: set when a SIGNED-IN person writes an email (insert or update); existing emails backfilled as edited.
--   app.seduh_claim_settings             one row, review_mode on (default) | off. OFF is for the legacy tests only; owner SQL.
--   app.seduh_claim_requests             the waiting claims. No API privilege, RLS on, no policy.
--   app.seduh_claim_review_reason(user, identity) -> text|null
--   app.seduh_claim_make_account(...)    the account-making half of claim_seduh_id, now shared with the approval.
--   public.claim_seduh_id                same signature; answers 'pending' when review is needed.
--   public.admin_claim_requests()        the waiting claims: the person's name, the organisation, the handle, the reason, the date.
--   public.admin_claim_decide(id, outcome, note)   approve | reject, audited (claim.approve / claim.reject).
--   app.seduh_open_identities            a waiting claim is an open item (D-A4: names on open items only, owner 2026-12-21).
--   seduh_claim_audit vocabulary         + claim.request, claim.reject.
-- New hints: claim_pending (another login already waits for this identity), request_not_found, request_closed, outcome_invalid.
--
-- rollback: restore claim_seduh_id (20270101100000_seduh_claim_claimant_binding.sql) and app.seduh_open_identities
-- (20261225100000_admin_seduh_id_operator.sql), restore the audit vocabulary (20261126120000), then
--   drop function if exists public.admin_claim_decide(bigint, text, text);
--   drop function if exists public.admin_claim_requests();
--   drop function if exists app.seduh_claim_make_account(uuid, uuid, text, uuid, uuid, bigint);
--   drop function if exists app.seduh_claim_review_reason(uuid, uuid);
--   drop table if exists app.seduh_claim_requests;
--   drop table if exists app.seduh_claim_settings;
--   drop trigger if exists trg_people_email_edited on public.people;
--   drop function if exists app.people_email_edited();
--   alter table public.people drop column if exists email_edited_at;

-- ============ people.email_edited_at ============

alter table public.people add column email_edited_at timestamptz;
-- emails already on file have an unknown origin (an organiser could have typed any of them): they count as edited
update public.people set email_edited_at = now() where nullif(btrim(email), '') is not null;

-- The column is the trigger's alone. An email written by a signed-in person (an organiser, through the API or an organiser-run
-- function) is marked edited on INSERT and on UPDATE; only a write with no signed-in caller (the service role: registration
-- intake, an import) leaves it unmarked. The column itself can never be written by a client (security review: edit, then reset).
create function app.people_email_edited()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_person boolean := auth.uid() is not null or coalesce(auth.role(), '') in ('authenticated', 'anon');
begin
  if tg_op = 'INSERT' then
    new.email_edited_at := case when nullif(btrim(new.email), '') is not null and v_person then now() end;
  else
    new.email_edited_at := old.email_edited_at;
    if new.email is distinct from old.email and nullif(btrim(new.email), '') is not null and v_person then
      new.email_edited_at := now();
    end if;
  end if;
  return new;
end;
$$;
revoke all on function app.people_email_edited() from public, anon, authenticated, service_role;
create trigger trg_people_email_edited
  before insert or update on public.people
  for each row execute function app.people_email_edited();

-- ============ the switch ============

create table app.seduh_claim_settings (
  singleton    boolean primary key default true,
  review_mode  text not null default 'on',
  constraint seduh_claim_settings_one_row check (singleton),
  constraint seduh_claim_settings_vocab check (review_mode in ('on', 'off'))
);
insert into app.seduh_claim_settings (singleton) values (true);
alter table app.seduh_claim_settings enable row level security;
revoke all on app.seduh_claim_settings from public, anon, authenticated, service_role;

-- ============ the waiting claims ============

alter table app.seduh_claim_audit drop constraint seduh_claim_audit_action_vocab;
alter table app.seduh_claim_audit add constraint seduh_claim_audit_action_vocab
  check (action in ('claim_link.issue', 'claim_link.revoke', 'claim.complete', 'claim.undo',
                    'membership.confirm', 'membership.unconfirm', 'membership.remove', 'photo.remove',
                    'result_dispute.open', 'result_dispute.withdraw', 'result_dispute.resolve',
                    'claim.request', 'claim.reject'));

create table app.seduh_claim_requests (
  id            bigint generated always as identity primary key,
  link_id       uuid not null references app.seduh_claim_links (id) on delete restrict,
  identity_id   uuid not null references app.seduh_identities (id) on delete restrict,
  org_id        uuid not null references public.orgs (id) on delete cascade,
  user_id       uuid not null references auth.users (id) on delete cascade,
  handle        text not null,
  reason        text not null,
  status        text not null default 'pending',
  requested_at  timestamptz not null default now(),
  decided_at    timestamptz,
  decided_by    uuid,
  note          text,
  account_id    uuid,
  constraint seduh_claim_requests_reason check (reason in ('no_roster_email', 'email_edited')),
  constraint seduh_claim_requests_status check (status in ('pending', 'approved', 'rejected')),
  constraint seduh_claim_requests_note_len check (note is null or char_length(note) <= 200),
  constraint seduh_claim_requests_decided_both check ((status = 'pending') = (decided_at is null))
);
create unique index seduh_claim_requests_one_pending_identity on app.seduh_claim_requests (identity_id) where status = 'pending';
create unique index seduh_claim_requests_one_pending_user on app.seduh_claim_requests (user_id) where status = 'pending';
create unique index seduh_claim_requests_one_pending_handle on app.seduh_claim_requests (handle) where status = 'pending';
alter table app.seduh_claim_requests enable row level security;
revoke all on app.seduh_claim_requests from public, anon, authenticated, service_role;
revoke all on sequence app.seduh_claim_requests_id_seq from public, anon, authenticated, service_role;

-- ============ does this claim need the operator? ============

create function app.seduh_claim_review_reason(p_uid uuid, p_identity uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_email text;
begin
  if coalesce((select s.review_mode from app.seduh_claim_settings s where s.singleton), 'on') = 'off' then
    return null;
  end if;
  select lower(btrim(u.email)) into v_email from auth.users u where u.id = p_uid and u.email_confirmed_at is not null;
  if v_email is null or not exists (select 1 from public.people p
                                     where p.global_person_id = p_identity and nullif(btrim(p.email), '') is not null) then
    return 'no_roster_email';
  end if;
  -- the email the claimant proved must be one the roster held from the start
  if exists (select 1 from public.people p
              where p.global_person_id = p_identity and lower(btrim(p.email)) = v_email and p.email_edited_at is null) then
    return null;
  end if;
  return 'email_edited';
end;
$$;
revoke all on function app.seduh_claim_review_reason(uuid, uuid) from public, anon, authenticated, service_role;

-- ============ making the account (shared by an ordinary claim and an approval) ============
-- The caller has locked the identity and the link and has checked everything but the handle and the unique indexes.
create function app.seduh_claim_make_account(
  p_identity uuid, p_user uuid, p_handle text, p_link uuid, p_org uuid, p_request bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_acct       uuid;
  v_number     integer;
  v_reserved   boolean := false;
  v_constraint text;
  v_expires    timestamptz;
begin
  -- the owner's #0001: a reservation for THIS identity, and nothing else, may pass the number explicitly
  select r.founding_number into v_number
    from app.seduh_reserved_numbers r
   where r.identity_id = p_identity and r.consumed_at is null
   for update;
  v_reserved := found;

  begin
    if v_reserved then
      perform set_config('app.seduh_owner_assignment', 'on', true);
      insert into app.seduh_accounts (identity_id, user_id, handle, founding_number, claim_method, adult_attested_at)
      values (p_identity, p_user, p_handle, v_number, 'organiser_link', now())
      returning id, founding_number into v_acct, v_number;
      perform set_config('app.seduh_owner_assignment', '', true);
    else
      insert into app.seduh_accounts (identity_id, user_id, handle, claim_method, adult_attested_at)
      values (p_identity, p_user, p_handle, 'organiser_link', now())
      returning id, founding_number into v_acct, v_number;
    end if;
  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    perform set_config('app.seduh_owner_assignment', '', true);
    if v_constraint = 'seduh_accounts_user_id_key' then
      raise exception 'This login already has a Seduh ID.' using errcode = 'P0001', hint = 'account_exists';
    elsif v_constraint = 'seduh_accounts_handle_key' then
      raise exception 'That handle is taken.' using errcode = 'P0001', hint = 'handle_taken';
    elsif v_constraint = 'seduh_accounts_identity_open_key' then
      raise exception 'This Seduh ID has already been claimed.' using errcode = 'P0001', hint = 'identity_claimed';
    end if;
    raise;
  end;

  if v_reserved then
    update app.seduh_reserved_numbers set account_id = v_acct, consumed_at = now()
     where identity_id = p_identity and consumed_at is null;
  end if;
  -- a link used after its window (an approval that came late) is revoked instead: the table forbids a late used_at
  select l.expires_at into v_expires from app.seduh_claim_links l where l.id = p_link;
  if now() <= v_expires then
    update app.seduh_claim_links set used_at = now(), account_id = v_acct where id = p_link;
  else
    update app.seduh_claim_links set revoked_at = now() where id = p_link and used_at is null and revoked_at is null;
  end if;

  perform app.seduh_claim_audit_write('claim.complete', p_org, p_identity, p_link, v_acct,
    jsonb_build_object('claim_method', 'organiser_link', 'founding_number', v_number, 'reserved_number', v_reserved,
                       'approved_request', p_request is not null));
  return jsonb_build_object('account_id', v_acct, 'founding_number', v_number);
end;
$$;
revoke all on function app.seduh_claim_make_account(uuid, uuid, text, uuid, uuid, bigint) from public, anon, authenticated, service_role;

-- ============ claim ============
-- The body of 20261119100000 + the claimant check (20270101100000), with the account-making step moved into the helper above
-- and the operator's review step before it.

create or replace function public.claim_seduh_id(p_token text, p_handle text, p_adult boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid       uuid := auth.uid();
  v_handle    text := lower(btrim(coalesce(p_handle, '')));
  l           app.seduh_claim_links%rowtype;
  v_identity  uuid;
  v_status    text;
  v_hash      text;
  v_made      jsonb;
  v_reason    text;
  rq          app.seduh_claim_requests;
begin
  if v_uid is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  -- an admin login never becomes a competitor account (the owner uses a separate competitor email)
  if exists (select 1 from app.platform_admins pa where pa.user_id = v_uid) then
    raise exception 'This login is an administrator login and cannot claim a Seduh ID.'
      using errcode = 'P0001', hint = 'admin_cannot_claim';
  end if;
  if p_adult is distinct from true then
    raise exception 'You must confirm you are 18 or over.' using errcode = 'P0001', hint = 'adult_required';
  end if;

  -- handle: shape, reserved, taken (a closed account keeps its handle, so that is taken too: a re-claim after an undo needs a NEW handle)
  if not (v_handle ~ '^[a-z0-9](-?[a-z0-9])*$' and char_length(v_handle) between 3 and 30) then
    raise exception 'That handle is not allowed.' using errcode = 'P0001', hint = 'handle_invalid';
  end if;
  if app.seduh_handle_reserved(v_handle) then
    raise exception 'That handle is reserved.' using errcode = 'P0001', hint = 'handle_reserved';
  end if;

  -- the link: found by hash, without a lock first, so the identity can be locked BEFORE the link (issue and revoke lock the
  -- identity first too: one lock order, no deadlock)
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    raise exception 'This claim link is not valid.' using errcode = 'P0001', hint = 'link_invalid';
  end if;
  v_hash := app.seduh_claim_token_hash(p_token);
  select l0.identity_id into v_identity from app.seduh_claim_links l0 where l0.token_hash = v_hash;
  if v_identity is null then
    raise exception 'This claim link is not valid.' using errcode = 'P0001', hint = 'link_invalid';
  end if;
  select i.status into v_status from app.seduh_identities i where i.id = v_identity for update;
  select * into l from app.seduh_claim_links where token_hash = v_hash for update;

  if l.used_at is not null then
    raise exception 'This claim link has already been used.' using errcode = 'P0001', hint = 'link_used';
  elsif l.revoked_at is not null then
    raise exception 'This claim link was cancelled.' using errcode = 'P0001', hint = 'link_revoked';
  elsif l.expires_at <= now() then
    raise exception 'This claim link has expired.' using errcode = 'P0001', hint = 'link_expired';
  end if;
  if v_status is distinct from 'active' then
    raise exception 'This Seduh ID cannot be claimed.' using errcode = 'P0001', hint = 'identity_unavailable';
  end if;
  if exists (select 1 from app.seduh_accounts a where a.identity_id = v_identity and a.closed_at is null) then
    raise exception 'This Seduh ID has already been claimed.' using errcode = 'P0001', hint = 'identity_claimed';
  end if;
  -- F-01 (security review 2026-12-20): the claimant must be the PERSON, not the organisation that holds the link
  perform app.seduh_claim_check_claimant(v_uid, v_identity, l.issued_by, l.org_id);
  if exists (select 1 from app.seduh_accounts a where a.user_id = v_uid) then
    raise exception 'This login already has a Seduh ID.' using errcode = 'P0001', hint = 'account_exists';
  end if;
  if exists (select 1 from app.seduh_accounts a where a.handle = v_handle) then
    raise exception 'That handle is taken.' using errcode = 'P0001', hint = 'handle_taken';
  end if;

  -- F-01 follow-up: a claim nothing independent backs waits for the operator
  v_reason := app.seduh_claim_review_reason(v_uid, v_identity);
  if v_reason is not null then
    select * into rq from app.seduh_claim_requests r where r.identity_id = v_identity and r.status = 'pending';
    if found then
      if rq.user_id = v_uid then
        return jsonb_build_object('status', 'pending', 'handle', rq.handle);
      end if;
      raise exception 'Another claim for this Seduh ID is waiting for approval.' using errcode = 'P0001', hint = 'claim_pending';
    end if;
    begin
      insert into app.seduh_claim_requests (link_id, identity_id, org_id, user_id, handle, reason)
      values (l.id, v_identity, l.org_id, v_uid, v_handle, v_reason);
    exception when unique_violation then
      -- a waiting claim by this login for another identity, or for this handle
      if exists (select 1 from app.seduh_claim_requests r where r.status = 'pending' and r.user_id = v_uid) then
        raise exception 'This login already has a claim waiting.' using errcode = 'P0001', hint = 'account_exists';
      end if;
      raise exception 'That handle is taken.' using errcode = 'P0001', hint = 'handle_taken';
    end;
    perform app.seduh_claim_audit_write('claim.request', l.org_id, v_identity, l.id, null,
      jsonb_build_object('reason', v_reason));
    return jsonb_build_object('status', 'pending', 'handle', v_handle);
  end if;

  v_made := app.seduh_claim_make_account(v_identity, v_uid, v_handle, l.id, l.org_id, null);
  return jsonb_build_object('status', 'claimed', 'handle', v_handle, 'founding_number', v_made -> 'founding_number',
                            'profile_path', '/id/' || v_handle || '/');
end;
$$;
revoke all on function public.claim_seduh_id(text, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.claim_seduh_id(text, text, boolean) to authenticated;

-- ============ a waiting claim is an open item ============

create or replace function app.seduh_open_identities()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  with pairs as materialized (select kept_id, merged_id from app.seduh_candidate_pairs())
  select kept_id from pairs
  union
  select merged_id from pairs
  union
  select r.identity_id from app.seduh_privacy_requests r where r.completed_at is null and r.closed_at is null
  union
  select a.identity_id from app.seduh_result_disputes d join app.seduh_accounts a on a.id = d.account_id
   where d.status = 'pending' and a.closed_at is null
  union
  select q.identity_id from app.seduh_claim_requests q where q.status = 'pending'
$$;

-- ============ the admin doors ============

create function public.admin_claim_requests()
returns table (id bigint, display_name text, org_name text, handle text, reason text, requested_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_platform_admin();
  return query
  select q.id, i.display_name, o.name, q.handle, q.reason, q.requested_at
    from app.seduh_claim_requests q
    join app.seduh_identities i on i.id = q.identity_id
    join public.orgs o on o.id = q.org_id
   where q.status = 'pending'
   order by q.requested_at, q.id
   limit 100;
end;
$$;

create function public.admin_claim_decide(p_id bigint, p_outcome text, p_note text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  q          app.seduh_claim_requests;
  v_note     text;
  v_status   text;
  v_made     jsonb;
  v_link     app.seduh_claim_links;
begin
  perform app.require_platform_admin();
  if p_outcome is null or p_outcome not in ('approve', 'reject') then
    raise exception 'admin_claim_decide: unknown outcome' using errcode = '22023', hint = 'outcome_invalid';
  end if;
  v_note := app.seduh_clean_text(p_note, 200, true, 'reason_required');
  select * into q from app.seduh_claim_requests r where r.id = p_id for update;
  if not found then
    raise exception 'admin_claim_decide: no such claim' using errcode = '22023', hint = 'request_not_found';
  end if;
  if q.status <> 'pending' then
    raise exception 'admin_claim_decide: already decided' using errcode = 'P0001', hint = 'request_closed';
  end if;
  -- the same lock order as a claim: the identity first, then the link
  select i.status into v_status from app.seduh_identities i where i.id = q.identity_id for update;
  select * into v_link from app.seduh_claim_links l where l.id = q.link_id for update;

  if p_outcome = 'approve' then
    -- the organiser cancelled or replaced the link while the claim waited: the person must be sent a new one
    if v_link.revoked_at is not null or v_link.used_at is not null then
      raise exception 'This claim link was cancelled.' using errcode = 'P0001', hint = 'link_revoked';
    end if;
    if v_status is distinct from 'active' then
      raise exception 'This Seduh ID cannot be claimed.' using errcode = 'P0001', hint = 'identity_unavailable';
    end if;
    if exists (select 1 from app.seduh_accounts a where a.identity_id = q.identity_id and a.closed_at is null) then
      raise exception 'This Seduh ID has already been claimed.' using errcode = 'P0001', hint = 'identity_claimed';
    end if;
    v_made := app.seduh_claim_make_account(q.identity_id, q.user_id, q.handle, q.link_id, q.org_id, q.id);
    update app.seduh_claim_requests
       set status = 'approved', decided_at = now(), decided_by = auth.uid(), note = v_note,
           account_id = (v_made ->> 'account_id')::uuid
     where id = q.id;
    perform app.admin_audit('claim.approve', q.org_id, null, jsonb_build_object('request', q.id, 'reason', q.reason));
  else
    update app.seduh_claim_requests
       set status = 'rejected', decided_at = now(), decided_by = auth.uid(), note = v_note
     where id = q.id;
    update app.seduh_claim_links set revoked_at = now() where id = q.link_id and used_at is null and revoked_at is null;
    perform app.seduh_claim_audit_write('claim.reject', q.org_id, q.identity_id, q.link_id, null,
      jsonb_build_object('request', q.id, 'reason', q.reason));
    perform app.admin_audit('claim.reject', q.org_id, null, jsonb_build_object('request', q.id, 'reason', q.reason));
  end if;
end;
$$;

revoke all on function public.admin_claim_requests() from public, anon, authenticated, service_role;
revoke all on function public.admin_claim_decide(bigint, text, text) from public, anon, authenticated, service_role;
grant execute on function public.admin_claim_requests() to authenticated;
grant execute on function public.admin_claim_decide(bigint, text, text) to authenticated;
