-- Seduh Score Next · Show refused Seduh ID claims in the World Console.
-- Why: a claim refused at the last step (the login's email is not the one the organiser has, or the claimant belongs to the
-- organisation that holds the person) raised, so the whole transaction rolled back and NOTHING was saved: the refusal showed only
-- in server logs, and neither the claimant nor an admin could tell it had happened.
--
-- WHAT THIS ADDS
--   app.seduh_claim_refusals            one row per (link, login, reason): attempts, first_at, last_at, and the attempted email MASKED
--                                       (first two letters and the domain; never the full address, never the roster's email, never a token).
--                                       No API privilege, RLS on, no policy, no foreign keys. At most 20 rows per link; rows older than 30
--                                       days are deleted by the next write and never read.
--   app.seduh_mask_email(text)          the masking rule.
--   app.seduh_claim_refusal_write(...)  the one writer (called only by claim_seduh_id).
--   public.claim_seduh_id               same signature. For the two refusals an admin can act on (email_mismatch, organiser_cannot_claim)
--                                       it writes the row and ANSWERS {status: 'refused', hint} instead of raising; every other refusal
--                                       raises exactly as before. A claim page opened before this release shows its generic error once.
--   public.admin_claim_stuck()          admin only: refused claims, and links with two or more codes sent and no claim, whose link is
--                                       still live and whose Seduh ID is still unclaimed (an open item, D-A4).
--   public.admin_claim_fix_email(refusal, expected_email, note)  admin only, audited (claim.email_fix): for an email_mismatch refusal, sets the email on the
--                                       roster person(s) of the link's organisation to the claimant's confirmed login email. The people trigger
--                                       marks it edited, so the claim still WAITS for the operator's approval (nothing here approves it).
--   public.admin_claim_reveal_email(refusal)  admin only, audited (claim.email_view): the claimant's FULL login email, read live from the login
--                                       (never stored), shown only in the Accept confirm step so the admin can check it with the person.
--   public.admin_claim_requests         email_hint gains 'admin_fixed': the roster email was set by an operator fix, so it is no evidence.
--   public.seduh_claim_statuses         + email_updated_at: when an admin fix last changed that person's roster email (the People screen
--                                       says "Email updated by Seduh on <date>"; nothing else: no admin, note or old address).
--   app.seduh_open_identities           + those people (names on open items only).
-- A hostile caller can fill at most 20 rows per link, and only with a link they hold and a login that passed the email code.
--
-- rollback: restore claim_seduh_id (20270103100000_seduh_claim_operator_approval.sql: re-run its create or replace function
-- public.claim_seduh_id statement) and app.seduh_open_identities (the same file), then
--   drop function if exists public.admin_claim_reveal_email(bigint);
--   (restore public.seduh_claim_statuses as in 20261119100000_seduh_reclaim_after_close.sql: drop it, then re-run its create statement and grants)
--   (restore public.admin_claim_requests() as in 20270107100000_admin_claim_email_hint.sql)
--   drop function if exists public.admin_claim_fix_email(bigint, text, text);
--   drop function if exists public.admin_claim_stuck();
--   drop function if exists app.seduh_claim_refusal_write(uuid, uuid, uuid, uuid, text);
--   drop function if exists app.seduh_mask_email(text);
--   drop function if exists app.seduh_claim_stuck_rows();
--   drop table if exists app.seduh_claim_email_fixes;
--   drop table if exists app.seduh_claim_refusals;

create table app.seduh_claim_refusals (
  id           bigint generated always as identity primary key,
  link_id      uuid not null,
  identity_id  uuid not null,
  org_id       uuid not null,
  user_id      uuid not null,
  reason       text not null,
  email_masked text,
  attempts     integer not null default 1,
  first_at     timestamptz not null default now(),
  last_at      timestamptz not null default now(),
  constraint seduh_claim_refusals_reason check (reason in ('email_mismatch', 'organiser_cannot_claim')),
  constraint seduh_claim_refusals_attempts check (attempts between 1 and 999),
  constraint seduh_claim_refusals_once unique (link_id, user_id, reason)
);
create index seduh_claim_refusals_link_idx on app.seduh_claim_refusals (link_id);
create index seduh_claim_refusals_last_idx on app.seduh_claim_refusals (last_at);
alter table app.seduh_claim_refusals enable row level security;
revoke all on app.seduh_claim_refusals from public, anon, authenticated, service_role;
revoke all on sequence app.seduh_claim_refusals_id_seq from public, anon, authenticated, service_role;

