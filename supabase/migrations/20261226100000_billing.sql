-- Phase 3a. Fake payments only in explicitly isolated test organisations.
-- No provider or test org enabled by this migration. As with the audit log,
-- the owner can drop the append-only guards, but ordinary DML cannot bypass them.
create table app.billing_prices(
 sku text primary key check(sku in ('per_event','annual','annual_founding')),
 amount_minor integer not null check(amount_minor>0), currency text not null default 'BND' check(currency='BND'),
 active boolean not null default true, valid_from timestamptz not null default now()
);
insert into app.billing_prices(sku,amount_minor) values ('per_event',2500),('annual',50000),('annual_founding',40000);
create table app.billing_config(
 singleton boolean primary key default true check(singleton), receipt_counter bigint not null default 0,
 billing_seller text not null default 'Grey Matter Coffee Werks', billing_seller_reg_no text,
 billing_provider_fee_pct numeric not null default 3 check(billing_provider_fee_pct between 0 and 100),
 test_orgs uuid[] not null default '{}'
);
insert into app.billing_config default values;
create table app.billing_redeem_codes(
 id uuid primary key default gen_random_uuid(), digest bytea unique not null,
 sku text not null default 'annual_founding' check(sku='annual_founding'), reserved_order uuid unique,
 used_at timestamptz, used_by_org uuid, created_by uuid not null, expires_at timestamptz, revoked_at timestamptz
);
create table app.billing_order_secrets(order_id uuid primary key,success_indicator text not null,redirect_url text not null);
create table app.billing_events(
 provider text,provider_event_id text,order_id uuid not null,kind text not null,amount_minor int,currency text,
 occurred_at timestamptz not null default now(),primary key(provider,provider_event_id)
);
create trigger events_immutable before update or delete on app.billing_events for each row execute function app.forbid_admin_audit_mutation();
create trigger events_no_truncate before truncate on app.billing_events for each statement execute function app.forbid_admin_audit_mutation();
alter table app.billing_events enable always trigger events_immutable;
alter table app.billing_events enable always trigger events_no_truncate;
create table app.billing_refunds(
 order_id uuid not null,amount_minor integer not null check(amount_minor>0),reason text,status text not null,
 provider_refund_ref text primary key, requested_by uuid not null, refunded_on date not null, created_at timestamptz default now()
);
create table app.billing_mail(order_id uuid,kind text,sent_at timestamptz, primary key(order_id,kind));
alter table app.billing_prices enable row level security;
alter table app.billing_config enable row level security;
alter table app.billing_redeem_codes enable row level security;
alter table app.billing_order_secrets enable row level security;
alter table app.billing_events enable row level security;
alter table app.billing_refunds enable row level security;
alter table app.billing_mail enable row level security;
revoke all on app.billing_prices,app.billing_config,app.billing_redeem_codes,app.billing_order_secrets,app.billing_events,app.billing_refunds,app.billing_mail from public,anon,authenticated,service_role;
create table public.billing_orders(
 id uuid primary key default gen_random_uuid(),org_id uuid not null, -- immutable receipt history survives deletion of the organisation
 sku text not null references app.billing_prices(sku),tier text not null,event_id uuid,
 start_offset int, amount_minor int not null check(amount_minor>0),currency text not null check(currency='BND'),
 status text not null default 'draft', provider text not null default 'fake', provider_ref text,
 idempotency_key uuid unique not null default gen_random_uuid(),redeem_code_id uuid,
 created_by uuid not null,created_at timestamptz not null default now(),paid_at timestamptz,
 grant_id uuid,receipt_no bigint unique,receipt jsonb,is_test boolean not null default true check(is_test),
 billing_name text not null, unique(provider,provider_ref),
 check((sku='per_event' and event_id is not null and tier='per_event' and start_offset is not null and start_offset between -4 and 0)
 or (sku<>'per_event' and event_id is null and tier='annual' and start_offset is null))
);
create index billing_orders_org_idx on public.billing_orders(org_id);
create unique index billing_open on public.billing_orders(org_id,sku) where status in ('draft','awaiting_payment');
alter table public.billing_orders enable row level security;
create policy billing_read on public.billing_orders for select to authenticated using(app.is_org_member(org_id));
revoke all on public.billing_orders from public,anon,authenticated,service_role;
grant select(id,org_id,sku,tier,event_id,status,amount_minor,currency,created_at,paid_at,grant_id,receipt_no,receipt,is_test)
 on public.billing_orders to authenticated;
