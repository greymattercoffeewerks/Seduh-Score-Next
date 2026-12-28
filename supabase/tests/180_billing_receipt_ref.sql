-- Receipt numbers (migration 20270210100000): 0001-27BN. One running sequence per year across countries, test payments on
-- their own TEST- sequence, the country from the organisation (asked once, from a fixed list, checked on the server), written
-- once and frozen, never truncated past four digits, and the email payload carries the finished text.
begin;
select no_plan();
create schema t180;
create function t180.u(n int) returns uuid language sql as $$select ('00000000-0000-0000-0000-00000000180'||n)::uuid$$;
insert into auth.users(id,email) select t180.u(n),'ref'||n||'@example.test' from generate_series(1,4)n;
insert into public.orgs(id,name,slug,country_code) values
 (t180.u(1),'Ref org 1','ref-180-1',null),(t180.u(2),'Ref org 2','ref-180-2','MY'),(t180.u(3),'Ref org 3','ref-180-3','ID'),
 (t180.u(4),'Ref org 4','ref-180-4',null);
insert into public.org_members(org_id,user_id,role) select t180.u(n),t180.u(n),'owner' from generate_series(1,3)n;
-- user 4 belongs to no organisation
update app.billing_config set test_orgs=array[t180.u(1),t180.u(2),t180.u(3),t180.u(4)];
create function t180.pay(n int,live boolean default false) returns uuid language plpgsql as $$
declare oid uuid; o public.billing_orders;
begin
 oid:=(public.billing_checkout(t180.u(n),t180.u(n),'annual',null,null,null,'Buyer '||n)->>'orderId')::uuid;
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
create function t180.ref(oid uuid) returns text language sql as $$select receipt_ref from public.billing_orders where id=oid$$;
create function t180.yy() returns text language sql as $$select to_char(now() at time zone 'Asia/Brunei','YY')$$;

-- the country: asked once, from a list, by an owner or organiser
select throws_ok($$select public.billing_checkout(t180.u(1),t180.u(1),'annual',null,null,null,'Buyer')$$,'P0001',null,
 'a checkout is refused until the organisation has a country');
select throws_ok($$select public.billing_set_country(t180.u(4),t180.u(4),'BN')$$,'42501',null,'a user who belongs to no organisation cannot set it');
select throws_ok($$select public.billing_set_country(t180.u(2),t180.u(1),'BN')$$,'42501',null,'nor can someone from another organisation');
select throws_ok($$select public.billing_set_country(t180.u(1),t180.u(1),'ZZ')$$,'P0001',null,'a code outside the list is refused');
select throws_ok($$select public.billing_set_country(t180.u(1),t180.u(1),'bn')$$,'P0001',null,'so is lower case');
select throws_ok($$select public.billing_set_country(t180.u(1),t180.u(1),null)$$,'P0001',null,'and nothing');
select is((select count(*)::int from app.billing_countries),245,'the list is the app''s 245 countries');
select lives_ok($$select public.billing_set_country(t180.u(1),t180.u(1),'BN')$$,'an owner sets it once');
select lives_ok($$select public.billing_set_country(t180.u(1),t180.u(1),'BN')$$,'setting the same value again is harmless');
select throws_ok($$select public.billing_set_country(t180.u(1),t180.u(1),'MY')$$,'P0001',null,'a different value later is refused: the number carries it for good');
select is((select country_code from public.orgs where id=t180.u(1)),'BN','the organisation holds it');
select is((select count(*)::int from app.admin_audit_log where action='billing.country_set' and target_org_id=t180.u(1)),2,'each accepted call is audited');
select ok(not has_function_privilege('authenticated','public.billing_set_country(uuid,uuid,text)','execute')
 and not has_function_privilege('anon','public.billing_set_country(uuid,uuid,text)','execute')
 and has_function_privilege('service_role','public.billing_set_country(uuid,uuid,text)','execute'),'billing_set_country is service-role only');

