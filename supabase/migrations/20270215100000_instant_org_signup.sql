-- Seduh Score Next · instant Community sign-up (January 2027, owner decision 2027-01-02)
--
-- A new organiser proves the mailbox with the emailed code and is IN within minutes, on the free Community plan, instead of
-- waiting up to two working days for the owner. Approval stays for what is not ordinary: a name on the watch list (a swear
-- word, an impersonation, a known association or brand), a throwaway email domain, the daily cap being reached, or the
-- switch being off. Those land in the existing queue (`admin_signup_requests_list`) exactly as before.
--
--   * app.org_signup_config: ONE row, owner SQL only. instant (DEFAULT FALSE: the door stays shut until the owner opens it) and
--     daily_cap (default 20, 0 to 200; instant sign-ups in the last 24 hours).
--   * app.org_signup_watch: brand and association names (whole words) and throwaway email domains, owner-managed. Swear words and
--     impersonation words are NOT here: the Seduh ID handle watch list (app.seduh_handle_reserved) already holds them, and the
--     real words are loaded by the owner from a local file, so this function reuses it.
--   * public.instant_org_signup (service role): consumes the emailed code, refuses an address that already has a login, writes
--     the request row, and answers whether it may be approved at once. It creates NOTHING else.
--   * public.signup_auto_approve (service role): the second half. Makes the organisation for the login the Edge Function just
--     created and closes the request. Its audit row is written here, not through app.admin_audit, which needs an admin.
--   * public.admin_signup_recent (platform admin): the "new organisations" list, plus the switch state.
--   * public.admin_signup_pause (platform admin, owner only): turns the switch OFF. Turning it on stays owner SQL.
--
-- Pausing a BAD ACCOUNT is not built: the admin console cannot disable anything (CLAUDE.md, a locked rule). It stays owner SQL,
-- docs/runbooks/instant-signup.md.
--
-- rollback:
--   drop function public.admin_signup_pause();
--   drop function public.admin_signup_recent();
--   drop function public.signup_auto_approve(uuid);
--   drop function public.instant_org_signup(jsonb, text);
--   drop function app.signup_flag(text, text, text);
--   alter table app.org_signup_requests drop column review_flag, drop column auto_approved;
--   drop table app.org_signup_watch, app.org_signup_config;

create table app.org_signup_config (
  id        boolean primary key default true,
  instant   boolean not null default false,
  daily_cap integer not null default 20,
  constraint org_signup_config_one_row check (id),
  constraint org_signup_config_cap check (daily_cap between 0 and 200)
);
insert into app.org_signup_config default values;

create table app.org_signup_watch (
  kind text not null check (kind in ('name', 'email_domain')),
  term text not null,
  primary key (kind, term),
  constraint org_signup_watch_term check (
    (kind = 'name' and term ~ '^[a-z0-9]+( [a-z0-9]+)*$')
    or (kind = 'email_domain' and term ~ '^[a-z0-9]+([.-][a-z0-9]+)*[.][a-z]{2,}$'))
);
insert into app.org_signup_watch(kind, term) values
  ('name', 'abtc'), ('name', 'acf'), ('name', 'asean'), ('name', 'sca'), ('name', 'scaa'), ('name', 'wbc'),
  ('name', 'wbrc'), ('name', 'wcc'), ('name', 'world barista'), ('name', 'world coffee'),
  ('email_domain', 'mailinator.com'), ('email_domain', 'guerrillamail.com'), ('email_domain', '10minutemail.com'),
  ('email_domain', 'tempmail.com'), ('email_domain', 'temp-mail.org'), ('email_domain', 'yopmail.com'),
  ('email_domain', 'trashmail.com'), ('email_domain', 'sharklasers.com'), ('email_domain', 'getnada.com'),
  ('email_domain', 'dispostable.com'), ('email_domain', 'maildrop.cc'), ('email_domain', 'throwawaymail.com');
alter table app.org_signup_config enable row level security;
alter table app.org_signup_watch enable row level security;
revoke all on app.org_signup_config, app.org_signup_watch from public, anon, authenticated, service_role;

alter table app.org_signup_requests
  add column auto_approved boolean not null default false,
  add column review_flag text;

