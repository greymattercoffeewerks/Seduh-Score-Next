-- Seduh Score Next · F-01 fix: a claim link can no longer be consumed by the organisation that issued it
-- (security review 2026-12-20, finding F-01). Before this, `issue_seduh_claim_link` handed the raw token to any owner/organiser and
-- `claim_seduh_id` accepted ANY signed-in login holding it, so an organiser could issue a link for a person on their own roster
-- and claim that person's Seduh ID themselves.
--
-- WHAT THIS ADDS
--   app.seduh_claim_check_claimant(user, identity, issued_by, link_org)   called by claim_seduh_id, refuses with P0001:
--     organiser_cannot_claim  the claimant issued the link, or is a member of the issuing organisation, or of ANY organisation
--                             that has a person linked to this identity.
--     email_mismatch          some roster person linked to the identity has an email on file, and the claimant's CONFIRMED
--                             login email is none of them (case-insensitive).
--   public.claim_seduh_id    same signature; the one added call.
--
-- WHAT THIS DOES NOT CLOSE (stated plainly): an organiser with a second login in a mailbox they control, for a person whose roster
-- row has NO email (or whose email the organiser edits to their own address), can still claim. Nothing in the database can tell a
-- person from an organiser holding a second mailbox without an independent party (operator approval, or a phone check). The claim is
-- audited (claim_link.issue, claim.complete) and reversible by the owner's undo runbook (CONVENTIONS.md). An organiser who is
-- genuinely the person claims through the owner (owner SQL), not through their own link.
--
-- Hints are new only in this migration: organiser_cannot_claim, email_mismatch.
-- rollback: restore the previous claim_seduh_id (20261119100000_seduh_reclaim_after_close.sql) and drop the helper:
--   (re-run that migration's `create or replace function public.claim_seduh_id` statement), then
--   drop function if exists app.seduh_claim_check_claimant(uuid, uuid, uuid, uuid);

create function app.seduh_claim_check_claimant(p_uid uuid, p_identity uuid, p_issued_by uuid, p_link_org uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_email  text;
begin
  if p_issued_by is not null and p_issued_by = p_uid then
    raise exception 'The organiser who made this link cannot claim it. The person must open it themselves.'
      using errcode = 'P0001', hint = 'organiser_cannot_claim';
  end if;

  if exists (
    select 1 from public.org_members m
     where m.user_id = p_uid
       and (m.org_id = p_link_org
            -- an affiliation row must be in the same organisation as its person (trigger), so people covers it too
            or m.org_id in (select p.org_id from public.people p where p.global_person_id = p_identity))
  ) then
    raise exception 'A member of an organisation that holds this person cannot claim their Seduh ID.'
      using errcode = 'P0001', hint = 'organiser_cannot_claim';
  end if;

  if exists (select 1 from public.people p
              where p.global_person_id = p_identity and nullif(btrim(p.email), '') is not null) then
    select lower(btrim(u.email)) into v_email
      from auth.users u where u.id = p_uid and u.email_confirmed_at is not null;
    if v_email is null or not exists (
         select 1 from public.people p
          where p.global_person_id = p_identity and lower(btrim(p.email)) = v_email) then
      raise exception 'Use the email address the organiser has for you.'
        using errcode = 'P0001', hint = 'email_mismatch';
    end if;
  end if;
end;
$$;
revoke all on function app.seduh_claim_check_claimant(uuid, uuid, uuid, uuid) from public, anon, authenticated, service_role;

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
  v_acct      uuid;
  v_number    integer;
  v_reserved  boolean := false;
  v_constraint text;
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

  -- the owner's #0001: a reservation for THIS identity, and nothing else, may pass the number explicitly
  select r.founding_number into v_number
    from app.seduh_reserved_numbers r
   where r.identity_id = v_identity and r.consumed_at is null
   for update;
  v_reserved := found;

  begin
    if v_reserved then
      perform set_config('app.seduh_owner_assignment', 'on', true);
      insert into app.seduh_accounts (identity_id, user_id, handle, founding_number, claim_method, adult_attested_at)
      values (v_identity, v_uid, v_handle, v_number, 'organiser_link', now())
      returning id, founding_number into v_acct, v_number;
      perform set_config('app.seduh_owner_assignment', '', true);
    else
      insert into app.seduh_accounts (identity_id, user_id, handle, claim_method, adult_attested_at)
      values (v_identity, v_uid, v_handle, 'organiser_link', now())
      returning id, founding_number into v_acct, v_number;
    end if;
  exception when unique_violation then
    -- a concurrent claim won the handle (or the login): say which, from the constraint. Anything else (the founding number,
    -- when the owner inserted number 1 by hand while a reservation was open) is NOT a handle problem: re-raise it unchanged.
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
     where identity_id = v_identity and consumed_at is null;
  end if;
  update app.seduh_claim_links set used_at = now(), account_id = v_acct where id = l.id;

  perform app.seduh_claim_audit_write('claim.complete', l.org_id, v_identity, l.id, v_acct,
    jsonb_build_object('claim_method', 'organiser_link', 'founding_number', v_number, 'reserved_number', v_reserved));

  return jsonb_build_object('handle', v_handle, 'founding_number', v_number, 'profile_path', '/id/' || v_handle || '/');
end;
$$;

revoke all on function public.claim_seduh_id(text, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.claim_seduh_id(text, text, boolean) to authenticated;