select set_config('test.a',t180.pay(1)::text,true);
select set_config('test.b',t180.pay(2)::text,true);
select is(t180.ref(current_setting('test.a')::uuid),'TEST-0001-'||t180.yy()||'BN','a test payment: TEST- prefix, the organisation''s country');
select is(t180.ref(current_setting('test.b')::uuid),'TEST-0002-'||t180.yy()||'MY','the next test number, with that organisation''s country');
select ok((select receipt_no from public.billing_orders where id=current_setting('test.a')::uuid) is not null,'the internal running number is still issued');
select set_config('test.l1',t180.pay(3,true)::text,true);
select set_config('test.l2',t180.pay(1,true)::text,true);
select is(t180.ref(current_setting('test.l1')::uuid),'0001-'||t180.yy()||'ID','the first real receipt is 0001: test payments did not use it');
select is(t180.ref(current_setting('test.l2')::uuid),'0002-'||t180.yy()||'BN','one sequence for every country');
select is((select count(distinct receipt_ref)::int from public.billing_orders where receipt_ref is not null),4,'no two receipts share a number');
select throws_ok(format($$update public.billing_orders set receipt_ref='0009-99XX' where id=%L$$,current_setting('test.l1')),'23001',null,'a receipt number never changes');
select lives_ok(format($$update public.billing_orders set status='partially_refunded' where id=%L$$,current_setting('test.l1')),'a refund state change leaves the number alone');
select is(t180.ref(current_setting('test.l1')::uuid),'0001-'||t180.yy()||'ID','still the same number after the state change');
select is((select m->>'number' from public.billing_mail(null,null) m where m->>'id'=current_setting('test.l2') and m->>'kind'='paid'),
 '0002-'||t180.yy()||'BN','the email payload carries the finished number');
select is((select detail->>'country_defaulted' from app.admin_audit_log where action='billing.paid' and detail->>'order_id'=current_setting('test.l1')),
 'false','the paid audit row says the country was the organisation''s own');
-- last resort: a payment already taken never fails on a missing country (cannot happen through checkout; 'XX' is not a real code)
select set_config('test.x',(public.billing_checkout(t180.u(2),t180.u(2),'annual',null,null,null,'Buyer 2')->>'orderId'),true);
select public.billing_attach(current_setting('test.x')::uuid,'x',gen_random_uuid()::text,'/app/#/billing');
update public.orgs set country_code=null where id=t180.u(2);
select public.billing_apply_event(current_setting('test.x')::uuid,'paid',(select amount_minor from public.billing_orders where id=current_setting('test.x')::uuid),
 (select currency from public.billing_orders where id=current_setting('test.x')::uuid));
select is(t180.ref(current_setting('test.x')::uuid),'TEST-0003-'||t180.yy()||'XX','no country at payment time: the placeholder, not a failure');
select is((select detail->>'country_defaulted' from app.admin_audit_log where action='billing.paid' and detail->>'order_id'=current_setting('test.x')),
 'true','and the audit row records it');
update public.orgs set country_code='MY' where id=t180.u(2);
-- past four digits nothing is cut off
update app.billing_receipt_seq set last=9999 where test and year=extract(year from now() at time zone 'Asia/Brunei')::int;
select is(t180.ref(t180.pay(2)),'TEST-10000-'||t180.yy()||'MY','five digits are kept whole');
-- each year and each kind has its own sequence row, so a new January starts again at 0001 (the year is part of the key)
select is((select count(*)::int from app.billing_receipt_seq where year=extract(year from now() at time zone 'Asia/Brunei')::int),2,
 'this year has one live and one test sequence');
select throws_ok($$update public.orgs set country_code='bn' where slug='ref-180-1'$$,'23514',null,'a country is two capital letters');
select ok(not has_table_privilege('authenticated','app.billing_receipt_seq','select')
 and not has_table_privilege('authenticated','app.billing_countries','select')
 and has_column_privilege('authenticated','public.billing_orders','receipt_ref','select')
 and not has_column_privilege('authenticated','public.billing_orders','receipt_ref','update'),
 'the sequence and the country list have no API grant; members read their receipt number and cannot write it');
select * from finish();
rollback;
