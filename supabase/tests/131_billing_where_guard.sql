-- Billing paid path under Supabase's safeupdate guard, and a guard that no function in public or app updates or deletes
-- without a WHERE (migration 20270116100000). Calls through the API run with safeupdate loaded (session_preload_libraries on
-- the authenticator role), which refuses an UPDATE or DELETE with no WHERE (SQLSTATE 21000). pgTAP runs without it, so the
-- 22 Dec sandbox payment failed in the cloud while every test passed. This file fails on the 20270112100000 function.
begin;
select no_plan();
create schema t131;
create function t131.u(n int) returns uuid language sql as $$select ('00000000-0000-0000-0000-00000000131'||n)::uuid$$;
grant usage on schema t131 to authenticated;
insert into auth.users(id,email) values (t131.u(1),'guard1@example.test');
insert into public.orgs(id,name,slug,country_code) values (t131.u(1),'Guard org 1','guard-131-1','BN');
insert into public.org_members(org_id,user_id,role) values (t131.u(1),t131.u(1),'owner');
update app.billing_config set test_orgs=array[t131.u(1)] where singleton;

-- 1. Load safeupdate when the local database ships it, so the paid path below runs under the same guard as the cloud.
create function t131.guard() returns boolean language plpgsql as $$
begin
 begin
  execute 'load ''plugins/safeupdate''';
 exception when others then
  execute 'load ''safeupdate''';
 end;
 execute 'set safeupdate.enabled = 1';
 return true;
exception when others then
 return false;
end $$;
select set_config('test.guarded',t131.guard()::text,true);
select diag('safeupdate loaded: '||current_setting('test.guarded')||' (when false the paid-path checks below run unguarded and only the scan in section 3 protects)');
select throws_ok($$update app.billing_config set receipt_counter=receipt_counter$$,'21000',null,
 'the guard refuses an UPDATE with no WHERE')
 where current_setting('test.guarded')='true';

-- 2. The paid path completes: a receipt number is issued and the order is paid.
create function t131.buy() returns uuid language plpgsql as $$
declare oid uuid;
begin
 oid:=(public.billing_checkout(t131.u(1),t131.u(1),'annual',null,null,null,'Buyer Name')->>'orderId')::uuid;
 perform public.billing_attach(oid,oid::text,gen_random_uuid()::text,'/app/#/billing');
 return oid;
end $$;
select set_config('test.order',t131.buy()::text,true);
select lives_ok($$select public.billing_apply_event(current_setting('test.order')::uuid,'paid',50000,'BND')$$,
 'a verified payment is applied under the same guard as the API');
select is((select status from public.billing_orders where id=current_setting('test.order')::uuid),'paid','the order is paid');
select ok((select receipt_no from public.billing_orders where id=current_setting('test.order')::uuid)>=1,'a receipt number was issued');
select is((select count(*)::int from public.entitlement_grants where org_id=t131.u(1) and source='payment'),1,'exactly one grant');

-- 3. No function body in public or app updates or deletes without a WHERE (comments stripped; ON CONFLICT DO UPDATE never matches). A WHERE inside a sub-select counts as the statement's WHERE, a known gap.
select is((
 select coalesce(string_agg(n.nspname||'.'||p.proname||': '||left(regexp_replace(m[1],'\s+',' ','g'),60),E'\n'),'')
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 cross join lateral regexp_matches(regexp_replace(p.prosrc,'--[^\n]*','','g'),
  '(?<![a-z0-9_])((?:update\s+(?:only\s+)?[a-z0-9_."]+(?:\s+(?:as\s+)?[a-z0-9_]+)?\s+set|delete\s+from\s+(?:only\s+)?[a-z0-9_."]+)[^;]*)(?:;|$)','gi') as m
 where n.nspname in ('public','app') and p.prolang in (select oid from pg_language where lanname in ('plpgsql','sql'))
  and m[1] !~* '\mwhere\M'
 ),'','no function updates or deletes without a WHERE (safeupdate refuses them for API callers)');
select * from finish();
rollback;
