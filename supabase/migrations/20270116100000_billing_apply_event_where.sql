-- Receipt counter update needs a WHERE (Pocket Pay sandbox, 22 Dec).
--
-- app.billing_apply_event bumped the receipt counter with `update app.billing_config set receipt_counter=receipt_counter+1`
-- and no WHERE. Calls through the API run with Supabase's safeupdate guard (session_preload_libraries on the authenticator
-- role), which refuses an UPDATE without a WHERE (SQLSTATE 21000 "UPDATE requires a WHERE clause"). So every paid event rolled
-- back: the first sandbox payment never granted, and the callback and the 15-minute reconcile both failed the same way.
-- pgTAP runs as a superuser without that guard, which is why the tests passed. billing_config has one row (singleton is its
-- primary key and always true), so `where singleton` changes nothing else. Nothing but this one line differs from 20270112100000.
-- A new guard test (pgTAP 131) scans every function in public and app for an UPDATE or DELETE with no WHERE.
--
-- rollback (restores the 20270112100000 body, which only works for callers that do not run safeupdate):
--  create or replace function app.billing_apply_event(p_id uuid,p_kind text,p_minor int,p_currency text) returns void
--  language plpgsql security definer set search_path='' as $$
--  declare o public.billing_orders; g public.entitlement_grants; start_at timestamptz; cfg app.billing_config; org_name text; fresh boolean;
--  begin
--   select name into org_name from public.orgs where id=(select org_id from public.billing_orders where id=p_id) for update;
--   select * into strict o from public.billing_orders where id=p_id for update;
--   if p_kind not in ('failed','cancelled','expired','paid') then raise exception 'Unknown status'; end if;
--   insert into app.billing_events(provider,provider_event_id,order_id,kind,amount_minor,currency)
--   values(o.provider,p_kind||':'||coalesce(o.provider_ref,o.id::text),o.id,p_kind,p_minor,p_currency) on conflict do nothing;
--   fresh:=found;
--   -- Late payment: the provider verifiably took money for an order we had already closed. Grant nothing and change no status
--   -- (the operator decides: refund in the Pocket portal, or grant by hand). One alert per order: the event row above is the
--   -- replay guard, so a second report of the same payment finds fresh=false.
--   if fresh and p_kind='paid' and o.status in ('failed','cancelled','expired') then
--    insert into app.admin_audit_log(actor_id,action,target_org_id,detail) values(o.created_by,'billing.late_payment',o.org_id,
--     jsonb_build_object('order_id',o.id,'order_status',o.status,'minor',p_minor,'currency',p_currency,'expected_minor',o.amount_minor));
--    insert into app.billing_mail values(p_id,'late-operator',null) on conflict do nothing;
--    return;
--   end if;
--   if not fresh or o.status not in ('draft','awaiting_payment') then return; end if;
--   if p_kind<>'paid' then
--    update public.billing_orders set status=p_kind where id=p_id;
--    update app.billing_redeem_codes set reserved_order=null where reserved_order=p_id;
--    if p_kind='failed' then insert into app.billing_mail values(p_id,'failed',null); end if;
--    return;
--   end if;
--   if o.status<>'awaiting_payment' or not exists(select from app.billing_config where o.org_id=any(test_orgs)) then raise insufficient_privilege; end if;
--   if p_minor is distinct from o.amount_minor or p_currency is distinct from o.currency then
--    update public.billing_orders set status='disputed' where id=p_id;
--    insert into app.admin_audit_log(actor_id,action,target_org_id,detail) values(o.created_by,'billing.disputed',o.org_id,jsonb_build_object('order_id',o.id));
--    return;
--   end if;
--   if o.tier='annual' then
--    select greatest(now(),max(valid_until)) into start_at from public.entitlement_grants
--     where org_id=o.org_id and tier='annual' and revoked_at is null;
--   end if;
--   g:=app.grant_insert(o.org_id,o.tier,o.event_id,o.start_offset,start_at+interval '365 days','payment',null,true,start_at,o.is_test);
--   update app.billing_config set receipt_counter=receipt_counter+1 returning * into cfg;
--   update public.billing_orders set status='paid',paid_at=now(),grant_id=g.id,receipt_no=cfg.receipt_counter,
--   receipt=jsonb_strip_nulls(jsonb_build_object('seller',cfg.billing_seller,'registration',nullif(cfg.billing_seller_reg_no,''),
--    'organisation',org_name,'name',o.billing_name,'from',g.valid_from,'until',g.valid_until)) where id=p_id;
--   update app.billing_redeem_codes set used_at=now(),used_by_org=o.org_id,reserved_order=null where reserved_order=p_id;
--   insert into app.admin_audit_log(actor_id,action,target_org_id,detail)
--   values(o.created_by,'billing.paid',o.org_id,jsonb_build_object('order_id',o.id,'grant_id',g.id));
--   insert into app.billing_mail values(p_id,'paid',null);
--  end $$;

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
 update app.billing_config set receipt_counter=receipt_counter+1 where singleton returning * into cfg;
 update public.billing_orders set status='paid',paid_at=now(),grant_id=g.id,receipt_no=cfg.receipt_counter,
 receipt=jsonb_strip_nulls(jsonb_build_object('seller',cfg.billing_seller,'registration',nullif(cfg.billing_seller_reg_no,''),
  'organisation',org_name,'name',o.billing_name,'from',g.valid_from,'until',g.valid_until)) where id=p_id;
 update app.billing_redeem_codes set used_at=now(),used_by_org=o.org_id,reserved_order=null where reserved_order=p_id;
 insert into app.admin_audit_log(actor_id,action,target_org_id,detail)
 values(o.created_by,'billing.paid',o.org_id,jsonb_build_object('order_id',o.id,'grant_id',g.id));
 insert into app.billing_mail values(p_id,'paid',null);
end $$;