create trigger billing_parent before update on public.billing_orders for each row execute function
 app.forbid_parent_change('id','org_id','event_id','sku','tier','start_offset','amount_minor','currency','provider','idempotency_key','redeem_code_id','created_by','created_at','is_test','billing_name');

create function app.billing_transition() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='INSERT' then
   if new.status='draft' then return new; end if;
 elsif new.status=old.status or
  (old.status='draft' and new.status in ('awaiting_payment','failed','cancelled','expired')) or
  (old.status='awaiting_payment' and new.status in ('paid','disputed','failed','cancelled','expired')) or
  (old.status in ('paid','partially_refunded') and new.status in ('refunded','partially_refunded')) then
  return new;
 end if;
 raise exception 'Invalid billing transition' using errcode='23514';
end $$;
create trigger billing_state before insert or update on public.billing_orders for each row execute function app.billing_transition();

-- One grant writer. Preserve the existing eight-argument API for manual callers.
alter table public.entitlement_grants add column is_test boolean not null default false;
create or replace trigger trg_entitlement_grants_parent_immutable
  before update on public.entitlement_grants
  for each row execute function app.forbid_parent_change(
    'id', 'org_id', 'event_id', 'tier', 'valid_from', 'valid_until', 'source', 'granted_by', 'note',
    'extends_grant_id', 'created_at', 'is_test');
grant select(is_test) on public.entitlement_grants to authenticated;
create or replace function app.grant_insert(
  p_org_id uuid,
  p_tier text,
  p_event_id uuid,
  p_start_offset_days integer,
  p_valid_until timestamptz,
  p_source text,
  p_note text,
  p_allow_payment boolean, p_start timestamptz, p_test boolean
)
returns public.entitlement_grants
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_date  date;
  v_from  timestamptz;
  v_until timestamptz;
  v_row   public.entitlement_grants;
begin
  if p_tier is null or not exists (select 1 from app.entitlement_tiers t where t.tier = p_tier)
     or p_tier = (select t.tier from app.entitlement_tiers t order by t.rank asc limit 1) then
    raise exception 'admin_grant_create: unknown tier, or the default tier (no grant needed)'
      using errcode = '22023', hint = 'tier_invalid';
  end if;
  if p_source is null or not (p_source in ('manual', 'default') or (p_allow_payment and p_source = 'payment')) then
    raise exception 'admin_grant_create: source must be manual or default'
      using errcode = '22023', hint = 'source_invalid';
  end if;
  if p_note is not null and char_length(p_note) > 500 then
    raise exception 'admin_grant_create: note is too long'
      using errcode = '22023', hint = 'note_invalid';
  end if;

  perform 1 from public.orgs o where o.id = p_org_id for share;
  if not found then
    raise exception 'admin_grant_create: no such organisation'
      using errcode = '22023', hint = 'org_not_found';
  end if;

  if p_event_id is null then
    -- organisation grant: from now, open-ended or until a later instant; no window offset
    if p_start_offset_days is not null then
      raise exception 'admin_grant_create: a window offset only applies to an event grant'
        using errcode = '22023', hint = 'window_invalid';
    end if;
    v_from := coalesce(p_start,now());
    v_until := p_valid_until;
    if v_until is not null and v_until <= v_from then
      raise exception 'admin_grant_create: the end must be in the future'
        using errcode = '22023', hint = 'window_invalid';
    end if;
  else
    -- event grant (Per-event): exactly five Brunei calendar days containing the event date
    if p_tier <> 'per_event' then
      raise exception 'admin_grant_create: an event grant is per_event'
        using errcode = '22023', hint = 'event_grant_tier_invalid';
    end if;
    select e.event_date into v_date
      from public.events e where e.id = p_event_id and e.org_id = p_org_id
       for update;   -- serialises two creates for one event: the loser gets grant_exists, not a raw 23505
    if not found then
      raise exception 'admin_grant_create: no such event in that organisation'
        using errcode = '22023', hint = 'event_not_found';
    end if;
    if v_date is null then
      raise exception 'admin_grant_create: the event has no date'
        using errcode = '22023', hint = 'event_date_required';
    end if;
    if p_start_offset_days is null or p_start_offset_days not between -4 and 0 or p_valid_until is not null then
      raise exception 'admin_grant_create: the window is five days containing the event date (offset -4 to 0, no end given)'
        using errcode = '22023', hint = 'window_invalid';
    end if;
    -- any live row for the event counts, an extension included (revoking a base window leaves its extension live)
    if exists (select 1 from public.entitlement_grants g
                where g.event_id = p_event_id and g.revoked_at is null) then
      raise exception 'admin_grant_create: that event already has a live window'
        using errcode = '22023', hint = 'grant_exists';
    end if;
    v_from := ((v_date + p_start_offset_days)::timestamp at time zone 'Asia/Brunei');
    v_until := ((v_date + p_start_offset_days + 5)::timestamp at time zone 'Asia/Brunei');
  end if;

  insert into public.entitlement_grants (org_id, event_id, tier, valid_from, valid_until, source, granted_by, note, is_test)
  values (p_org_id, p_event_id, p_tier, v_from, v_until, p_source, auth.uid(), p_note, p_test)
  returning * into v_row;
  return v_row;
