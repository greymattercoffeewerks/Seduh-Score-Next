-- Only transaction-local fixtures. No admin switch RPC. 040/041 cover
-- registration_settings and save_registration_settings (unchanged signatures).
begin;
select plan(27);
create schema t113;
grant usage on schema t113 to authenticated;
create function t113.id(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-0113-0000-' || lpad(n::text, 12, '0'))::uuid
$$;
-- Invoker rights: run the real RPC with the caller's membership and grants.
create function t113.save(n integer, opened boolean, deadline timestamptz default null)
returns text language plpgsql as $$
declare h text; d text;
begin
  perform public.save_registration_settings(t113.id(1), t113.id(n), opened, null, deadline, 'none', null, null, null);
  return 'saved';
exception when insufficient_privilege then
  get stacked diagnostics h = pg_exception_hint, d = pg_exception_detail;
  return sqlstate || ':' || h || ':' || d;
end;
$$;
insert into auth.users(id, email) values (t113.id(10),'a@p113.test'),(t113.id(20),'b@p113.test');
insert into orgs(id, name, slug) values (t113.id(1),'March Cup','march-cup'),(t113.id(2),'Other Cup','other-cup');
insert into org_members(org_id, user_id, role) values (t113.id(1),t113.id(10),'owner'),(t113.id(2),t113.id(20),'owner');
insert into events(id,org_id,format,name,is_test)
  select t113.id(n), t113.id(1), 'cup_taster', 'Cup ' || n, false from generate_series(101,106) n;

select ok(app.has_entitlement(t113.id(1),'cup_taster_report',t113.id(101))
      and app.has_entitlement(t113.id(1),'cup_taster_analytics',t113.id(101)), 'report and analytics resolve true while dark');
set local role authenticated;
select set_config('request.jwt.claim.sub',t113.id(10)::text,true);
select is(t113.save(101,false),'saved','dark: create closed');
select is(t113.save(101,true),'saved','dark: open');
select is(t113.save(102,false),'saved','dark: another draft');
select is(t113.save(103,true,now()-interval '1 hour'),'saved','dark: elapsed deadline');
reset role;

update app.entitlement_keys set enforced = true where key in ('registration_page','cup_taster_report','cup_taster_analytics');
-- Resolver coverage only: the browser builds both outputs from shared reads.
select ok(not app.has_entitlement(t113.id(1),'cup_taster_report',t113.id(102))
      and not app.has_entitlement(t113.id(1),'cup_taster_analytics',t113.id(102)), 'Community lacks both when enforced');
set local role service_role;
select lives_ok($$select public.submit_registration('march-cup','00000000-0000-0113-0000-000000000101',
  '{"name":"Example","email":"entry@p113.test","phone":"+6737123456","country":"BN","dob":"1990-01-01"}','[]',true,'')$$,
  'an existing open form still accepts a submission');
reset role;
set local role authenticated;
select is(t113.save(104,false),'42501:entitlement_required:registration_page','Community cannot create closed');
select is(t113.save(104,true),'42501:entitlement_required:registration_page','Community cannot create open');
select is(t113.save(102,true),'42501:entitlement_required:registration_page','Community cannot open a draft');
select is(t113.save(103,true),'42501:entitlement_required:registration_page','removing an elapsed deadline is reopening');
select is(t113.save(101,false),'saved','closing remains possible');
select is(t113.save(101,true),'42501:entitlement_required:registration_page','Community cannot reopen');
select is((select count(*) from registration_settings),3::bigint,'failed creates leave no row');
select set_config('request.jwt.claim.sub',t113.id(20)::text,true);
select is((select count(*) from registration_settings),0::bigint,'another organiser reads no settings');
select is((select count(*) from event_registrations),0::bigint,'another organiser reads no submissions');
select is(t113.save(102,true),'42501::','membership refusal precedes the plan check');
reset role;

insert into entitlement_grants(org_id,event_id,tier,valid_from,valid_until,source)
  values (t113.id(1),t113.id(102),'per_event',now(),now()+interval '5 days','manual');
select ok(app.has_entitlement(t113.id(1),'cup_taster_report',t113.id(102))
      and app.has_entitlement(t113.id(1),'cup_taster_analytics',t113.id(102))
      and not app.has_entitlement(t113.id(1),'cup_taster_analytics',t113.id(101)), 'Per-event covers only the named event');
set local role authenticated;
select set_config('request.jwt.claim.sub',t113.id(10)::text,true);
select is(t113.save(102,true),'saved','Per-event opens the named event');
select is(t113.save(101,true),'42501:entitlement_required:registration_page','another event is still gated');
reset role;


insert into entitlement_grants(org_id,tier,valid_from,valid_until,source)
  values (t113.id(1),'annual',now(),now()+interval '1 year','manual');
select ok(app.has_entitlement(t113.id(1),'cup_taster_report',t113.id(101))
      and app.has_entitlement(t113.id(1),'cup_taster_analytics',t113.id(101)), 'Annual covers both across the organisation');
set local role authenticated;
select is(t113.save(106,true),'saved','Annual can create open');
reset role;

delete from entitlement_grants where org_id=t113.id(1) and tier='annual';
-- Force failures below the real has_entitlement lookup while the key exists.
-- This replacement is local to the test transaction.
create or replace function app.resolved_tier(
  p_org uuid, p_event uuid default null, p_at timestamptz default now(), p_ignore_window boolean default false
) returns text language plpgsql stable security definer set search_path = '' as $$
begin
  if p_event = '00000000-0000-0113-0000-000000000104' then
    raise exception 'bad tier input' using errcode = '22023', hint = 'invalid_tier';
  end if;
  return null;
end;
$$;
set local role authenticated;
select throws_ok($$select t113.save(104,true)$$,'22023','bad tier input','another 22023 error propagates');
select is(t113.save(105,true),'42501:entitlement_required:registration_page','an indeterminate grant cannot authorise a save');
select is((select count(*) from registration_settings where event_id in (t113.id(104),t113.id(105))),
  0::bigint,'lookup failures leave no settings behind');
reset role;

-- Simulate a missing catalogue entry without weakening the membership guard.
delete from app.entitlement_keys where key = 'registration_page';
set local role authenticated;
select is(t113.save(104,true),'saved','missing registration_page entry fails open');
select set_config('request.jwt.claim.sub',t113.id(20)::text,true);
select is(t113.save(105,true),'42501::','missing catalogue does not weaken membership');
reset role;
select * from finish();
rollback;
