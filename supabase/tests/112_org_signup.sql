-- Platform queue: no table access even for the service role. Real gate, owner and transaction checks.
begin;
select no_plan();
create schema t112;
grant usage on schema t112 to authenticated,anon;
create function t112.claim(n int, assurance text default 'aal2') returns void language plpgsql as $$
declare uid uuid:=('00000000-0000-0000-0000-00000000112'||n)::uuid;
begin
 perform set_config('request.jwt.claim.sub',uid::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',uid,'session_id',uid,'aal',assurance,
   'amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',extract(epoch from now())::bigint)))::text,true);
end $$;
create view t112.calls as select * from (values
 ('approve',$$select public.admin_signup_request_approve(current_setting('test.signup')::uuid,null,'Community')$$),
 ('reject',$$select public.admin_signup_request_reject(current_setting('test.signup')::uuid,null)$$),
 ('prepare',$$select public.admin_signup_prepare(current_setting('test.signup')::uuid,'demo-112')$$)
) as calls(label,stmt);
grant select on t112.calls to authenticated;
-- A generic 42501 is insufficient: the owner check alone also raises 42501.
-- Roll back unexpected success so one missing gate cannot mask the next one.
create function t112.refusal(stmt text) returns text language plpgsql as $$
declare h text;
begin
  execute stmt;
  raise exception 'Unexpected success';
exception when insufficient_privilege then
  get stacked diagnostics h = pg_exception_hint;
  return sqlstate||'|'||coalesce(h,'');
end $$;
insert into auth.users(id,email) select ('00000000-0000-0000-0000-00000000112'||n)::uuid,'signup'||n||'@example.test' from generate_series(1,3)n;
insert into app.platform_admins(user_id) select id from auth.users where email in ('signup1@example.test','signup2@example.test');
insert into auth.sessions(id,user_id,aal) select user_id,user_id,'aal2' from app.platform_admins where user_id::text like '00000000-0000-0000-0000-00000000112%';
insert into app.org_signup_owner(user_id) values('00000000-0000-0000-0000-000000001121');
select public.create_org('Other','other-112','00000000-0000-0000-0000-000000001123');
select ok(not has_table_privilege(r,'app.org_signup_requests','select,insert,update,delete'),r||' no grants')
 from unnest(array['anon','authenticated','service_role'])r;