end;
$$;
create or replace function app.grant_insert(
  p_org_id uuid,
  p_tier text,
  p_event_id uuid,
  p_start_offset_days integer,
  p_valid_until timestamptz,
  p_source text,
  p_note text,
  p_allow_payment boolean
)
returns public.entitlement_grants
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
 return app.grant_insert(p_org_id,p_tier,p_event_id,p_start_offset_days,p_valid_until,p_source,p_note,p_allow_payment,null,false);
end $$;

create function public.public_billing_prices() returns table(sku text,amount_minor int,currency text)
language sql stable security definer set search_path='' as $$
 select sku,amount_minor,currency from app.billing_prices where active and valid_from<=now()
$$;

create function public.admin_billing_price(p_sku text,p_minor int,p_active boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform app.require_platform_admin();
 update app.billing_prices set amount_minor=p_minor,active=p_active,valid_from=now() where sku=p_sku;
 if not found then raise exception 'Invalid plan'; end if;
 perform app.admin_audit('billing.price',null,null,jsonb_build_object('sku',p_sku,'minor',p_minor,'active',p_active));
end $$;

create function public.admin_billing_code(p_revoke uuid,p_expiry timestamptz) returns jsonb
language plpgsql security definer set search_path='' as $$
declare token text; cid uuid;
begin
 perform app.require_platform_admin();
 if p_revoke is not null then
  update app.billing_redeem_codes set revoked_at=now() where id=p_revoke and used_at is null and reserved_order is null and revoked_at is null;
  if not found then raise exception 'Unavailable'; end if;
  perform app.admin_audit('billing.revoke',null,null,jsonb_build_object('id',p_revoke));
  return '{}'::jsonb;
 end if;
 token:=replace(gen_random_uuid()::text,'-','');
 insert into app.billing_redeem_codes(digest,created_by,expires_at)
 values(sha256(convert_to(token,'UTF8')),auth.uid(),p_expiry) returning id into cid;
 perform app.admin_audit('billing.issue',null,null,jsonb_build_object('id',cid));
 return jsonb_build_object('id',cid,'code',token);
end $$;

-- p_actor comes exclusively from the Edge Function's verified Auth user.
create function public.billing_checkout(p_actor uuid,p_org uuid,p_sku text,p_event uuid,p_offset int,p_code text,p_name text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o public.billing_orders; price app.billing_prices; cid uuid; oid uuid:=gen_random_uuid(); link text;
begin
 if not exists(select from public.org_members where org_id=p_org and user_id=p_actor and role in ('owner','organiser'))
 or not exists(select from app.billing_config where p_org=any(test_orgs)) then raise insufficient_privilege; end if;
 perform 1 from public.orgs where id=p_org for update;
 select * into strict price from app.billing_prices where sku=p_sku and active and valid_from<=now();
 if length(btrim(p_name)) not between 1 and 120 or p_name is null then raise exception 'Billing name required'; end if;
 if p_sku='per_event' then
  perform 1 from public.events where id=p_event and org_id=p_org and event_date is not null and is_test
   and event_date+p_offset+5>(now() at time zone 'Asia/Brunei')::date for update;
  if not found then raise exception 'Choose a dated test event' using hint='event_invalid'; end if;
  if exists(select from public.entitlement_grants where event_id=p_event and revoked_at is null) then
   raise exception 'Already covered' using hint='event_already_covered';
  end if;
 end if;
 select * into o from public.billing_orders where org_id=p_org and sku=p_sku and status in ('draft','awaiting_payment') for update;
 if found then
  if o.event_id is distinct from p_event or o.start_offset is distinct from p_offset or o.created_by<>p_actor
    or o.billing_name<>btrim(p_name) or (o.redeem_code_id is not null and not exists(select from app.billing_redeem_codes
      where id=o.redeem_code_id and digest=sha256(convert_to(p_code,'UTF8')))) then raise exception 'Checkout pending' using hint='checkout_pending'; end if;
  select redirect_url into link from app.billing_order_secrets where order_id=o.id;
 else
  if p_sku='annual_founding' then
   update app.billing_redeem_codes set reserved_order=oid where digest=sha256(convert_to(p_code,'UTF8'))
    and used_at is null and revoked_at is null and reserved_order is null and (expires_at is null or expires_at>now()) returning id into cid;
   if not found then raise exception 'Unavailable' using hint='code_unavailable'; end if;
  end if;
  insert into public.billing_orders(id,org_id,sku,tier,event_id,start_offset,amount_minor,currency,redeem_code_id,created_by,billing_name)
   values(oid,p_org,p_sku,case when p_sku='per_event' then 'per_event' else 'annual' end,p_event,p_offset,price.amount_minor,price.currency,cid,p_actor,btrim(p_name)) returning * into o;
 end if;
 return jsonb_build_object('orderId',o.id,'amountMinor',o.amount_minor,'currency',o.currency,'idempotencyKey',o.idempotency_key,'redirectUrl',link);
end $$;

create function public.billing_attach(p_id uuid,p_ref text,p_indicator text,p_link text) returns void
language plpgsql security definer set search_path='' as $$
begin
 update public.billing_orders set provider_ref=p_ref,status='awaiting_payment' where id=p_id and status='draft';
 if found then insert into app.billing_order_secrets values(p_id,p_indicator,p_link); end if;
end $$;

-- Only the service can read the private indicator or the reconciliation queue.
create function public.billing_pending(p_ref text) returns table(id uuid,ref text,indicator text,created timestamptz)
language sql security definer set search_path='' as $$
 select o.id,o.provider_ref,s.success_indicator,o.created_at from public.billing_orders o left join app.billing_order_secrets s on s.order_id=o.id
 where o.provider='fake' and ((p_ref is not null and o.provider_ref=p_ref)
  or (p_ref is null and ((o.status='awaiting_payment' and o.created_at<now()-interval '20 minutes')
    or (o.status='draft' and o.created_at<=now()-interval '24 hours'))))
$$;

create function app.billing_apply_event(p_id uuid,p_kind text,p_minor int,p_currency text) returns void
language plpgsql security definer set search_path='' as $$
declare o public.billing_orders; g public.entitlement_grants; start_at timestamptz; cfg app.billing_config; org_name text;
begin
 select name into org_name from public.orgs where id=(select org_id from public.billing_orders where id=p_id) for update;
 select * into strict o from public.billing_orders where id=p_id for update;
 if p_kind not in ('failed','cancelled','expired','paid') then raise exception 'Unknown status'; end if;
 insert into app.billing_events(provider,provider_event_id,order_id,kind,amount_minor,currency)
 values(o.provider,p_kind||':'||coalesce(o.provider_ref,o.id::text),o.id,p_kind,p_minor,p_currency) on conflict do nothing;
 if not found or o.status not in ('draft','awaiting_payment') then return; end if;
 if p_kind<>'paid' then
  update public.billing_orders set status=p_kind where id=p_id;
  update app.billing_redeem_codes set reserved_order=null where reserved_order=p_id;
  if p_kind='failed' then insert into app.billing_mail values(p_id,'failed',null); end if;
  return;
 end if;
 if o.status<>'awaiting_payment' or not exists(select from app.billing_config where o.org_id=any(test_orgs)) then raise insufficient_privilege; end if;
 if p_minor is distinct from o.amount_minor or p_currency is distinct from o.currency then
  update public.billing_orders set status='disputed' where id=p_id;
  insert into app.admin_audit_log(actor_id,action,target_org_id,detail) values(o.created_by,'billing.disputed',o.org_id,jsonb_build_object('order_id',o.id));
  return;
 end if;
 if o.tier='annual' then
  select greatest(now(),max(valid_until)) into start_at from public.entitlement_grants
   where org_id=o.org_id and tier='annual' and revoked_at is null;
 end if;
 g:=app.grant_insert(o.org_id,o.tier,o.event_id,o.start_offset,start_at+interval '365 days','payment',null,true,start_at,o.is_test);
 update app.billing_config set receipt_counter=receipt_counter+1 returning * into cfg;
 update public.billing_orders set status='paid',paid_at=now(),grant_id=g.id,receipt_no=cfg.receipt_counter,
 receipt=jsonb_strip_nulls(jsonb_build_object('seller',cfg.billing_seller,'registration',nullif(cfg.billing_seller_reg_no,''),
  'organisation',org_name,'name',o.billing_name,'from',g.valid_from,'until',g.valid_until)) where id=p_id;
 update app.billing_redeem_codes set used_at=now(),used_by_org=o.org_id,reserved_order=null where reserved_order=p_id;
 insert into app.admin_audit_log(actor_id,action,target_org_id,detail)
 values(o.created_by,'billing.paid',o.org_id,jsonb_build_object('order_id',o.id,'grant_id',g.id));
 insert into app.billing_mail values(p_id,'paid',null);
end $$;
create function public.billing_apply_event(p_id uuid,p_kind text,p_minor int,p_currency text) returns void
language sql security definer set search_path='' as $$ select app.billing_apply_event(p_id,p_kind,p_minor,p_currency) $$;

-- Record live use even when no plan key is enforced or a session is later removed.
create table app.billing_live(org_id uuid,event_id uuid,at timestamptz not null default now());
create index billing_live_org_at_idx on app.billing_live(org_id,at);
create index billing_live_event_idx on app.billing_live(event_id);
alter table app.billing_live enable row level security;
revoke all on app.billing_live from public,anon,authenticated,service_role;
create function app.billing_live_stamp() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.active and (tg_op='INSERT' or not old.active) then
  insert into app.billing_live(org_id,event_id) values(new.org_id,new.event_id);
 end if;
 return null;
end $$;
create trigger billing_live after insert or update on public.live_sessions for each row execute function app.billing_live_stamp();

create function public.admin_billing_orders() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform app.require_platform_admin();
 return (select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'organisation',coalesce(a.name,o.receipt->>'organisation','Deleted organisation'),'sku',sku,'status',status,
  'minor',amount_minor,'net',round(amount_minor*(1-c.billing_provider_fee_pct/100)),'paid',paid_at,'test',is_test,
  'remaining',amount_minor-coalesce((select sum(r.amount_minor) from app.billing_refunds r where r.order_id=o.id),0))
  order by (status='disputed') desc,o.created_at desc),'[]') from public.billing_orders o
  left join public.orgs a on a.id=o.org_id cross join app.billing_config c);
