-- Platform data only. No API role (including service_role) has table access.
create table app.org_signup_requests (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'pending' check (status in ('pending','approved','rejected','expired','withdrawn')),
  org_name text not null, display_name text not null, slug_wanted text not null,
  contact_name text not null, contact_email text not null check(contact_email=lower(contact_email)),
  country text not null, format_interest text[] not null, plan_interest text not null,
  events_per_year integer not null, size_band text not null, message text,
  email_verified_at timestamptz not null default now(),
  reviewed_by uuid, reviewed_at timestamptz, decision_note text, org_id uuid,
  created_at timestamptz not null default now(), expires_at timestamptz not null default now()+interval '14 days',
  check ((status='approved') = (org_id is not null))
);
create unique index signup_pending on app.org_signup_requests(contact_email) where status='pending';
create index signup_queue on app.org_signup_requests(status,created_at);
create table app.org_signup_limits (
  bucket text primary key, hits int not null, until_at timestamptz not null
);
create table app.org_signup_codes (
  email text primary key, digest text not null, expires_at timestamptz not null
);
alter table app.org_signup_requests enable row level security;
alter table app.org_signup_limits enable row level security;
alter table app.org_signup_codes enable row level security;
revoke all on app.org_signup_requests, app.org_signup_limits, app.org_signup_codes from public,anon,authenticated,service_role;

-- Called before any public action, including availability checks. Atomic across Edge isolates.
create function public.signup_allow(p_bucket text, p_limit integer) returns boolean
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  delete from app.org_signup_limits where until_at <= now();
  delete from app.org_signup_codes where expires_at <= now();
  insert into app.org_signup_limits as l values(p_bucket,1,now()+interval '10 minutes')
    on conflict(bucket) do update set hits=l.hits+1 returning hits into n;
  return n <= p_limit;
end $$;

