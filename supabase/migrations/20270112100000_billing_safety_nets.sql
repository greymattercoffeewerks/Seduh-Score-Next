-- Payment safety nets (Pocket Pay Phase 3b backlog, docs/backlog/admin-gating-branding.md "Billing work required before Phase 3b").
--
-- 1. Late payment. A verified "paid" report for an order we had already closed (failed, cancelled or expired) was silently
--    ignored: money taken, no grant, no sign. Now the first such report writes one operator audit row ('billing.late_payment')
--    and nothing else (no status change, no grant); the existing event row is the replay guard. The reconcile queue also
--    keeps re-checking orders created in the last 3 days and since closed that have a provider reference and no paid event, so a callback that
--    never arrived is still found.
-- 2. Stuck void. A same-day void is reserved in app.billing_voids before the provider is called. If the function died
--    in between, the reservation stayed for ever and blocked every refund. The reservation now carries a time, and the
--    reconcile queue lists reservations older than 10 minutes with voiding = true. Reconcile asks the provider: still paid
--    releases the reservation (nothing was taken back), not paid completes the void. An unreadable answer changes nothing.
--    It never calls the provider's void again.
-- Not here: releasing a founding code when a disputed order is resolved. There is no dispute-resolution action yet; it needs
-- an admin function and a console button (backlog).
-- billing_pending changes its result columns (status, voiding) so it is dropped and recreated with the same grants.
-- 'late-operator' is a new kind in app.billing_mail; billing_mail() is replaced (same signature and grants) to add the
-- organisation name and the order's state to its payload. pgTAP 130.
--
-- rollback (restores the 20261226100000 bodies; unsent operator alerts go first, the old mail code would send them to the buyer):
-- delete from app.billing_mail where kind='late-operator';
-- create or replace function app.billing_apply_event(p_id uuid,p_kind text,p_minor int,p_currency text) returns void
-- language plpgsql security definer set search_path='' as $$
-- declare o public.billing_orders; g public.entitlement_grants; start_at timestamptz; cfg app.billing_config; org_name text;
-- begin
--  select name into org_name from public.orgs where id=(select org_id from public.billing_orders where id=p_id) for update;
--  select * into strict o from public.billing_orders where id=p_id for update;
--  if p_kind not in ('failed','cancelled','expired','paid') then raise exception 'Unknown status'; end if;
--  insert into app.billing_events(provider,provider_event_id,order_id,kind,amount_minor,currency)
--  values(o.provider,p_kind||':'||coalesce(o.provider_ref,o.id::text),o.id,p_kind,p_minor,p_currency) on conflict do nothing;
--  if not found or o.status not in ('draft','awaiting_payment') then return; end if;
--  if p_kind<>'paid' then
--   update public.billing_orders set status=p_kind where id=p_id;
--   update app.billing_redeem_codes set reserved_order=null where reserved_order=p_id;
--   if p_kind='failed' then insert into app.billing_mail values(p_id,'failed',null); end if;
--   return;
--  end if;
--  if o.status<>'awaiting_payment' or not exists(select from app.billing_config where o.org_id=any(test_orgs)) then raise insufficient_privilege; end if;
--  if p_minor is distinct from o.amount_minor or p_currency is distinct from o.currency then
--   update public.billing_orders set status='disputed' where id=p_id;
--   insert into app.admin_audit_log(actor_id,action,target_org_id,detail) values(o.created_by,'billing.disputed',o.org_id,jsonb_build_object('order_id',o.id));
--   return;
--  end if;
--  if o.tier='annual' then
--   select greatest(now(),max(valid_until)) into start_at from public.entitlement_grants
--    where org_id=o.org_id and tier='annual' and revoked_at is null;
--  end if;
--  g:=app.grant_insert(o.org_id,o.tier,o.event_id,o.start_offset,start_at+interval '365 days','payment',null,true,start_at,o.is_test);
--  update app.billing_config set receipt_counter=receipt_counter+1 returning * into cfg;
--  update public.billing_orders set status='paid',paid_at=now(),grant_id=g.id,receipt_no=cfg.receipt_counter,
--  receipt=jsonb_strip_nulls(jsonb_build_object('seller',cfg.billing_seller,'registration',nullif(cfg.billing_seller_reg_no,''),
--   'organisation',org_name,'name',o.billing_name,'from',g.valid_from,'until',g.valid_until)) where id=p_id;
--  update app.billing_redeem_codes set used_at=now(),used_by_org=o.org_id,reserved_order=null where reserved_order=p_id;
--  insert into app.admin_audit_log(actor_id,action,target_org_id,detail)
--  values(o.created_by,'billing.paid',o.org_id,jsonb_build_object('order_id',o.id,'grant_id',g.id));
--  insert into app.billing_mail values(p_id,'paid',null);
-- end $$;
-- drop function public.billing_pending(text);
-- create or replace function public.billing_mail(p_ack uuid,p_kind text) returns setof jsonb language plpgsql security definer set search_path='' as $$
-- begin
--  if p_ack is not null then
--   update app.billing_mail set sent_at=now() where order_id=p_ack and kind=p_kind;
--   return;
--  end if;
--  insert into app.billing_mail(order_id,kind)
--  select o.id,'renew-'||d from public.billing_orders o join public.entitlement_grants g on g.id=o.grant_id
--  cross join (values(14),(3)) days(d)
--  where o.tier='annual' and g.revoked_at is null and (g.valid_until at time zone 'Asia/Brunei')::date=(now() at time zone 'Asia/Brunei')::date+d
--  and not exists(select from public.entitlement_grants n where n.org_id=o.org_id and n.tier='annual' and n.revoked_at is null and n.valid_from=g.valid_until)
--  on conflict do nothing;
--  return query select jsonb_build_object('id',o.id,'kind',m.kind,'email',u.email,'receipt',o.receipt,'number',o.receipt_no,
--   'sku',o.sku,'amount',o.amount_minor,'test',o.is_test) from app.billing_mail m join public.billing_orders o on o.id=m.order_id
--   join auth.users u on u.id=o.created_by where m.sent_at is null and u.email is not null and
--   (m.kind not like 'renew-%' or o.status in ('paid','partially_refunded'));
-- end $$;
-- create function public.billing_pending(p_ref text) returns table(id uuid,ref text,indicator text,created timestamptz)
-- language sql security definer set search_path='' as $$
--  select o.id,o.provider_ref,s.success_indicator,o.created_at from public.billing_orders o left join app.billing_order_secrets s on s.order_id=o.id
--  where o.provider='fake' and ((p_ref is not null and o.provider_ref=p_ref)
--   or (p_ref is null and ((o.status='awaiting_payment' and o.created_at<now()-interval '20 minutes')
--     or (o.status='draft' and o.created_at<=now()-interval '24 hours'))))
-- $$;
-- 
-- revoke all on function public.billing_pending(text) from public,anon,authenticated,service_role;
-- grant execute on function public.billing_pending(text) to service_role;
-- alter table app.billing_voids drop column reserved_at;