end $$;

-- Reserve a same-day void before leaving the transaction. A manual refund
-- cannot race the provider call. Only the service can finish the reservation.
create table app.billing_voids(order_id uuid primary key, actor uuid not null,reason text);
alter table app.billing_voids enable row level security;
revoke all on app.billing_voids from public,anon,authenticated,service_role;

create function app.billing_record(p_id uuid,p_amount int,p_ref text,p_day date,p_reason text,p_actor uuid,p_void boolean)
returns void language plpgsql security definer set search_path='' as $$
declare o public.billing_orders; total bigint;
begin
 select * into strict o from public.billing_orders where id=p_id for update;
 if p_amount is null then raise exception 'Invalid refund'; end if;
 select coalesce(sum(amount_minor),0)+p_amount into total from app.billing_refunds where order_id=p_id;
 if o.status not in ('paid','partially_refunded') or total>o.amount_minor or p_amount<=0 then raise exception 'Refund exceeds balance'; end if;
 insert into app.billing_refunds(order_id,amount_minor,reason,status,provider_refund_ref,requested_by,refunded_on)
 values(p_id,p_amount,p_reason,case when p_void then 'void' else 'manual' end,p_ref,p_actor,p_day);
 update public.billing_orders set status=case when total=o.amount_minor then 'refunded' else 'partially_refunded' end where id=p_id;
 if total=o.amount_minor then
  update public.entitlement_grants set revoked_at=now() where id=o.grant_id and revoked_at is null;
 end if;
 insert into app.admin_audit_log(actor_id,action,target_org_id,detail)
 values(p_actor,case when p_void then 'billing.void' else 'billing.refund_manual' end,o.org_id,
 jsonb_build_object('order_id',o.id,'minor',p_amount,'override',p_reason));
