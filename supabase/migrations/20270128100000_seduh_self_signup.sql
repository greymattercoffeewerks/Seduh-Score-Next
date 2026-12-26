-- Seduh Score Next · open Seduh ID: a person who has never competed on Seduh makes their own Seduh ID (first slice, 26 Dec 2026)
--
-- Why: until now an ID could only come from an organiser's roster or a published result (keyed by PHONE). A past ABTC
-- competitor with no Seduh history could not start collecting their record. Plan and decisions:
-- /mnt/project-files/specs/open-seduh-id/OPEN-SEDUH-ID-PLAN.md (owner decision 26 Dec: open sign-ups are numbered from #0026, so
-- Pioneer #0002 to #0025 stay for invited people).
--
-- What this adds (sign-up ONLY; "Link my results" and merging two IDs are a later migration):
--   * app.seduh_identities.phone_e164 may be NULL, but only for source 'self_signup' (new source). Phones are still unique and
--     still the only key organisers' rosters match on; a self-signup identity matches NO roster person and receives no results
--     until a later, admin-reviewed link. Opt-out for such a person is closing the account (there is no phone to suppress).
--   * app.seduh_accounts.claim_method 'self_signup'; audit action 'join.create'.
--   * Numbers: a self-signup takes max(25, highest number so far) + 1, under an advisory lock, and the number is passed
--     EXPLICITLY (so the shared sequence is not advanced and no Pioneer number is wasted). The before-insert trigger now also
--     makes an invited claim SKIP any number already taken, so the sequence can walk past the self-signup range.
--   * app.seduh_join_config: ONE row, owner SQL only. enabled (DEFAULT FALSE: the door is shut until the owner opens it),
--     daily_cap (new self-signups per Brunei day), codes_per_10_min (emailed codes for the whole door; the project's email
--     limit is shared with claims).
--   * public.seduh_join_begin() (service role only; the Edge Function calls it before it creates a login or sends an email):
--     {status: ok | closed | full, codes_per_10_min}.
--   * public.join_seduh_id(handle, display_name, country_code, adult) (authenticated): the signed-in person with a CONFIRMED
--     email and no account makes their identity and account in one transaction, audited. Hints: join_closed, join_full,
--     adult_required, handle_invalid, handle_reserved, handle_taken, bad_name, bad_country, account_exists, signed_out,
--     admin_cannot_claim.
--   * the handle `join` is not reserved here: nothing routes to /id/join (the page lives at /id/claim/#join).
--
-- Not changed: claim_seduh_id, the public profile, badges (a self-signup earns no badge from results: none are recorded;
-- Class of 2026 is granted by claimed_at, so a sign-up before 2027-01-01 Brunei earns it, see the plan).
--
-- rollback (fails, on purpose, if a self_signup row exists: close those accounts and delete them as owner first):
--   drop function if exists public.join_seduh_id(text, text, text, boolean);
--   drop function if exists public.seduh_join_begin();
--   drop function if exists app.seduh_next_self_number();
--   drop table if exists app.seduh_join_config;
--   alter table app.seduh_claim_audit drop constraint seduh_claim_audit_action_vocab;
--   alter table app.seduh_claim_audit add constraint seduh_claim_audit_action_vocab
--     check (action in ('claim_link.issue', 'claim_link.revoke', 'claim.complete', 'claim.undo',
--                       'membership.confirm', 'membership.unconfirm', 'membership.remove', 'photo.remove',
--                       'result_dispute.open', 'result_dispute.withdraw', 'result_dispute.resolve',
--                       'claim.request', 'claim.reject'));
--   alter table app.seduh_accounts drop constraint seduh_accounts_claim_method_vocab;
--   alter table app.seduh_accounts add constraint seduh_accounts_claim_method_vocab check (claim_method in ('organiser_link', 'sms'));
--   alter table app.seduh_identities drop constraint seduh_identities_phone_unless_self_signup;
--   alter table app.seduh_identities drop constraint seduh_identities_source_vocab;
--   alter table app.seduh_identities add constraint seduh_identities_source_vocab check (source in ('organiser_roster', 'archive'));
--   alter table app.seduh_identities alter column phone_e164 set not null;
--   (and restore app.seduh_accounts_before_insert() from 20261115120000_seduh_accounts.sql)

-- ============ identities, accounts, audit ============

alter table app.seduh_identities alter column phone_e164 drop not null;
alter table app.seduh_identities drop constraint seduh_identities_source_vocab;
alter table app.seduh_identities add constraint seduh_identities_source_vocab
  check (source in ('organiser_roster', 'archive', 'self_signup'));
alter table app.seduh_identities add constraint seduh_identities_phone_unless_self_signup
  check (phone_e164 is not null or source = 'self_signup');

alter table app.seduh_accounts drop constraint seduh_accounts_claim_method_vocab;
alter table app.seduh_accounts add constraint seduh_accounts_claim_method_vocab
  check (claim_method in ('organiser_link', 'sms', 'self_signup'));

alter table app.seduh_claim_audit drop constraint seduh_claim_audit_action_vocab;
alter table app.seduh_claim_audit add constraint seduh_claim_audit_action_vocab
  check (action in ('claim_link.issue', 'claim_link.revoke', 'claim.complete', 'claim.undo',
                    'membership.confirm', 'membership.unconfirm', 'membership.remove', 'photo.remove',
                    'result_dispute.open', 'result_dispute.withdraw', 'result_dispute.resolve',
                    'claim.request', 'claim.reject', 'join.create'));

-- ============ numbers ============

-- The body of 20261115120000 plus: an invited claim never takes a number a self-signup already holds.
create or replace function app.seduh_accounts_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if app.seduh_handle_reserved(new.handle) then
    raise exception 'seduh_accounts: the handle % is reserved', new.handle using errcode = '23514';
  end if;
  -- #0001 is the owner's. The sequence starts at 2, so only an explicit value can be 1, and only on purpose.
  if new.founding_number = 1
     and coalesce(current_setting('app.seduh_owner_assignment', true), '') <> 'on' then
    raise exception 'seduh_accounts: founding number 1 is reserved for the owner (see CONVENTIONS.md, Seduh ID #0001)'
      using errcode = '42501';
  end if;
  -- open sign-ups are numbered from #0026 (app.seduh_next_self_number); the shared sequence walks past those numbers
  if new.claim_method <> 'self_signup' and new.founding_number <> 1 then
    while exists (select 1 from app.seduh_accounts a where a.founding_number = new.founding_number) loop
      new.founding_number := nextval('app.seduh_founding_number_seq');
    end loop;
  end if;
  return new;
end;
$$;

create function app.seduh_next_self_number()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('seduh_self_number', 0));
  select greatest(25, coalesce(max(a.founding_number), 0)) + 1 into v from app.seduh_accounts a;
  return v;
end;
$$;
revoke all on function app.seduh_next_self_number() from public, anon, authenticated, service_role;

-- ============ the switch ============

create table app.seduh_join_config (
  id               boolean primary key default true,
  enabled          boolean not null default false,
  daily_cap        integer not null default 40,
  codes_per_10_min integer not null default 5,
  updated_at       timestamptz not null default now(),
  constraint seduh_join_config_one_row check (id),
  constraint seduh_join_config_daily_cap check (daily_cap between 0 and 1000),
  constraint seduh_join_config_codes check (codes_per_10_min between 0 and 20)
);
insert into app.seduh_join_config default values;
alter table app.seduh_join_config enable row level security;
revoke all on app.seduh_join_config from public, anon, authenticated, service_role;

-- ============ the Edge Function's gate ============

create function public.seduh_join_begin()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c app.seduh_join_config%rowtype;
  v_today integer;
begin
  select * into c from app.seduh_join_config;
  if not c.enabled then
    return jsonb_build_object('status', 'closed');
  end if;
  select count(*) into v_today from app.seduh_accounts a
   where a.claim_method = 'self_signup' and a.claimed_at >= date_trunc('day', now() at time zone 'Asia/Brunei') at time zone 'Asia/Brunei';
  if v_today >= c.daily_cap then
    return jsonb_build_object('status', 'full');
  end if;
  return jsonb_build_object('status', 'ok', 'codes_per_10_min', c.codes_per_10_min);
end;
$$;
revoke all on function public.seduh_join_begin() from public, anon, authenticated, service_role;
grant execute on function public.seduh_join_begin() to service_role;

-- ============ the door ============

create function public.join_seduh_id(p_handle text, p_display_name text, p_country_code text, p_adult boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := auth.uid();
  v_handle   text := lower(btrim(coalesce(p_handle, '')));
  v_name     text;
  v_country  text := nullif(upper(btrim(coalesce(p_country_code, ''))), '');
  v_confirmed timestamptz;
  v_gate     jsonb;
  v_identity uuid;
  v_acct     uuid;
  v_number   integer;
  v_constraint text;
begin
  if v_uid is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if exists (select 1 from app.platform_admins pa where pa.user_id = v_uid) then
    raise exception 'This login is an administrator login and cannot make a Seduh ID.'
      using errcode = 'P0001', hint = 'admin_cannot_claim';
  end if;
  -- one attempt per login at a time (a double tap)
  perform pg_advisory_xact_lock(hashtextextended('seduh_join:' || v_uid::text, 0));

  select u.email_confirmed_at into v_confirmed from auth.users u where u.id = v_uid;
  if v_confirmed is null then
    raise exception 'Confirm your email first.' using errcode = 'P0001', hint = 'signed_out';
  end if;
  v_gate := public.seduh_join_begin();
  if v_gate ->> 'status' = 'closed' then
    raise exception 'Sign-up is not open.' using errcode = 'P0001', hint = 'join_closed';
  elsif v_gate ->> 'status' = 'full' then
    raise exception 'Sign-up is full for today.' using errcode = 'P0001', hint = 'join_full';
  end if;
  if p_adult is distinct from true then
    raise exception 'You must confirm you are 18 or over.' using errcode = 'P0001', hint = 'adult_required';
  end if;
  if not (v_handle ~ '^[a-z0-9](-?[a-z0-9])*$' and char_length(v_handle) between 3 and 30) then
    raise exception 'That handle is not allowed.' using errcode = 'P0001', hint = 'handle_invalid';
  end if;
  if app.seduh_handle_reserved(v_handle) then
    raise exception 'That handle is reserved.' using errcode = 'P0001', hint = 'handle_reserved';
  end if;
  v_name := app.seduh_clean_text(p_display_name, 120, true, 'bad_name');
  if v_country is not null and v_country !~ '^[A-Z]{2}$' then
    raise exception 'That country is not valid.' using errcode = 'P0001', hint = 'bad_country';
  end if;
  if exists (select 1 from app.seduh_accounts a where a.user_id = v_uid) then
    raise exception 'This login already has a Seduh ID.' using errcode = 'P0001', hint = 'account_exists';
  end if;
  if exists (select 1 from app.seduh_accounts a where a.handle = v_handle) then
    raise exception 'That handle is taken.' using errcode = 'P0001', hint = 'handle_taken';
  end if;

  v_number := app.seduh_next_self_number();
  begin
    insert into app.seduh_identities (phone_e164, display_name, country_code, source, status)
    values (null, v_name, v_country, 'self_signup', 'active')
    returning id into v_identity;
    insert into app.seduh_accounts (identity_id, user_id, handle, founding_number, claim_method, adult_attested_at)
    values (v_identity, v_uid, v_handle, v_number, 'self_signup', now())
    returning id into v_acct;
  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'seduh_accounts_user_id_key' then
      raise exception 'This login already has a Seduh ID.' using errcode = 'P0001', hint = 'account_exists';
    elsif v_constraint = 'seduh_accounts_handle_key' then
      raise exception 'That handle is taken.' using errcode = 'P0001', hint = 'handle_taken';
    end if;
    raise;
  end;

  perform app.seduh_claim_audit_write('join.create', null, v_identity, null, v_acct,
    jsonb_build_object('claim_method', 'self_signup', 'founding_number', v_number));
  return jsonb_build_object('status', 'joined', 'handle', v_handle, 'founding_number', v_number,
                            'profile_path', '/id/' || v_handle || '/');
end;
$$;
revoke all on function public.join_seduh_id(text, text, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.join_seduh_id(text, text, text, boolean) to authenticated;
