-- Seduh Score Next · claiming a Seduh ID needs a sign-in by emailed code (January 2027)
-- claim_seduh_id is replaced unchanged but for one added check, the same one join_seduh_id has. Grants are kept by
-- create or replace.
--
-- rollback:
--   re-run the `create or replace function public.claim_seduh_id` statement of 20270122100000_seduh_claim_refusals.sql.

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
  v_hint      text;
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
  -- the login must have been opened with an emailed code or link, as join_seduh_id already requires: a password may have been
  -- set by someone who does not read this mailbox, while public sign-up was open
  if not exists (select 1 from jsonb_array_elements(coalesce(auth.jwt() -> 'amr', '[]'::jsonb)) a
                  where a ->> 'method' in ('otp', 'magiclink')) then
    raise exception 'Sign in with the emailed code.' using errcode = 'P0001', hint = 'signed_out';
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
  begin
    perform app.seduh_claim_check_claimant(v_uid, v_identity, l.issued_by, l.org_id);
  exception when sqlstate 'P0001' then
    get stacked diagnostics v_hint = pg_exception_hint;
    -- a refusal rolls its transaction back, so these two are ANSWERED (not raised) after being written; every other refusal
    -- raises exactly as before
    if v_hint in ('email_mismatch', 'organiser_cannot_claim') then
      perform app.seduh_claim_refusal_write(l.id, v_identity, l.org_id, v_uid, v_hint);
      return jsonb_build_object('status', 'refused', 'hint', v_hint);
    end if;
    raise;
  end;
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