-- Which roster people an admin fix changed, and when: the organiser's People screen says so (date only), and the claim
-- approval hint reads it. One row per person. No API privilege, RLS on, no policy.
create table app.seduh_claim_email_fixes (
  person_id uuid primary key,
  org_id    uuid not null,
  at        timestamptz not null default now()
);
alter table app.seduh_claim_email_fixes enable row level security;
revoke all on app.seduh_claim_email_fixes from public, anon, authenticated, service_role;

create function app.seduh_mask_email(p_email text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
           when p_email is null or position('@' in p_email) < 2 then null
           else left(split_part(lower(btrim(p_email)), '@', 1), case when char_length(split_part(p_email, '@', 1)) <= 2 then 1 else 2 end)
                || '***@' || split_part(lower(btrim(p_email)), '@', 2)
         end
$$;
revoke all on function app.seduh_mask_email(text) from public, anon, authenticated, service_role;

create function app.seduh_claim_refusal_write(p_link uuid, p_identity uuid, p_org uuid, p_user uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mask text;
  v_n    integer;
begin
  delete from app.seduh_claim_refusals where last_at < now() - interval '30 days';
  select app.seduh_mask_email(u.email) into v_mask from auth.users u where u.id = p_user and u.email_confirmed_at is not null;
  update app.seduh_claim_refusals r
     set attempts = least(r.attempts + 1, 999), last_at = now(), email_masked = v_mask
   where r.link_id = p_link and r.user_id = p_user and r.reason = p_reason;
  if found then return; end if;
  select count(*) into v_n from app.seduh_claim_refusals r where r.link_id = p_link;
  if v_n < 20 then
    insert into app.seduh_claim_refusals (link_id, identity_id, org_id, user_id, reason, email_masked)
    values (p_link, p_identity, p_org, p_user, p_reason, v_mask);
  end if;
end;
$$;
revoke all on function app.seduh_claim_refusal_write(uuid, uuid, uuid, uuid, text) from public, anon, authenticated, service_role;

-- ============ claim ============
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
revoke all on function public.claim_seduh_id(text, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.claim_seduh_id(text, text, boolean) to authenticated;

-- ============ an open item ============

-- The stuck rows: a refused claim in the last 30 days, or two or more codes sent and no claim, on a link that is still live for
-- an identity that is still unclaimed and has no claim waiting.
create function app.seduh_claim_stuck_rows()
returns table (kind text, refusal_id bigint, link_id uuid, identity_id uuid, org_id uuid, reason text, attempts integer,
               last_at timestamptz, email_masked text, code_sends integer, expires_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  with live as (
    select l.id, l.identity_id, l.org_id, l.code_sends, l.last_code_sent_at, l.expires_at
      from app.seduh_claim_links l
      join app.seduh_identities i on i.id = l.identity_id and i.status = 'active'
     where l.used_at is null and l.revoked_at is null and l.expires_at > now()
       and not exists (select 1 from app.seduh_accounts a where a.identity_id = l.identity_id and a.closed_at is null)
       and not exists (select 1 from app.seduh_claim_requests q where q.identity_id = l.identity_id and q.status = 'pending')
  )
  select 'refused'::text, r.id, v.id, v.identity_id, v.org_id, r.reason, r.attempts, r.last_at, r.email_masked,
         v.code_sends::integer, v.expires_at
    from app.seduh_claim_refusals r
    join live v on v.id = r.link_id
   where r.last_at > now() - interval '30 days'
  union all
  select 'no_claim'::text, null::bigint, v.id, v.identity_id, v.org_id, null::text, 0, v.last_code_sent_at, null::text,
         v.code_sends::integer, v.expires_at
    from live v
   where v.code_sends >= 2
     and not exists (select 1 from app.seduh_claim_refusals r where r.link_id = v.id and r.last_at > now() - interval '30 days')
$$;
revoke all on function app.seduh_claim_stuck_rows() from public, anon, authenticated, service_role;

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
  union
  select s.identity_id from app.seduh_claim_stuck_rows() s where s.kind = 'refused'
$$;

create function public.admin_claim_stuck()
returns table (kind text, refusal_id bigint, link_id uuid, identity_id uuid, display_name text, org_name text, reason text, attempts integer,
               last_at timestamptz, email_masked text, code_sends integer, expires_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_platform_admin();
  return query
  select s.kind, s.refusal_id, s.link_id, s.identity_id, i.display_name, o.name, s.reason, s.attempts, s.last_at, s.email_masked,
         s.code_sends, s.expires_at
    from app.seduh_claim_stuck_rows() s
    join app.seduh_identities i on i.id = s.identity_id
    join public.orgs o on o.id = s.org_id
   order by s.last_at desc nulls last, s.link_id
   limit 100;
end;
$$;
revoke all on function public.admin_claim_stuck() from public, anon, authenticated, service_role;
grant execute on function public.admin_claim_stuck() to authenticated;

-- ============ the fix: accept the claimant's email (owner decision 2026-12-23: "allow the admin to fix it, audited") ============
-- Writes the organiser's roster email, which is participant data: the one owner-approved exception for THIS action only.
-- It does not approve anything. The trigger marks the email edited, so the claim then waits for admin_claim_decide, where the
-- operator confirms with the person (the phone number on file). The note says how the admin checked and is required.
create function public.admin_claim_fix_email(p_refusal bigint, p_expected text, p_note text)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r        app.seduh_claim_refusals;
  v_note   text;
  v_email  text;
  v_n      integer;
  v_from   text;
begin
  perform app.require_platform_admin();
  v_note := app.seduh_clean_text(p_note, 200, true, 'reason_required');
  select * into r from app.seduh_claim_refusals x where x.id = p_refusal;
  if not found or r.reason <> 'email_mismatch' or r.last_at <= now() - interval '30 days' then
    raise exception 'admin_claim_fix_email: nothing to fix' using errcode = '22023', hint = 'refusal_not_found';
  end if;
  -- the same lock order as a claim (identity, then link, then the refusal row): a claim completing now cannot be
  -- overwritten under this fix, and the two cannot deadlock
  perform 1 from app.seduh_identities i where i.id = r.identity_id for update;
  perform 1 from app.seduh_claim_links l where l.id = r.link_id for update;
  select * into r from app.seduh_claim_refusals x where x.id = p_refusal for update;
  if not found then
    raise exception 'admin_claim_fix_email: nothing to fix' using errcode = '22023', hint = 'refusal_not_found';
  end if;
  -- the link must still be live and the person unclaimed with no claim waiting: exactly the rows the screen lists
  if not exists (select 1 from app.seduh_claim_stuck_rows() s where s.refusal_id = r.id) then
    raise exception 'admin_claim_fix_email: no longer stuck' using errcode = 'P0001', hint = 'refusal_closed';
  end if;
  select lower(btrim(u.email)) into v_email from auth.users u where u.id = r.user_id and u.email_confirmed_at is not null;
  if v_email is null then
    raise exception 'admin_claim_fix_email: login email not confirmed' using errcode = 'P0001', hint = 'login_unconfirmed';
  end if;
  -- the admin saw a mask of the last attempt: if the login's email has changed since, they have not seen what they accept
  -- the admin accepts exactly the address they were shown and phoned about: the full value, not a mask
  if v_email is distinct from lower(btrim(coalesce(p_expected, ''))) then
    raise exception 'admin_claim_fix_email: the login email changed' using errcode = 'P0001', hint = 'refusal_closed';
  end if;
  select string_agg(app.seduh_mask_email(p.email), ', ') into v_from
    from public.people p
   where p.global_person_id = r.identity_id and p.org_id = r.org_id and nullif(btrim(p.email), '') is not null
     and lower(btrim(p.email)) <> v_email;
  begin
    with u as (
      update public.people p set email = v_email
       where p.global_person_id = r.identity_id and p.org_id = r.org_id and nullif(btrim(p.email), '') is not null
         and lower(btrim(p.email)) <> v_email
      returning p.id),
    ins as (
      insert into app.seduh_claim_email_fixes (person_id, org_id)
      select u.id, r.org_id from u
      on conflict (person_id) do update set at = now()
      returning 1)
    select count(*)::integer into v_n from u;
  exception when unique_violation then
    raise exception 'admin_claim_fix_email: that email is on another person' using errcode = 'P0001', hint = 'email_in_use';
  end;
  if v_n = 0 then
    raise exception 'admin_claim_fix_email: nothing to change' using errcode = 'P0001', hint = 'nothing_to_change';
  end if;
  delete from app.seduh_claim_refusals x where x.link_id = r.link_id and x.user_id = r.user_id;
  perform app.admin_audit('claim.email_fix', r.org_id, r.user_id,
    jsonb_build_object('refusal', r.id, 'people', v_n, 'from_masked', v_from, 'to_masked', r.email_masked, 'why', v_note));
  return v_n;
end;
$$;
revoke all on function public.admin_claim_fix_email(bigint, text, text) from public, anon, authenticated, service_role;
grant execute on function public.admin_claim_fix_email(bigint, text, text) to authenticated;

create function public.admin_claim_reveal_email(p_refusal bigint)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r        app.seduh_claim_refusals;
  v_email  text;
begin
  perform app.require_platform_admin();
  select * into r from app.seduh_claim_refusals x where x.id = p_refusal;
  if not found or r.reason <> 'email_mismatch' or r.last_at <= now() - interval '30 days'
     or not exists (select 1 from app.seduh_claim_stuck_rows() s where s.refusal_id = r.id) then
    raise exception 'admin_claim_reveal_email: nothing to show' using errcode = '22023', hint = 'refusal_not_found';
  end if;
  select lower(btrim(u.email)) into v_email from auth.users u where u.id = r.user_id and u.email_confirmed_at is not null;
  if v_email is null then
    raise exception 'admin_claim_reveal_email: login email not confirmed' using errcode = 'P0001', hint = 'login_unconfirmed';
  end if;
  perform app.admin_audit('claim.email_view', r.org_id, r.user_id, jsonb_build_object('refusal', r.id));
  return v_email;
end;
$$;
revoke all on function public.admin_claim_reveal_email(bigint) from public, anon, authenticated, service_role;
grant execute on function public.admin_claim_reveal_email(bigint) to authenticated;

-- ============ the operator's hint is not evidence after an operator fix (security review) ============
drop function public.admin_claim_requests();
create function public.admin_claim_requests()
returns table (id bigint, display_name text, org_name text, handle text, reason text, requested_at timestamptz, email_hint text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_platform_admin();
  return query
  select q.id, i.display_name, o.name, q.handle, q.reason, q.requested_at,
         case
           when u.email is null then 'none'
           -- an operator set the roster email from this login's own attempt: it proves nothing
           when exists (select 1 from app.seduh_claim_email_fixes f join public.people fp on fp.id = f.person_id
                         where fp.global_person_id = q.identity_id and f.org_id = q.org_id) then 'admin_fixed'
           when exists (select 1 from public.event_registrations er join public.events e on e.id = er.event_id
                         where e.org_id = q.org_id and er.withdrawn_at is null and er.email = lower(btrim(u.email))) then 'registration'
           when exists (select 1 from public.people p
                         where p.global_person_id = q.identity_id and lower(btrim(p.email)) = lower(btrim(u.email))) then 'roster'
           else 'none'
         end
    from app.seduh_claim_requests q
    join app.seduh_identities i on i.id = q.identity_id
    join public.orgs o on o.id = q.org_id
    left join auth.users u on u.id = q.user_id and u.email_confirmed_at is not null
   where q.status = 'pending'
   order by q.requested_at, q.id
   limit 100;
end;
$$;
revoke all on function public.admin_claim_requests() from public, anon, authenticated, service_role;
grant execute on function public.admin_claim_requests() to authenticated;

-- ============ the organiser can see that Seduh changed a roster email (owner, 2026-12-23: transparency) ============
-- Only the date, read from app.seduh_claim_email_fixes for the caller's own organisation's people. The audit log stays admin-only.
drop function public.seduh_claim_statuses(uuid, uuid[]);
create function public.seduh_claim_statuses(p_org_id uuid, p_person_ids uuid[])
returns table (person_id uuid, state text, expires_at timestamptz, handle text, email_updated_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.refuse_non_member(p_org_id, 'people');
  if p_org_id is null then
    raise exception 'new row violates row-level security policy for table "people"' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_person_ids), 0) > 500 then
    raise exception 'Too many people at once.' using errcode = 'P0001', hint = 'bad_input';
  end if;

  -- every id must be a person of THIS organisation: a missing id and another organisation's person are the SAME refusal
  if (select count(*) from public.people p where p.org_id = p_org_id and p.id = any (coalesce(p_person_ids, '{}'::uuid[])))
     <> (select count(distinct x) from unnest(coalesce(p_person_ids, '{}'::uuid[])) x) then
    raise exception 'new row violates row-level security policy for table "people"' using errcode = '42501';
  end if;

  return query
  select p.id,
         case
           when p.global_person_id is null or i.id is null or i.status = 'opted_out' then 'no_identity'
           when i.status = 'merged' then 'unavailable'
           when a.id is not null then 'claimed'
           when l.id is not null then 'link_open'
           else 'can_issue'
         end,
         case when a.id is null and i.status = 'active' then l.expires_at end,
         case when i.status = 'active' then a.handle end,
         f.at
    from public.people p
    left join app.seduh_claim_email_fixes f on f.person_id = p.id and f.org_id = p_org_id
    left join app.seduh_identities i on i.id = p.global_person_id
    left join app.seduh_accounts a on a.identity_id = i.id and a.closed_at is null
    left join app.seduh_claim_links l
           on l.identity_id = i.id and l.used_at is null and l.revoked_at is null and l.expires_at > now()
   where p.org_id = p_org_id and p.id = any (coalesce(p_person_ids, '{}'::uuid[]));
end;
$$;
revoke all on function public.seduh_claim_statuses(uuid, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.seduh_claim_statuses(uuid, uuid[]) to authenticated;
