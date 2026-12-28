-- Seduh Score Next · one email for a Seduh ID and an organisation (migration 20270202100000).
-- Logins: 1 admin and signup owner, 2 a person with an earlier login, 3 already an organiser, 4 unconfirmed, 5 banned.
begin;
select plan(16);
create schema t161;
grant usage on schema t161 to authenticated, service_role;
create function t161.u(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-00000001610' || n)::uuid $$;
create function t161.send(who text, slug text) returns text language plpgsql as $$
declare v_hint text;
begin
  perform public.signup_code(who, 'd');
  perform public.submit_org_signup_request(jsonb_build_object('email', who, 'org_name', 'Demo', 'display_name', 'Demo',
    'slug', slug, 'contact_name', 'Example', 'country', 'BN', 'formats', jsonb_build_array('BTC'), 'plan', 'Community',
    'size', '10', 'events', '2'), 'd');
  return 'ok';
exception when others then
  get stacked diagnostics v_hint = pg_exception_hint;
  return coalesce(v_hint, sqlstate);
end $$;
grant execute on all functions in schema t161 to authenticated, service_role;

insert into auth.users(id, email, email_confirmed_at, encrypted_password)
select t161.u(n), 'p' || n || '@t161.test', case when n = 4 then null else now() end, 'planted'
from generate_series(1, 5) n;
update auth.users set banned_until = now() + interval '1 day' where id = t161.u(5);
insert into app.platform_admins(user_id) values (t161.u(1));
insert into app.org_signup_owner(user_id) values (t161.u(1));
insert into auth.sessions(id, user_id, aal) values (t161.u(1), t161.u(1), 'aal2');
insert into auth.sessions(id, user_id, aal) values (t161.u(2), t161.u(2), 'aal1');
select public.create_org('Other', 'other-161', t161.u(3));

set local role service_role;
select is(t161.send('p1@t161.test', 'a-161'), 'email_taken', 'a platform admin login is refused');
select is(t161.send('p3@t161.test', 'c-161'), 'email_taken', 'a login already in an organisation is refused');
select is(t161.send('p4@t161.test', 'd-161'), 'email_taken', 'an unconfirmed login is refused');
select is(t161.send('p5@t161.test', 'e-161'), 'email_taken', 'a banned login is refused');
select is(t161.send('p2@t161.test', 'b-161'), 'ok', 'a person with an earlier login may ask');
reset role;
select is((select encrypted_password from auth.users where id = t161.u(2)), '', 'asking proves the mailbox, so an earlier password stops at once');
select is((select count(*)::int from auth.sessions where user_id = t161.u(2)), 0, 'and earlier sessions are ended');
select set_config('t161.req', (select id::text from app.org_signup_requests where contact_email = 'p2@t161.test'), true);

select set_config('request.jwt.claim.sub', t161.u(1)::text, true);
select set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', t161.u(1), 'session_id', t161.u(1),
  'aal', 'aal2', 'amr', jsonb_build_array(jsonb_build_object('method', 'totp',
  'timestamp', extract(epoch from now())::bigint)))::text, true);
set local role authenticated;
select is(public.admin_signup_prepare(current_setting('t161.req')::uuid, 'b-161') ->> 'exists', 'true',
  'prepare says the login exists, so no new one is made');
select throws_ok($$select public.admin_signup_request_approve(current_setting('t161.req')::uuid, null, 'Community')$$,
  'P0001', 'Too soon', 'an earlier login is not approved while a token issued before the request could still be alive');
reset role;
update app.org_signup_requests set created_at = now() - interval '2 hours' where id = current_setting('t161.req')::uuid;
set local role authenticated;
select is(public.admin_signup_request_approve(current_setting('t161.req')::uuid, null, 'Community') ->> 'owner_id',
  t161.u(2)::text, 'approval gives the organisation to that login');
reset role;
select is((select role::text from public.org_members where user_id = t161.u(2)), 'owner', 'as its owner');
select is((select encrypted_password from auth.users where id = t161.u(2)), '', 'no password is left at approval');
select is((select count(*)::int from auth.mfa_factors where user_id = t161.u(2)), 0, 'no earlier second factor is left');
select is((select encrypted_password from auth.users where id = t161.u(3)), 'planted', 'nobody else is touched');
select ok(not has_function_privilege('authenticated', 'app.signup_login_attachable(uuid)', 'execute'),
  'the helper is not callable through the API');
select ok(not has_function_privilege('service_role', 'app.signup_login_reclaim(uuid)', 'execute'),
  'nor is the one that ends access');

select * from finish();
rollback;
