-- Proper receipt numbers: 0001-27BN (22 Dec; Firdaus: "single digit receipts look so not legit").
--
-- Number, year, country. A four-digit running number per year (one sequence for every country, so no two receipts share a
-- number, restarting each January in Brunei time), the two-digit year, then the buyer's country as ISO 3166 alpha-2.
-- Test payments run their own sequence and carry a TEST- prefix (TEST-0001-27BN), so the first real receipt is 0001-27BN.
-- The text is written once, when the order is paid, into billing_orders.receipt_ref and frozen by a trigger; the internal
-- receipt_no (bigint, from billing_config.receipt_counter) is kept as before.
--
--  * public.orgs.country_code (nullable, ISO alpha-2 in capitals): where an organisation is. Set by the operator (owner
--    SQL today); an organisation's own members cannot write it (orgs is select-only for them). The sign-up form's country is
--    free text, so nothing is guessed from it.
--  * app.billing_config.default_country ('BN', the seller's own country): used when an organisation has no country yet. The
--    paid audit row records country_defaulted so the operator can see it.
--  * app.billing_receipt_seq(year, test, last): the sequences. In the app schema: no policy, no API grant.
--  * Existing receipts (all test payments) are numbered TEST-000n-<year>BN in paid order.
--  * billing_apply_event and billing_mail are replaced (same signatures, grants and security as before); billing_mail's
--    'number' is now the finished text.
--
-- rollback:
--  drop trigger if exists billing_orders_receipt_ref_frozen on public.billing_orders;
--  drop function if exists app.billing_receipt_ref_frozen();
--  revoke select(receipt_ref) on public.billing_orders from authenticated;
--  alter table public.billing_orders drop column if exists receipt_ref;
--  drop table if exists app.billing_receipt_seq;
--  alter table app.billing_config drop column if exists default_country;
--  alter table public.orgs drop column if exists country_code;
--  -- then restore the two functions to their previous bodies (20270116100000 and 20270117100000):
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
--   update app.billing_config set receipt_counter=receipt_counter+1 where singleton returning * into cfg;
--   update public.billing_orders set status='paid',paid_at=now(),grant_id=g.id,receipt_no=cfg.receipt_counter,
--   receipt=jsonb_strip_nulls(jsonb_build_object('seller',cfg.billing_seller,'registration',nullif(cfg.billing_seller_reg_no,''),
--    'organisation',org_name,'name',o.billing_name,'from',g.valid_from,'until',g.valid_until)) where id=p_id;
--   update app.billing_redeem_codes set used_at=now(),used_by_org=o.org_id,reserved_order=null where reserved_order=p_id;
--   insert into app.admin_audit_log(actor_id,action,target_org_id,detail)
--   values(o.created_by,'billing.paid',o.org_id,jsonb_build_object('order_id',o.id,'grant_id',g.id));
--   insert into app.billing_mail values(p_id,'paid',null);
--  end $$;
--
--  create or replace function public.billing_mail(p_ack uuid,p_kind text) returns setof jsonb language plpgsql security definer set search_path='' as $$
--  begin
--   if p_ack is not null then
--    update app.billing_mail set sent_at=now() where order_id=p_ack and kind=p_kind;
--    return;
--   end if;
--   insert into app.billing_mail(order_id,kind)
--   select o.id,'renew-'||d from public.billing_orders o join public.entitlement_grants g on g.id=o.grant_id
--   cross join (values(14),(3)) days(d)
--   where o.tier='annual' and g.revoked_at is null and (g.valid_until at time zone 'Asia/Brunei')::date=(now() at time zone 'Asia/Brunei')::date+d
--   and not exists(select from public.entitlement_grants n where n.org_id=o.org_id and n.tier='annual' and n.revoked_at is null and n.valid_from=g.valid_until)
--   on conflict do nothing;
--   -- 'late-operator' goes to the operator (the Edge Function swaps the address); it carries the organisation name and
--   -- the order's state; the buyer's address stays in the payload as before but the alert never renders it, nor the billing name.
--   return query select jsonb_build_object('id',o.id,'kind',m.kind,'email',u.email,'receipt',o.receipt,'number',o.receipt_no,
--    'sku',o.sku,'amount',o.amount_minor,'test',o.is_test,'org',(select g.name from public.orgs g where g.id=o.org_id),'orderStatus',o.status,
--    'paidAt',o.paid_at,'event',(select v.name from public.events v where v.id=o.event_id))
--    from app.billing_mail m join public.billing_orders o on o.id=m.order_id
--    join auth.users u on u.id=o.created_by where m.sent_at is null and u.email is not null and
--    (m.kind not like 'renew-%' or o.status in ('paid','partially_refunded'));
--  end $$;

alter table public.orgs add column country_code text check (country_code ~ '^[A-Z]{2}$');
alter table app.billing_config add column default_country text not null default 'BN' check (default_country ~ '^[A-Z]{2}$');
alter table public.billing_orders add column receipt_ref text unique;
grant select(receipt_ref) on public.billing_orders to authenticated;

create table app.billing_receipt_seq(year int not null, test boolean not null, last bigint not null default 0 check(last>=0), primary key(year,test));
alter table app.billing_receipt_seq enable row level security;
revoke all on app.billing_receipt_seq from public, anon, authenticated, service_role;

create function app.billing_receipt_ref_frozen() returns trigger language plpgsql set search_path='' as $$
begin
 if old.receipt_ref is not null and new.receipt_ref is distinct from old.receipt_ref then
  raise exception 'A receipt number never changes' using errcode='23001';
 end if;
 return new;
end $$;
create trigger billing_orders_receipt_ref_frozen before update on public.billing_orders
 for each row execute function app.billing_receipt_ref_frozen();

-- Existing receipts are all test payments (the table still checks is_test): number them in the order they were paid.
with n as (
 select o.id, o.is_test, extract(year from o.paid_at at time zone 'Asia/Brunei')::int as y,
  row_number() over (partition by o.is_test, extract(year from o.paid_at at time zone 'Asia/Brunei') order by o.paid_at, o.receipt_no) as rn
 from public.billing_orders o where o.receipt_no is not null and o.paid_at is not null)
update public.billing_orders o set receipt_ref=case when n.is_test then 'TEST-' else '' end
 ||repeat('0',greatest(4-length(n.rn::text),0))||n.rn||'-'||to_char(n.y%100,'FM00')
 ||coalesce((select g.country_code from public.orgs g where g.id=o.org_id),(select default_country from app.billing_config where singleton))
 from n where n.id=o.id;
insert into app.billing_receipt_seq(year,test,last)
 select extract(year from paid_at at time zone 'Asia/Brunei')::int, is_test, count(*)
 from public.billing_orders where receipt_ref is not null and paid_at is not null group by 1,2;

create or replace function app.billing_apply_event(p_id uuid,p_kind text,p_minor int,p_currency text) returns void
language plpgsql security definer set search_path='' as $$
declare o public.billing_orders; g public.entitlement_grants; start_at timestamptz; cfg app.billing_config; org_name text; fresh boolean; yy int; n bigint; ctry text; ref text;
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
 -- The receipt number people see: a four-digit running number per year (one sequence for every country, so no two receipts
 -- share a number), the two-digit year in Brunei time, then the buyer's country. Test payments run their own sequence behind
 -- a TEST- prefix and never use a real number. The row lock on the order above and the sequence row's own lock make two
 -- payments at once take different numbers; the finished text is stored on the order and frozen (a trigger).
 yy:=extract(year from now() at time zone 'Asia/Brunei')::int;
 insert into app.billing_receipt_seq as s(year,test,last) values(yy,o.is_test,1)
  on conflict(year,test) do update set last=s.last+1 where s.year=excluded.year and s.test=excluded.test returning s.last into n;
 select country_code into ctry from public.orgs where id=o.org_id;
 ref:=case when o.is_test then 'TEST-' else '' end||repeat('0',greatest(4-length(n::text),0))||n||'-'||to_char(yy%100,'FM00')||coalesce(ctry,cfg.default_country);
 update public.billing_orders set status='paid',paid_at=now(),grant_id=g.id,receipt_no=cfg.receipt_counter,receipt_ref=ref,
 receipt=jsonb_strip_nulls(jsonb_build_object('seller',cfg.billing_seller,'registration',nullif(cfg.billing_seller_reg_no,''),
  'organisation',org_name,'name',o.billing_name,'from',g.valid_from,'until',g.valid_until)) where id=p_id;
 update app.billing_redeem_codes set used_at=now(),used_by_org=o.org_id,reserved_order=null where reserved_order=p_id;
 insert into app.admin_audit_log(actor_id,action,target_org_id,detail)
 values(o.created_by,'billing.paid',o.org_id,jsonb_build_object('order_id',o.id,'grant_id',g.id,'receipt_ref',ref,'country_defaulted',ctry is null));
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
 return query select jsonb_build_object('id',o.id,'kind',m.kind,'email',u.email,'receipt',o.receipt,'number',coalesce(o.receipt_ref,o.receipt_no::text),
  'sku',o.sku,'amount',o.amount_minor,'test',o.is_test,'org',(select g.name from public.orgs g where g.id=o.org_id),'orderStatus',o.status,
  'paidAt',o.paid_at,'event',(select v.name from public.events v where v.id=o.event_id))
  from app.billing_mail m join public.billing_orders o on o.id=m.order_id
  join auth.users u on u.id=o.created_by where m.sent_at is null and u.email is not null and
  (m.kind not like 'renew-%' or o.status in ('paid','partially_refunded'));
end $$;