set local role service_role;
select is(public.org_slug_available('admin')->>'hint','slug_reserved','reserved');
select is(public.org_slug_available('other-112')->>'hint','slug_taken','taken');
select ok(public.signup_allow('example',1) and not public.signup_allow('example',1),'rate limit');
select public.signup_code('owner@example.test','fake');
select throws_ok($$select public.submit_org_signup_request('{"email":"owner@example.test"}','wrong')$$,'P0001','Invalid code','cannot skip verification');
select public.submit_org_signup_request('{"email":"Owner@example.test","org_name":"Demo","display_name":"Demo","slug":"demo-112","contact_name":"Example","country":"BN","formats":["BTC"],"plan":"Annual","size":"10","events":"2"}','fake');
select public.signup_code('owner@example.test','fake2');
select throws_ok($$select public.submit_org_signup_request('{"email":"owner@example.test"}','fake2')$$,'P0001','Pending request','one pending per email');
reset role;
select set_config('test.signup',(select id::text from app.org_signup_requests where contact_email='owner@example.test'),true);
insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data) values(gen_random_uuid(),'owner@example.test',now(),jsonb_build_object('signup_request',current_setting('test.signup')));
set local role anon;
select throws_ok('select * from app.org_signup_requests','42501',null,'anon cannot read');
select throws_ok('delete from app.org_signup_requests','42501',null,'anon cannot write');
set local role authenticated;
select throws_ok('select * from app.org_signup_requests','42501',null,'signed-in stranger cannot read');
select throws_ok('delete from app.org_signup_requests','42501',null,'signed-in stranger cannot write');
select t112.claim(3);
select throws_ok('select * from app.org_signup_requests','42501',null,'organiser cannot read');
select throws_ok('update app.org_signup_requests set status=''withdrawn''','42501',null,'organiser cannot write');
select throws_ok('select public.admin_signup_requests_list(null)','42501',null,'organiser cannot list');
select is(t112.refusal(stmt),'42501|admin_required',label||' requires platform admin')
from t112.calls;
select t112.claim(1,'aal1');
select is(t112.refusal(stmt),'42501|admin_mfa_required',label||' requires MFA even for designated owner')
from t112.calls;
select t112.claim(2);
select throws_ok($$select public.admin_signup_prepare(current_setting('test.signup')::uuid,'demo-112')$$,'42501','Owner required','other admin cannot create login');
select throws_ok($$select public.admin_signup_request_reject(current_setting('test.signup')::uuid,null)$$,'42501','Owner required','other admin cannot reject');
select throws_ok($$select public.admin_signup_request_approve(current_setting('test.signup')::uuid,null,'Community')$$,'42501','Owner required','other admin cannot approve');
select t112.claim(1);
select throws_ok($$select public.admin_signup_request_approve(current_setting('test.signup')::uuid,null,'Annual')$$,'P0001','Community only','interest cannot grant a plan');
select throws_ok($$select public.admin_signup_request_approve(current_setting('test.signup')::uuid,'other-112','Community')$$,'23505',null,'slug race');
select is(public.admin_signup_requests_list('pending')->0->>'contact_email','owner@example.test','still pending');
select is(public.admin_signup_request_approve(current_setting('test.signup')::uuid,null,'Community')->>'slug','demo-112','approve');
select throws_ok($$select public.admin_signup_request_approve(current_setting('test.signup')::uuid,null,'Community')$$,'P0001','Closed','double approve');
reset role;
select is((select count(*) from app.admin_audit_log where action='signup.approve' and detail=jsonb_build_object('request_id',current_setting('test.signup'))),1::bigint,'one ids-only audit');
select is((select count(*) from public.org_members m join app.org_signup_requests r on r.org_id=m.org_id where r.id=current_setting('test.signup')::uuid and m.role='owner'),1::bigint,'owner provisioned');
insert into app.org_signup_requests(org_name,display_name,slug_wanted,contact_email,contact_name,country,format_interest,plan_interest,events_per_year,size_band,expires_at)
values ('Past','Past','past-112','past@example.test','Demo','BN','{BTC}','Community',2,'10',now()-interval '1 minute');
set local role authenticated;
select is(public.admin_signup_requests_list('expired')->0->>'contact_email','past@example.test','expired requests leave the queue');
reset role;
-- Only the unused, service-marked login may be removed. The other fixtures
-- model an unrelated account, a login that has signed in, and an attached member.
insert into app.org_signup_requests(id,org_name,display_name,slug_wanted,contact_email,contact_name,country,format_interest,plan_interest,events_per_year,size_band)
select ('00000000-0000-0000-0000-00000000114'||n)::uuid,'Demo','Demo','cleanup-'||n,'cleanup'||n||'@example.test','Demo','BN','{BTC}','Community',2,'10'
from generate_series(1,4)n;
insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data,last_sign_in_at)
select ('00000000-0000-0000-0000-00000000115'||n)::uuid,'cleanup'||n||'@example.test',now(),
 jsonb_build_object('signup_request','00000000-0000-0000-0000-00000000114'||case when n=2 then 1 else n end),
 case when n=3 then now() end from generate_series(1,4)n;
insert into public.org_members(org_id,user_id,role)
select id,'00000000-0000-0000-0000-000000001154','organiser' from public.orgs where slug='other-112';
set local role authenticated;
select is(public.admin_signup_request_reject(('00000000-0000-0000-0000-00000000114'||n)::uuid,null),
 'cleanup'||n||'@example.test','reject request '||n) from generate_series(1,4)n;
reset role;
select is((select string_agg(email,',' order by email) from auth.users where id::text like '00000000-0000-0000-0000-00000000115%'),
 'cleanup2@example.test,cleanup3@example.test,cleanup4@example.test','reject removes only the orphan for its own request');
select * from finish();
rollback;
