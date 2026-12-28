-- Receipt numbers (migration 20270129100000): 0001-27BN. One running sequence per year across countries, test payments on
-- their own TEST- sequence, the country from the organisation (default BN), written once and frozen, never truncated past
-- four digits, and the email payload carries the finished text.
begin;
select no_plan();
create schema t151;
create function t151.u(n int) returns uuid language sql as $$select ('00000000-0000-0000-0000-00000000151'||n)::uuid$$;
insert into auth.users(id,email) select t151.u(n),'ref'||n||'@example.test' from generate_series(1,3)n;
insert into public.orgs(id,name,slug,country_code) values
 (t151.u(1),'Ref org 1','ref-151-1',null),(t151.u(2),'Ref org 2','ref-151-2','MY'),(t151.u(3),'Ref org 3','ref-151-3','ID');
insert into public.org_members(org_id,user_id,role) select t151.u(n),t151.u(n),'owner' from generate_series(1,3)n;
update app.billing_config set test_orgs=array[t151.u(1),t151.u(2),t151.u(3)];
create function t151.pay(n int,live boolean default false) returns uuid language plpgsql as $$
declare oid uuid; o public.billing_orders;
begin
 oid:=(public.billing_checkout(t151.u(n),t151.u(n),'annual',null,null,null,'Buyer '||n)->>'orderId')::uuid;
 perform public.billing_attach(oid,oid::text,gen_random_uuid()::text,'/app/#/billing');
 if live then -- the table still checks is_test; this is the shape a live order will have
  alter table public.billing_orders disable trigger user;
  alter table public.billing_orders drop constraint if exists billing_orders_is_test_check;
  update public.billing_orders set is_test=false where id=oid;
  alter table public.billing_orders enable trigger user;
 end if;
 select * into o from public.billing_orders where id=oid;
 perform public.billing_apply_event(oid,'paid',o.amount_minor,o.currency);
 return oid;
end $$;
create function t151.ref(oid uuid) returns text language sql as $$select receipt_ref from public.billing_orders where id=oid$$;
create function t151.yy() returns text language sql as $$select to_char(now() at time zone 'Asia/Brunei','YY')$$;

select set_config('test.a',t151.pay(1)::text,true);
select set_config('test.b',t151.pay(2)::text,true);
select is(t151.ref(current_setting('test.a')::uuid),'TEST-0001-'||t151.yy()||'BN','a test payment from an organisation with no country: TEST- prefix, default country');
select is(t151.ref(current_setting('test.b')::uuid),'TEST-0002-'||t151.yy()||'MY','the next test number, with the organisation''s own country');
select ok((select receipt_no from public.billing_orders where id=current_setting('test.a')::uuid) is not null,'the internal running number is still issued');
select set_config('test.l1',t151.pay(3,true)::text,true);
select set_config('test.l2',t151.pay(1,true)::text,true);
select is(t151.ref(current_setting('test.l1')::uuid),'0001-'||t151.yy()||'ID','the first real receipt is 0001: test payments did not use it');
select is(t151.ref(current_setting('test.l2')::uuid),'0002-'||t151.yy()||'BN','one sequence for every country');
select is((select count(distinct receipt_ref)::int from public.billing_orders where receipt_ref is not null),4,'no two receipts share a number');
select throws_ok(format($$update public.billing_orders set receipt_ref='0009-99XX' where id=%L$$,current_setting('test.l1')),'23001',null,'a receipt number never changes');
select lives_ok(format($$update public.billing_orders set status='partially_refunded' where id=%L$$,current_setting('test.l1')),'a refund state change leaves the number alone');
select is(t151.ref(current_setting('test.l1')::uuid),'0001-'||t151.yy()||'ID','still the same number after the state change');
select is((select m->>'number' from public.billing_mail(null,null) m where m->>'id'=current_setting('test.l2') and m->>'kind'='paid'),
 '0002-'||t151.yy()||'BN','the email payload carries the finished number');
select is((select detail->>'country_defaulted' from app.admin_audit_log where action='billing.paid' and detail->>'order_id'=current_setting('test.l2')),
 'true','the audit row records that the country was defaulted');
select is((select detail->>'country_defaulted' from app.admin_audit_log where action='billing.paid' and detail->>'order_id'=current_setting('test.l1')),
 'false','and that it was not, when the organisation has one');
-- past four digits nothing is cut off
update app.billing_receipt_seq set last=9999 where test and year=extract(year from now() at time zone 'Asia/Brunei')::int;
select is(t151.ref(t151.pay(2)),'TEST-10000-'||t151.yy()||'MY','five digits are kept whole');
-- each year and each kind has its own sequence row, so a new January starts again at 0001 (the year is part of the key)
select is((select count(*)::int from app.billing_receipt_seq where year=extract(year from now() at time zone 'Asia/Brunei')::int),2,
 'this year has one live and one test sequence');
select throws_ok($$update public.orgs set country_code='bn' where slug='ref-151-1'$$,'23514',null,'a country is two capital letters');
select throws_ok($$update app.billing_config set default_country='B' where singleton$$,'23514',null,'so is the default');
select ok(not has_table_privilege('authenticated','app.billing_receipt_seq','select')
 and has_column_privilege('authenticated','public.billing_orders','receipt_ref','select')
 and not has_column_privilege('authenticated','public.billing_orders','receipt_ref','update'),
 'the sequence has no API grant; members read their receipt number and cannot write it');
select * from finish();
rollback;
