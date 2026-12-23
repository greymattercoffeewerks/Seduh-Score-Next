-- Receipt email: the date paid and the event name (PDS receipt redesign, 22 Dec).
--
-- public.billing_mail builds the JSON the billing emails are made from. The redesigned receipt shows the date paid and, for a
-- per-event order, the event's name, neither of which was in it. Two keys are added: 'paidAt' (billing_orders.paid_at, null until
-- paid) and 'event' (the event's name for an order tied to one, else null). Nothing else changes: same signature, same
-- SECURITY DEFINER and search_path, same grants (create or replace keeps them), same rows. The event name is already in the
-- organisation's own receipt; the email goes only to the order's creator, and the late-payment alert to the operator, whose
-- template never prints it.
--
-- rollback (restores the 20270112100000 body):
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
--    'sku',o.sku,'amount',o.amount_minor,'test',o.is_test,'org',(select g.name from public.orgs g where g.id=o.org_id),'orderStatus',o.status)
--    from app.billing_mail m join public.billing_orders o on o.id=m.order_id
--    join auth.users u on u.id=o.created_by where m.sent_at is null and u.email is not null and
--    (m.kind not like 'renew-%' or o.status in ('paid','partially_refunded'));
--  end $$;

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
  'sku',o.sku,'amount',o.amount_minor,'test',o.is_test,'org',(select g.name from public.orgs g where g.id=o.org_id),'orderStatus',o.status,
  'paidAt',o.paid_at,'event',(select v.name from public.events v where v.id=o.event_id))
  from app.billing_mail m join public.billing_orders o on o.id=m.order_id
  join auth.users u on u.id=o.created_by where m.sent_at is null and u.email is not null and
  (m.kind not like 'renew-%' or o.status in ('paid','partially_refunded'));
end $$;