end $$;

create function public.admin_billing_refund(p_id uuid,p_void boolean,p_minor int,p_day date,p_ref text,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o public.billing_orders; today date; paid date;
begin
 perform app.require_platform_admin();
 select * into strict o from public.billing_orders where id=p_id for update;
 if p_void is not true and p_minor is null then raise exception 'Invalid refund'; end if;
 today:=(now() at time zone 'Asia/Brunei')::date;
 paid:=(o.paid_at at time zone 'Asia/Brunei')::date;
 if o.status not in ('paid','partially_refunded') or exists(select from app.billing_voids where order_id=p_id) then
  raise exception 'Refund unavailable';
 end if;
 p_reason:=nullif(btrim(p_reason),'');
 if length(p_reason)>500 then raise exception 'Reason too long'; end if;
 if p_reason is null and (now()>o.paid_at+interval '7 days'
   or (o.tier='annual' and exists(select from app.billing_live where org_id=o.org_id and at>=o.paid_at))
   or (o.tier='per_event' and (exists(select from app.billing_live where event_id=o.event_id)
    or not exists(select from public.events where id=o.event_id and status='draft' and entitlements_snapshot_at is null)))) then
  raise exception 'Override reason required' using hint='override_required';
 end if;
 if p_void then
  if today<>paid or o.status<>'paid' then raise exception 'Cannot cancel' using hint='void_window_closed'; end if;
  insert into app.billing_voids values(o.id,auth.uid(),p_reason);
  return jsonb_build_object('ref',o.provider_ref);
 end if;
 if p_day not between paid and today or nullif(btrim(p_ref),'') is null then raise exception 'Invalid refund'; end if;
 perform app.billing_record(o.id,p_minor,'portal:'||btrim(p_ref),p_day,p_reason,auth.uid(),false);
 return '{}'::jsonb;
end $$;

create function public.billing_finish_void(p_id uuid,p_ok boolean) returns void language plpgsql security definer set search_path='' as $$
declare v app.billing_voids; o public.billing_orders;
begin
 select * into strict o from public.billing_orders where id=p_id for update;
 delete from app.billing_voids where order_id=p_id returning * into strict v;
 if p_ok then
  perform app.billing_record(o.id,o.amount_minor,'void:'||o.provider_ref,(o.paid_at at time zone 'Asia/Brunei')::date,v.reason,v.actor,true);
 end if;
end $$;

-- Reconcile also drains mail. A stable Resend idempotency key covers concurrent retries.
create function public.billing_mail(p_ack uuid,p_kind text) returns setof jsonb language plpgsql security definer set search_path='' as $$
begin
 if p_ack is not null then
  update app.billing_mail set sent_at=now() where order_id=p_ack and kind=p_kind;
  return;
 end if;
 insert into app.billing_mail(order_id,kind)
 select o.id,'renew-'||d from public.billing_orders o join public.entitlement_grants g on g.id=o.grant_id
 cross join (values(14),(3)) days(d)
 where o.tier='annual' and g.revoked_at is null and (g.valid_until at time zone 'Asia/Brunei')::date=(now() at time zone 'Asia/Brunei')::date+d
 and not exists(select from public.entitlement_grants n where n.org_id=o.org_id and n.tier='annual' and n.revoked_at is null and n.valid_from=g.valid_until)
 on conflict do nothing;
 return query select jsonb_build_object('id',o.id,'kind',m.kind,'email',u.email,'receipt',o.receipt,'number',o.receipt_no,
  'sku',o.sku,'amount',o.amount_minor,'test',o.is_test) from app.billing_mail m join public.billing_orders o on o.id=m.order_id
  join auth.users u on u.id=o.created_by where m.sent_at is null and u.email is not null and
  (m.kind not like 'renew-%' or o.status in ('paid','partially_refunded'));
end $$;
revoke all on function app.billing_transition() from public,anon,authenticated,service_role;
revoke all on function app.grant_insert(uuid,text,uuid,integer,timestamptz,text,text,boolean,timestamptz,boolean) from public,anon,authenticated,service_role;
revoke all on function public.public_billing_prices() from public,anon,authenticated,service_role;
grant execute on function public.public_billing_prices() to anon,authenticated;
revoke all on function public.admin_billing_price(text,int,boolean) from public,anon,authenticated,service_role;
grant execute on function public.admin_billing_price(text,int,boolean) to authenticated;
revoke all on function public.admin_billing_code(uuid,timestamptz) from public,anon,authenticated,service_role;
grant execute on function public.admin_billing_code(uuid,timestamptz) to authenticated;
revoke all on function public.billing_checkout(uuid,uuid,text,uuid,int,text,text) from public,anon,authenticated,service_role;
grant execute on function public.billing_checkout(uuid,uuid,text,uuid,int,text,text) to service_role;
revoke all on function public.billing_attach(uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.billing_attach(uuid,text,text,text) to service_role;
revoke all on function public.billing_pending(text) from public,anon,authenticated,service_role;
grant execute on function public.billing_pending(text) to service_role;
revoke all on function app.billing_apply_event(uuid,text,int,text) from public,anon,authenticated,service_role;
revoke all on function public.billing_apply_event(uuid,text,int,text) from public,anon,authenticated,service_role;
grant execute on function public.billing_apply_event(uuid,text,int,text) to service_role;
revoke all on function app.billing_live_stamp() from public,anon,authenticated,service_role;
revoke all on function public.admin_billing_orders() from public,anon,authenticated,service_role;
grant execute on function public.admin_billing_orders() to authenticated;
revoke all on function app.billing_record(uuid,int,text,date,text,uuid,boolean) from public,anon,authenticated,service_role;
revoke all on function public.admin_billing_refund(uuid,boolean,int,date,text,text) from public,anon,authenticated,service_role;
grant execute on function public.admin_billing_refund(uuid,boolean,int,date,text,text) to authenticated;
revoke all on function public.billing_finish_void(uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.billing_finish_void(uuid,boolean) to service_role;
revoke all on function public.billing_mail(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.billing_mail(uuid,text) to service_role;

-- rollback:
-- drop trigger billing_live on public.live_sessions;
-- drop index app.billing_live_event_idx, app.billing_live_org_at_idx, public.billing_orders_org_idx;
-- drop table public.billing_orders;
-- create or replace function app.grant_insert(
--   p_org_id uuid,
--   p_tier text,
--   p_event_id uuid,
--   p_start_offset_days integer,
--   p_valid_until timestamptz,
--   p_source text,
--   p_note text,
--   p_allow_payment boolean
-- )
-- returns public.entitlement_grants
-- language plpgsql
-- volatile
-- security definer
-- set search_path = ''
-- as $$
-- declare
--   v_date  date;
--   v_from  timestamptz;
--   v_until timestamptz;
--   v_row   public.entitlement_grants;
-- begin
--   if p_tier is null or not exists (select 1 from app.entitlement_tiers t where t.tier = p_tier)
--      or p_tier = (select t.tier from app.entitlement_tiers t order by t.rank asc limit 1) then
--     raise exception 'admin_grant_create: unknown tier, or the default tier (no grant needed)'
--       using errcode = '22023', hint = 'tier_invalid';
--   end if;
--   if p_source is null or not (p_source in ('manual', 'default') or (p_allow_payment and p_source = 'payment')) then
--     raise exception 'admin_grant_create: source must be manual or default'
--       using errcode = '22023', hint = 'source_invalid';
--   end if;
--   if p_note is not null and char_length(p_note) > 500 then
--     raise exception 'admin_grant_create: note is too long'
--       using errcode = '22023', hint = 'note_invalid';
--   end if;
--
--   perform 1 from public.orgs o where o.id = p_org_id for share;
--   if not found then
--     raise exception 'admin_grant_create: no such organisation'
--       using errcode = '22023', hint = 'org_not_found';
--   end if;
--
--   if p_event_id is null then
--     -- organisation grant: from now, open-ended or until a later instant; no window offset
--     if p_start_offset_days is not null then
--       raise exception 'admin_grant_create: a window offset only applies to an event grant'
--         using errcode = '22023', hint = 'window_invalid';
--     end if;
--     v_from := now();
--     v_until := p_valid_until;
--     if v_until is not null and v_until <= v_from then
--       raise exception 'admin_grant_create: the end must be in the future'
--         using errcode = '22023', hint = 'window_invalid';
--     end if;
--   else
--     -- event grant (Per-event): exactly five Brunei calendar days containing the event date
--     if p_tier <> 'per_event' then
--       raise exception 'admin_grant_create: an event grant is per_event'
--         using errcode = '22023', hint = 'event_grant_tier_invalid';
--     end if;
--     select e.event_date into v_date
--       from public.events e where e.id = p_event_id and e.org_id = p_org_id
--        for update;   -- serialises two creates for one event: the loser gets grant_exists, not a raw 23505
--     if not found then
--       raise exception 'admin_grant_create: no such event in that organisation'
--         using errcode = '22023', hint = 'event_not_found';
--     end if;
--     if v_date is null then
--       raise exception 'admin_grant_create: the event has no date'
--         using errcode = '22023', hint = 'event_date_required';
--     end if;
--     if p_start_offset_days is null or p_start_offset_days not between -4 and 0 or p_valid_until is not null then
--       raise exception 'admin_grant_create: the window is five days containing the event date (offset -4 to 0, no end given)'
--         using errcode = '22023', hint = 'window_invalid';
--     end if;
--     -- any live row for the event counts, an extension included (revoking a base window leaves its extension live)
--     if exists (select 1 from public.entitlement_grants g
--                 where g.event_id = p_event_id and g.revoked_at is null) then
--       raise exception 'admin_grant_create: that event already has a live window'
--         using errcode = '22023', hint = 'grant_exists';
--     end if;
--     v_from := ((v_date + p_start_offset_days)::timestamp at time zone 'Asia/Brunei');
--     v_until := ((v_date + p_start_offset_days + 5)::timestamp at time zone 'Asia/Brunei');
--   end if;
--
--   insert into public.entitlement_grants (org_id, event_id, tier, valid_from, valid_until, source, granted_by, note)
--   values (p_org_id, p_event_id, p_tier, v_from, v_until, p_source, auth.uid(), p_note)
--   returning * into v_row;
--   return v_row;
-- end;
-- $$;
-- drop function public.billing_mail(uuid,text);
-- drop function public.billing_finish_void(uuid,boolean);
-- drop function public.admin_billing_refund(uuid,boolean,int,date,text,text);
-- drop function app.billing_record(uuid,int,text,date,text,uuid,boolean);
-- drop function public.admin_billing_orders();
-- drop function app.billing_live_stamp();
-- drop function public.billing_apply_event(uuid,text,int,text);
-- drop function app.billing_apply_event(uuid,text,int,text);
-- drop function public.billing_pending(text);
-- drop function public.billing_attach(uuid,text,text,text);
-- drop function public.billing_checkout(uuid,uuid,text,uuid,int,text,text);
-- drop function public.admin_billing_code(uuid,timestamptz);
-- drop function public.admin_billing_price(text,int,boolean);
-- drop function public.public_billing_prices();
-- drop function app.grant_insert(uuid,text,uuid,integer,timestamptz,text,text,boolean,timestamptz,boolean);
-- drop function app.billing_transition();
-- create or replace trigger trg_entitlement_grants_parent_immutable
--   before update on public.entitlement_grants
--   for each row execute function app.forbid_parent_change(
--     'id', 'org_id', 'event_id', 'tier', 'valid_from', 'valid_until', 'source', 'granted_by', 'note',
--     'extends_grant_id', 'created_at');
-- alter table public.entitlement_grants drop column is_test;
-- drop table app.billing_prices,app.billing_config,app.billing_redeem_codes,app.billing_order_secrets,app.billing_events,app.billing_refunds,app.billing_mail,app.billing_live,app.billing_voids;
