-- Payment safety nets (migration 20270112100000): a late payment is alerted once and grants nothing, a closed order is
-- re-checked for payment, and a stuck void is listed for reconcile only after 10 minutes and settles either way.
begin;
select no_plan();
create schema t130;
create function t130.u(n int) returns uuid language sql as $$select ('00000000-0000-0000-0000-00000000129'||n)::uuid$$;
grant usage on schema t130 to authenticated;
insert into auth.users(id,email) select t130.u(n),'safety'||n||'@example.test' from generate_series(1,2)n;
insert into public.orgs(id,name,slug,country_code) select t130.u(n),'Safety org '||n,'safety-129-'||n,'BN' from generate_series(1,2)n;
insert into public.org_members(org_id,user_id,role) select t130.u(n),t130.u(n),'owner' from generate_series(1,2)n;
update app.billing_config set test_orgs=array[t130.u(1),t130.u(2)];
create function t130.buy(n int,sku text) returns uuid language plpgsql as $$
declare oid uuid;
begin
 oid:=(public.billing_checkout(t130.u(n),t130.u(n),sku,null,null,null,'Buyer Name '||n)->>'orderId')::uuid;
 perform public.billing_attach(oid,oid::text,gen_random_uuid()::text,'/app/#/billing');
 return oid;
end $$;
create function t130.audits(oid uuid) returns int language sql as $$
 select count(*)::int from app.admin_audit_log where action='billing.late_payment' and detail->>'order_id'=oid::text $$;

-- 1. late payment
select set_config('test.late',t130.buy(1,'annual')::text,true);
select public.billing_apply_event(current_setting('test.late')::uuid,'expired',null,null);
select is((select status from public.billing_orders where id=current_setting('test.late')::uuid),'expired','order closed as expired');
select ok(exists(select from public.billing_pending(null) p where p.id=current_setting('test.late')::uuid and p.status='expired' and not p.voiding),
 'a closed order with a provider reference is still in the reconcile queue');
select public.billing_apply_event(current_setting('test.late')::uuid,'paid',50000,'BND');
select is((select status from public.billing_orders where id=current_setting('test.late')::uuid),'expired','a late payment does not reopen or pay the order');
select is((select count(*)::int from public.entitlement_grants where org_id=t130.u(1) and source='payment'),0,'a late payment grants nothing');
select is(t130.audits(current_setting('test.late')::uuid),1,'one operator alert');
select is((select detail->>'minor' from app.admin_audit_log where action='billing.late_payment' and detail->>'order_id'=current_setting('test.late')),'50000','the alert records the amount the provider took');
select public.billing_apply_event(current_setting('test.late')::uuid,'paid',50000,'BND') from generate_series(1,3);
select is(t130.audits(current_setting('test.late')::uuid),1,'replays add no second alert');
select is((select count(*)::int from app.billing_mail where order_id=current_setting('test.late')::uuid and kind='late-operator'),1,'one operator mail queued');
select ok(not exists(select from public.billing_pending(null) p where p.id=current_setting('test.late')::uuid),'a late payment already seen leaves the queue');
select is((select m->>'org' from public.billing_mail(null,null) m where m->>'id'=current_setting('test.late') and m->>'kind'='late-operator'),'Safety org 1','the alert payload names the organisation');
select ok(not exists(select from public.billing_mail(null,null) m where m->>'id'=current_setting('test.late') and m::text like '%Buyer Name%'),'the alert payload does not carry the billing name');
-- failed and cancelled close an order the same way
select set_config('test.gone',t130.buy(2,'annual')::text,true);
select public.billing_apply_event(current_setting('test.gone')::uuid,'cancelled',null,null);
select public.billing_apply_event(current_setting('test.gone')::uuid,'paid',50000,'BND');
select is(t130.audits(current_setting('test.gone')::uuid),1,'a payment for a cancelled order is alerted too');
-- an open order still pays normally and raises no alert
select set_config('test.fresh',t130.buy(1,'annual')::text,true);
select public.billing_apply_event(current_setting('test.fresh')::uuid,'paid',50000,'BND');
select is((select status from public.billing_orders where id=current_setting('test.fresh')::uuid),'paid','an open order is paid as before');
select is(t130.audits(current_setting('test.fresh')::uuid),0,'no alert for a normal payment');
-- closed long ago leaves the queue
select set_config('test.old',t130.buy(2,'annual')::text,true);
select public.billing_apply_event(current_setting('test.old')::uuid,'expired',null,null);
alter table public.billing_orders disable trigger billing_parent;
update public.billing_orders set created_at=now()-interval '4 days' where id=current_setting('test.old')::uuid;
alter table public.billing_orders enable trigger billing_parent;
select ok(not exists(select from public.billing_pending(null) p where p.id=current_setting('test.old')::uuid),'closed over 3 days ago is not re-checked');

-- 2. stuck void
select set_config('test.void',current_setting('test.fresh'),true);
insert into app.billing_voids(order_id,actor,reason) values(current_setting('test.void')::uuid,t130.u(1),'test');
select ok(not exists(select from public.billing_pending(null) p where p.id=current_setting('test.void')::uuid),'a fresh void reservation is left alone');
update app.billing_voids set reserved_at=now()-interval '11 minutes' where order_id=current_setting('test.void')::uuid;
select ok(exists(select from public.billing_pending(null) p where p.id=current_setting('test.void')::uuid and p.voiding),'a reservation older than 10 minutes is listed as voiding');
select public.billing_finish_void(current_setting('test.void')::uuid,false);
select is((select count(*)::int from app.billing_voids where order_id=current_setting('test.void')::uuid),0,'provider still paid: reservation released');
select is((select status from public.billing_orders where id=current_setting('test.void')::uuid),'paid','released void leaves the order paid');
insert into app.billing_voids(order_id,actor,reason,reserved_at) values(current_setting('test.void')::uuid,t130.u(1),'test',now()-interval '11 minutes');
select public.billing_finish_void(current_setting('test.void')::uuid,true);
select is((select status from public.billing_orders where id=current_setting('test.void')::uuid),'refunded','provider not paid: void completed and the order refunded');
select is((select count(*)::int from app.billing_voids where order_id=current_setting('test.void')::uuid),0,'completed void leaves no reservation');
select ok(not exists(select from public.billing_pending(null) p where p.voiding),'nothing left voiding');

-- 3. still service-role only
select ok(not has_function_privilege(r,'public.billing_pending(text)','execute'),r||' cannot read the reconcile queue') from unnest(array['anon','authenticated'])r;
select ok(has_function_privilege('service_role','public.billing_pending(text)','execute'),'the service can');
select ok(not has_function_privilege(r,'public.billing_mail(uuid,text)','execute'),r||' cannot read the mail queue') from unnest(array['anon','authenticated'])r;
select ok(not has_table_privilege(r,'app.billing_voids','select'),r||' cannot read void reservations') from unnest(array['anon','authenticated','service_role'])r;
select * from finish();
rollback;