-- Why a request may NOT be approved at once: null, or 'watch_list', 'brand_name' or 'email_domain'.
create function app.signup_flag(p_name text, p_slug text, p_email text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare plain text := ' ' || regexp_replace(lower(coalesce(p_name, '') || ' ' || coalesce(p_slug, '')), '[^a-z0-9]+', ' ', 'g') || ' ';
begin
  if app.seduh_handle_reserved(regexp_replace(lower(btrim(coalesce(p_slug, ''))), '[^a-z0-9-]', '', 'g'))
     or app.seduh_handle_reserved(regexp_replace(lower(btrim(coalesce(p_name, ''))), '[^a-z0-9]+', '-', 'g')) then
    return 'watch_list';
  end if;
  if exists (select from app.org_signup_watch w where w.kind = 'name' and plain like '% ' || w.term || ' %') then
    return 'brand_name';
  end if;
  if exists (select from app.org_signup_watch w where w.kind = 'email_domain' and w.term = lower(split_part(p_email, '@', 2))) then
    return 'email_domain';
  end if;
  return null;
end $$;
revoke all on function app.signup_flag(text, text, text) from public, anon, authenticated, service_role;

create function public.instant_org_signup(p_form jsonb, p_digest text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  addr text := lower(btrim(p_form->>'email'));
  wanted text := lower(btrim(p_form->>'slug'));
  oname text := btrim(p_form->>'org_name');
  h text; cfg app.org_signup_config; flag text; used integer; why text; auto boolean; rid uuid;
begin
  delete from app.org_signup_codes where email = addr and digest = p_digest and expires_at > now();
  if not found then raise exception 'Invalid code' using hint = 'code_invalid'; end if;
  if exists (select from auth.users where lower(email) = addr) then raise exception 'Existing login' using hint = 'email_taken'; end if;
  if oname is null or char_length(oname) not between 1 and 80 or oname ~ '[[:cntrl:]]' then
    raise exception 'Bad name' using hint = 'bad_request';
  end if;
  update app.org_signup_requests set status = 'expired' where status = 'pending' and expires_at <= now();
  if exists (select from app.org_signup_requests where contact_email = addr and status = 'pending') then
    raise exception 'Pending request' using hint = 'request_exists';
  end if;
  h := public.org_slug_available(wanted)->>'hint';
  if h is not null then raise exception 'Unavailable' using hint = h; end if;
  -- an address someone else has asked for and is still waiting on is taken too (two strangers, one address)
  if exists (select from app.org_signup_requests where slug_wanted = wanted and status = 'pending' and expires_at > now()) then
    raise exception 'Unavailable' using hint = 'slug_taken';
  end if;
  -- the lock makes the daily count exact when two people arrive together
  select * into cfg from app.org_signup_config for update;
  flag := app.signup_flag(oname, wanted, addr);
  select count(*) into used from app.org_signup_requests where auto_approved and created_at > now() - interval '24 hours';
  why := case when not coalesce(cfg.instant, false) then 'switch_off' when flag is not null then flag when used >= cfg.daily_cap then 'daily_cap' end;
  auto := why is null;
  insert into app.org_signup_requests(org_name, display_name, slug_wanted, contact_name, contact_email, country,
    format_interest, plan_interest, events_per_year, size_band, message, auto_approved, review_flag)
  values (oname, oname, wanted, 'Not given', addr, 'Not given', '{}', 'Community', 0, 'Not given', null, auto, why)
  returning id into rid;
  return jsonb_build_object('id', rid, 'auto', auto, 'slug', wanted, 'reason', why);
end $$;

create function public.signup_auto_approve(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r app.org_signup_requests; uid uuid; organisation uuid;
begin
  select * into r from app.org_signup_requests where id = p_id and status = 'pending' and auto_approved for update;
  if not found or r.expires_at <= clock_timestamp() then raise exception 'Closed' using hint = 'signup_closed'; end if;
  -- only the login made for THIS request: a login that already existed is never attached here
  select u.id into uid from auth.users u
    where lower(u.email) = r.contact_email and u.email_confirmed_at is not null
      and u.raw_app_meta_data->>'signup_request' = p_id::text;
  if uid is null then raise exception 'Login changed' using hint = 'signup_account_changed'; end if;
  organisation := public.create_org(r.org_name, r.slug_wanted, uid);
  update app.org_signup_requests set status = 'approved', reviewed_at = now(), org_id = organisation where id = p_id;
  insert into app.admin_audit_log(actor_id, action, target_org_id, detail)
  values (uid, 'signup.auto_approve', organisation, jsonb_build_object('request_id', p_id));
  return jsonb_build_object('slug', r.slug_wanted, 'owner_id', uid);
end $$;

create function public.admin_signup_recent() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare cfg app.org_signup_config;
begin
  perform app.require_platform_admin();
  select * into cfg from app.org_signup_config;
  return jsonb_build_object(
    'instant', cfg.instant, 'daily_cap', cfg.daily_cap,
    'used_24h', (select count(*) from app.org_signup_requests where auto_approved and created_at > now() - interval '24 hours'),
    'rows', (select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc), '[]') from
      (select r.id, r.status, r.org_name, r.slug_wanted, r.contact_email, r.auto_approved, r.review_flag, r.created_at, r.org_id
         from app.org_signup_requests r
        where (r.auto_approved or r.review_flag is not null) and r.created_at > now() - interval '30 days'
        order by r.created_at desc limit 100) q));
end $$;

create function public.admin_signup_pause() returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_platform_admin();
  perform app.signup_owner_only();
  update app.org_signup_config set instant = false where instant;
  perform app.admin_audit('signup.pause', null, null, '{}'::jsonb);
end $$;

revoke all on function public.instant_org_signup(jsonb, text) from public, anon, authenticated, service_role;
grant execute on function public.instant_org_signup(jsonb, text) to service_role;
revoke all on function public.signup_auto_approve(uuid) from public, anon, authenticated, service_role;
grant execute on function public.signup_auto_approve(uuid) to service_role;
revoke all on function public.admin_signup_recent() from public, anon, authenticated, service_role;
grant execute on function public.admin_signup_recent() to authenticated;
revoke all on function public.admin_signup_pause() from public, anon, authenticated, service_role;
grant execute on function public.admin_signup_pause() to authenticated;