-- Reuse create_org's actual validation (including its reserved list). A null owner always refuses before insert.
create function public.org_slug_available(slug text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare h text;
begin
  begin
    perform public.create_org('Check',slug,null);
    raise exception 'Expected owner refusal';
  exception when sqlstate '22023' then
    get stacked diagnostics h = pg_exception_hint;
    if h='org_slug_invalid' then h:='slug_invalid';
    elsif h='org_slug_reserved' then h:='slug_reserved';
    elsif h='org_owner_not_found' then h:=null;
    else raise;
    end if;
  end;
  if exists(select from public.orgs o where o.slug=lower(btrim($1))) then h:='slug_taken'; end if;
  return jsonb_build_object('available',h is null,'hint',h);
end $$;

create function public.signup_code(p_email text,p_digest text) returns void
language sql security definer set search_path = '' as $$
  insert into app.org_signup_codes values(p_email,p_digest,now()+interval '10 minutes')
  on conflict(email) do update set digest=excluded.digest, expires_at=excluded.expires_at
$$;

create function public.submit_org_signup_request(p_form jsonb,p_digest text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare addr text:= lower(btrim(p_form->>'email')); wanted text:=lower(btrim(p_form->>'slug')); h text; result uuid;
begin
  delete from app.org_signup_codes where email=addr and digest=p_digest and expires_at>now();
  if not found then raise exception 'Invalid code' using hint='code_invalid'; end if;
  if exists(select from auth.users where lower(email)=addr) then raise exception 'Existing login' using hint='email_taken'; end if;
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

-- Empty until set by the owner. No API writer.
create table app.org_signup_owner (singleton boolean primary key default true check(singleton), user_id uuid not null);
alter table app.org_signup_owner enable row level security;
revoke all on app.org_signup_owner from public,anon,authenticated,service_role;

create function app.signup_owner_only() returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select from app.org_signup_owner where user_id=auth.uid()) then
    raise exception 'Owner required' using errcode='42501',hint='signup_owner_required';
  end if;
end $$;
revoke all on function app.signup_owner_only() from public,anon,authenticated,service_role;

create function public.admin_signup_requests_list(p_status text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_platform_admin();
  update app.org_signup_requests set status='expired' where status='pending' and expires_at<=now();
  if p_status='count' then return (select to_jsonb(count(*)) from app.org_signup_requests where status='pending'); end if;
  return (select coalesce(jsonb_agg(to_jsonb(q) order by q.status='pending' desc,q.created_at),'[]') from
    (select id,status,org_name,display_name,slug_wanted,contact_email,contact_name,country,format_interest,
      events_per_year,size_band,plan_interest,message,created_at,decision_note
    from app.org_signup_requests where p_status is null or status=p_status) q);
end $$;

-- The Edge Function never accepts an email or user id from the operator. Retry a login left by
-- a failed transaction only when Auth's service-controlled metadata binds it to this exact request.
create function public.admin_signup_prepare(p_id uuid,p_slug text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare addr text; h text;
begin
  perform app.require_platform_admin();
  perform app.signup_owner_only();
  select contact_email into addr from app.org_signup_requests where id=p_id and status='pending' and expires_at>now();
  if not found then raise exception 'Closed' using hint='signup_closed'; end if;
  h:=public.org_slug_available(p_slug)->>'hint';
  if h is not null then raise exception 'Unavailable' using hint=case h when 'slug_invalid' then 'org_slug_invalid' when 'slug_reserved' then 'org_slug_reserved' else 'org_slug_taken' end; end if;
  if exists(select from auth.users where lower(email)=addr and raw_app_meta_data->>'signup_request' is distinct from p_id::text) then
    raise exception 'Existing account' using hint='email_taken';
  end if;
  return jsonb_build_object('email',addr,'exists',exists(select from auth.users where lower(email)=addr));
end $$;

create function public.admin_signup_request_approve(p_id uuid,p_slug_override text,p_plan text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r record; uid uuid; organisation uuid; wanted text;
begin
  perform app.require_platform_admin();
  perform app.signup_owner_only();
  select * into r from app.org_signup_requests where id=p_id for update;
  if not found or r.status<>'pending' or r.expires_at<=clock_timestamp() then raise exception 'Closed' using hint='signup_closed'; end if;
  if p_plan is distinct from 'Community' then raise exception 'Community only' using hint='bad_request'; end if;
  select id into strict uid from auth.users where lower(email)=r.contact_email
    and raw_app_meta_data->>'signup_request'=p_id::text and email_confirmed_at is not null for update;
  if uid=auth.uid() then raise exception 'Self' using hint='admin_self_target'; end if;
  wanted:=lower(btrim(coalesce(p_slug_override,r.slug_wanted)));
  organisation:=public.create_org(r.org_name,wanted,uid);
  update app.org_signup_requests set status='approved',reviewed_by=auth.uid(),reviewed_at=now(),org_id=organisation where id=p_id;
  perform app.admin_audit('signup.approve',organisation,null,jsonb_build_object('request_id',p_id));
  return jsonb_build_object('slug',wanted,'owner_id',uid);
end $$;

create function public.admin_signup_request_reject(p_id uuid,p_note text) returns text
language plpgsql security definer set search_path = '' as $$
declare addr text; orphan uuid;
begin
  perform app.require_platform_admin();
  perform app.signup_owner_only();
  if length(p_note)>300 then raise exception 'Note too long' using hint='bad_request'; end if;
  update app.org_signup_requests set status='rejected',reviewed_by=auth.uid(),reviewed_at=now(),decision_note=p_note
    where id=p_id and status='pending' and expires_at>clock_timestamp() returning contact_email into addr;
  if not found then raise exception 'Closed' using hint='signup_closed'; end if;
  -- Approval and rejection lock the same request first. Only a never-used login
  -- created by the service for this exact request can be an orphan. Lock it
  -- before checking memberships and sessions, then commit cleanup with the audit.
  select u.id into orphan from auth.users u
    where lower(u.email)=addr and u.raw_app_meta_data->>'signup_request'=p_id::text
      and u.last_sign_in_at is null and u.id<>auth.uid() for update;
  if orphan is not null and not exists(select from public.org_members where user_id=orphan)
    and not exists(select from app.platform_admins where user_id=orphan)
    and not exists(select from auth.sessions where user_id=orphan) then
    delete from auth.users where id=orphan;
  end if;
  perform app.admin_audit('signup.reject',null,null,jsonb_build_object('request_id',p_id));
  return addr;
end $$;
revoke all on function public.signup_allow(text,integer) from public,anon,authenticated,service_role;
grant execute on function public.signup_allow(text,integer) to service_role;
revoke all on function public.org_slug_available(text) from public,anon,authenticated,service_role;
grant execute on function public.org_slug_available(text) to service_role;
revoke all on function public.signup_code(text,text) from public,anon,authenticated,service_role;
grant execute on function public.signup_code(text,text) to service_role;
revoke all on function public.submit_org_signup_request(jsonb,text) from public,anon,authenticated,service_role;
grant execute on function public.submit_org_signup_request(jsonb,text) to service_role;
revoke all on function public.admin_signup_prepare(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.admin_signup_prepare(uuid,text) to authenticated;
revoke all on function public.admin_signup_request_approve(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.admin_signup_request_approve(uuid,text,text) to authenticated;
revoke all on function public.admin_signup_request_reject(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.admin_signup_request_reject(uuid,text) to authenticated;
revoke all on function public.admin_signup_requests_list(text) from public,anon,authenticated,service_role;
grant execute on function public.admin_signup_requests_list(text) to authenticated;

-- rollback:
-- drop function public.admin_signup_requests_list(text);
-- drop function public.admin_signup_request_reject(uuid,text);
-- drop function public.admin_signup_request_approve(uuid,text,text);
-- drop function public.admin_signup_prepare(uuid,text);
-- drop function public.submit_org_signup_request(jsonb,text);
-- drop function public.signup_code(text,text);
-- drop function public.org_slug_available(text);
-- drop function public.signup_allow(text,integer);
-- drop function app.signup_owner_only();
-- drop table app.org_signup_owner,app.org_signup_requests,app.org_signup_limits,app.org_signup_codes;