alter table app.billing_voids add column reserved_at timestamptz not null default now();

create or replace function app.billing_apply_event(p_id uuid,p_kind text,p_minor int,p_currency text) returns void
language plpgsql security definer set search_path='' as $$
declare o public.billing_orders; g public.entitlement_grants; start_at timestamptz; cfg app.billing_config; org_name text; fresh boolean;
begin
 select name into org_name from public.orgs where id=(select org_id from public.billing_orders where id=p_id) for update;
 select * into strict o from public.billing_orders where id=p_id for update;
 if p_kind not in ('failed','cancelled','expired','paid') then raise exception 'Unknown status'; end if;
 insert into app.billing_events(provider,provider_event_id,order_id,kind,amount_minor,currency)
 values(o.provider,p_kind||':'||coalesce(o.provider_ref,o.id::text),o.id,p_kind,p_minor,p_currency) on conflict do nothing;
 fresh:=found;
 -- Late payment: the provider verifiably took money for an order we had already closed. Grant nothing and change no status
 -- (the operator decides: refund in the Pocket portal, or grant by hand). One alert per order: the event row above is the
 -- replay guard, so a second report of the same payment finds fresh=false.
 if fresh and p_kind='paid' and o.status in ('failed','cancelled','expired') then
  insert into app.admin_audit_log(actor_id,action,target_org_id,detail) values(o.created_by,'billing.late_payment',o.org_id,
   jsonb_build_object('order_id',o.id,'order_status',o.status,'minor',p_minor,'currency',p_currency,'expected_minor',o.amount_minor));
  insert into app.billing_mail values(p_id,'late-operator',null) on conflict do nothing;
  return;
 end if;
 if not fresh or o.status not in ('draft','awaiting_payment') then return; end if;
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

create or replace function public.billing_mail(p_ack uuid,p_kind text) returns setof jsonb language plpgsql security definer set search_path='' as $$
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
 -- 'late-operator' goes to the operator (the Edge Function swaps the address); it carries the organisation name and
 -- the order's state; the buyer's address stays in the payload as before but the alert never renders it, nor the billing name.
 return query select jsonb_build_object('id',o.id,'kind',m.kind,'email',u.email,'receipt',o.receipt,'number',o.receipt_no,
  'sku',o.sku,'amount',o.amount_minor,'test',o.is_test,'org',(select g.name from public.orgs g where g.id=o.org_id),'orderStatus',o.status)
  from app.billing_mail m join public.billing_orders o on o.id=m.order_id
  join auth.users u on u.id=o.created_by where m.sent_at is null and u.email is not null and
  (m.kind not like 'renew-%' or o.status in ('paid','partially_refunded'));
end $$;

drop function public.billing_pending(text);
create function public.billing_pending(p_ref text)
returns table(id uuid,ref text,indicator text,created timestamptz,status text,voiding boolean)
language sql security definer set search_path='' as $$
 select o.id,o.provider_ref,s.success_indicator,o.created_at,o.status,
  exists(select from app.billing_voids v where v.order_id=o.id) as voiding
 from public.billing_orders o left join app.billing_order_secrets s on s.order_id=o.id
 where o.provider='fake' and ((p_ref is not null and o.provider_ref=p_ref)
  or (p_ref is null and ((o.status='awaiting_payment' and o.created_at<now()-interval '20 minutes')
    or (o.status='draft' and o.created_at<=now()-interval '24 hours')
    or (o.status in ('failed','cancelled','expired') and o.provider_ref is not null
        and o.created_at>now()-interval '3 days'
        and not exists(select from app.billing_events e where e.order_id=o.id and e.kind='paid'))
    or exists(select from app.billing_voids v where v.order_id=o.id and v.reserved_at<now()-interval '10 minutes'))))
$$;
revoke all on function public.billing_pending(text) from public,anon,authenticated,service_role;
grant execute on function public.billing_pending(text) to service_role;
