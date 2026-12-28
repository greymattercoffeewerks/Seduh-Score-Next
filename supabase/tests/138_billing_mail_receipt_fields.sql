-- Receipt email fields (migration 20270117100000): billing_mail now carries the date paid and, for a per-event order, the
-- event's name; an Annual order carries no event and an unpaid order no date. Everything else in the payload is unchanged.
begin;
select no_plan();
create schema t138;
create function t138.u(n int) returns uuid language sql as $$select ('00000000-0000-0000-0000-00000000138'||n)::uuid$$;
insert into auth.users(id,email) select t138.u(n),'receipt'||n||'@example.test' from generate_series(1,2)n;
insert into public.orgs(id,name,slug,country_code) select t138.u(n),'Receipt org '||n,'receipt-138-'||n,'BN' from generate_series(1,2)n;
insert into public.org_members(org_id,user_id,role) select t138.u(n),t138.u(n),'owner' from generate_series(1,2)n;
insert into public.events(id,org_id,format,name,event_date,is_test) values(t138.u(3),t138.u(1),'cup_taster','Spring Cupping 138',current_date+2,true);
update app.billing_config set test_orgs=array[t138.u(1),t138.u(2)];
create function t138.buy(n int,sku text,ev uuid) returns uuid language plpgsql as $$
declare oid uuid;
begin
 oid:=(public.billing_checkout(t138.u(n),t138.u(n),sku,ev,case when ev is not null then -1 end,null,'Buyer '||n)->>'orderId')::uuid;
 perform public.billing_attach(oid,oid::text,gen_random_uuid()::text,'/app/#/billing');
 return oid;
end $$;

select set_config('test.ev',t138.buy(1,'per_event',t138.u(3))::text,true);
select set_config('test.an',t138.buy(2,'annual',null)::text,true);
select public.billing_apply_event(current_setting('test.ev')::uuid,'paid',(select amount_minor from public.billing_orders where id=current_setting('test.ev')::uuid),(select currency from public.billing_orders where id=current_setting('test.ev')::uuid));
select public.billing_apply_event(current_setting('test.an')::uuid,'paid',(select amount_minor from public.billing_orders where id=current_setting('test.an')::uuid),(select currency from public.billing_orders where id=current_setting('test.an')::uuid));

select is((select m->>'event' from public.billing_mail(null,null) m where m->>'id'=current_setting('test.ev') and m->>'kind'='paid'),
 'Spring Cupping 138','a per-event receipt carries the event name');
select is((select status from public.billing_orders where id=current_setting('test.ev')::uuid),'paid','the per-event order is paid');
select ok((select (m->>'paidAt') is not null from public.billing_mail(null,null) m where m->>'id'=current_setting('test.ev') and m->>'kind'='paid'),
 'the receipt carries the date paid');
select is((select (m->>'paidAt')::timestamptz from public.billing_mail(null,null) m where m->>'id'=current_setting('test.ev') and m->>'kind'='paid'),
 (select paid_at from public.billing_orders where id=current_setting('test.ev')::uuid),'the date paid is the order''s own paid_at');
select ok((select m->'event' = 'null'::jsonb from public.billing_mail(null,null) m where m->>'id'=current_setting('test.an') and m->>'kind'='paid'),
 'an Annual receipt has no event');
select is((select m->>'org' from public.billing_mail(null,null) m where m->>'id'=current_setting('test.ev') and m->>'kind'='paid'),
 'Receipt org 1','the organisation name is still there');
select ok(has_function_privilege('service_role','public.billing_mail(uuid,text)','execute')
 and not has_function_privilege('authenticated','public.billing_mail(uuid,text)','execute')
 and not has_function_privilege('anon','public.billing_mail(uuid,text)','execute'),'billing_mail is still service-role only');
select * from finish();
rollback;
