-- Seduh Score Next · one email for a Seduh ID and an organisation (January 2027)
-- A person who already has a login (a Seduh ID, a Guess the Bean host) can ask for an organisation with the same email.
-- The request still proves the mailbox with the emailed code. Refused as before (email_taken): a platform admin, a login
-- already in an organisation, and a login that is unconfirmed, banned or deleted.
--
-- rollback:
--   re-run the `create function` statements (as `create or replace`) of public.submit_org_signup_request,
--   public.admin_signup_prepare and public.admin_signup_request_approve from 20261222100000_org_signup_requests.sql;
--   drop function app.signup_login_attachable(uuid);
--   drop function app.signup_login_reclaim(uuid);

create function app.signup_login_attachable(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select from auth.users u where u.id = p_user and u.email_confirmed_at is not null
      and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now()))
    and not exists(select from app.platform_admins a where a.user_id = p_user)
    and not exists(select from public.org_members m where m.user_id = p_user)
$$;
revoke all on function app.signup_login_attachable(uuid) from public, anon, authenticated, service_role;

-- Nothing made before the mailbox was proved may keep access: password, sessions, second factors, a pending email change.
-- An access token already issued still works until it expires (an hour), which is why approval waits that long.
create function app.signup_login_reclaim(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update auth.users set encrypted_password='', email_change='', email_change_token_new='', email_change_token_current=''
    where id=p_user;
  delete from auth.sessions where user_id=p_user;
  delete from auth.mfa_factors where user_id=p_user;
end $$;
revoke all on function app.signup_login_reclaim(uuid) from public, anon, authenticated, service_role;

create or replace function public.submit_org_signup_request(p_form jsonb,p_digest text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare addr text:= lower(btrim(p_form->>'email')); wanted text:=lower(btrim(p_form->>'slug')); h text; result uuid;
begin
  delete from app.org_signup_codes where email=addr and digest=p_digest and expires_at>now();
  if not found then raise exception 'Invalid code' using hint='code_invalid'; end if;
  if exists(select from auth.users u where lower(u.email)=addr and not app.signup_login_attachable(u.id)) then raise exception 'Existing login' using hint='email_taken'; end if;
  -- the mailbox has just been proved: end whatever else holds an earlier login for it (a password, a session)
  perform app.signup_login_reclaim(u.id) from auth.users u where lower(u.email)=addr;
  update app.org_signup_requests set status='expired' where status='pending' and expires_at<=now();
  if exists(select from app.org_signup_requests where contact_email=addr and status='pending') then
    raise exception 'Pending request' using hint='request_exists';
  end if;
  h:=public.org_slug_available(wanted)->>'hint';
  if h is not null then raise exception 'Unavailable' using hint=h; end if;
  insert into app.org_signup_requests(org_name,display_name,slug_wanted,contact_name,contact_email,country,
    format_interest,plan_interest,events_per_year,size_band,message)
  values(p_form->>'org_name',p_form->>'display_name',wanted,p_form->>'contact_name',addr,p_form->>'country',
    array(select jsonb_array_elements_text(p_form->'formats')),p_form->>'plan',(p_form->>'events')::int,
    p_form->>'size',p_form->>'message') returning id into result;
  return result;
end $$;

create or replace function public.admin_signup_prepare(p_id uuid,p_slug text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare addr text; h text;
begin
  perform app.require_platform_admin();
  perform app.signup_owner_only();
  select contact_email into addr from app.org_signup_requests where id=p_id and status='pending' and expires_at>now();
  if not found then raise exception 'Closed' using hint='signup_closed'; end if;
  h:=public.org_slug_available(p_slug)->>'hint';
  if h is not null then raise exception 'Unavailable' using hint=case h when 'slug_invalid' then 'org_slug_invalid' when 'slug_reserved' then 'org_slug_reserved' else 'org_slug_taken' end; end if;
  if exists(select from auth.users u where lower(u.email)=addr and u.raw_app_meta_data->>'signup_request' is distinct from p_id::text
      and not app.signup_login_attachable(u.id)) then
    raise exception 'Existing account' using hint='email_taken';
  end if;
  return jsonb_build_object('email',addr,'exists',exists(select from auth.users where lower(email)=addr));
end $$;

create or replace function public.admin_signup_request_approve(p_id uuid,p_slug_override text,p_plan text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r record; uid uuid; organisation uuid; wanted text; own_login boolean;
begin
  perform app.require_platform_admin();
  perform app.signup_owner_only();
  select * into r from app.org_signup_requests where id=p_id for update;
  if not found or r.status<>'pending' or r.expires_at<=clock_timestamp() then raise exception 'Closed' using hint='signup_closed'; end if;
  if p_plan is distinct from 'Community' then raise exception 'Community only' using hint='bad_request'; end if;
  -- the login made for this request, or the person's own earlier login (a Seduh ID or a Guess the Bean host)
  select u.id, u.raw_app_meta_data->>'signup_request' is distinct from p_id::text into uid, own_login
    from auth.users u
    where lower(u.email)=r.contact_email and u.email_confirmed_at is not null
      and (u.raw_app_meta_data->>'signup_request'=p_id::text or app.signup_login_attachable(u.id))
    for update;
  if uid is null then raise exception 'Login changed' using hint='signup_account_changed'; end if;
  if own_login and r.created_at > clock_timestamp() - interval '1 hour' then
    raise exception 'Too soon' using hint='signup_too_soon';
  end if;
  if uid=auth.uid() then raise exception 'Self' using hint='admin_self_target'; end if;
  wanted:=lower(btrim(coalesce(p_slug_override,r.slug_wanted)));
  organisation:=public.create_org(r.org_name,wanted,uid);
  -- an earlier login may carry a password or a session made by someone who does not read this mailbox (possible while
  -- public sign-up was open): neither may reach the new organisation. The welcome email lets the person set a password.
  if own_login then
    perform app.signup_login_reclaim(uid);
  end if;
  update app.org_signup_requests set status='approved',reviewed_by=auth.uid(),reviewed_at=now(),org_id=organisation where id=p_id;
  perform app.admin_audit('signup.approve',organisation,null,jsonb_build_object('request_id',p_id));
  return jsonb_build_object('slug',wanted,'owner_id',uid);
end $$;
