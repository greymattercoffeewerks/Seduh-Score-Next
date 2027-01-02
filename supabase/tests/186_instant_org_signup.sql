-- Instant Community sign-up (January 2027). Proves: the switch and the daily cap decide, a flagged name or a throwaway email
-- domain falls back to the review queue, a code works once, an existing login is refused, auto-approval only ever attaches
-- the login made for THAT request, and the platform tables and doors are closed to everyone but their intended caller.
begin;
select no_plan();
create schema t186;
grant usage on schema t186 to authenticated, anon, service_role;
create function t186.claim(n int, assurance text default 'aal2') returns void language plpgsql as $$
declare uid uuid := ('00000000-0000-0000-0000-00000000186' || n)::uuid;
begin
  perform set_config('request.jwt.claim.sub', uid::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', uid, 'session_id', uid, 'aal', assurance,
    'amr', jsonb_build_array(jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint)))::text, true);
end $$;
-- the refusal's code AND hint: a generic 42501 is not enough, the owner check raises 42501 too
create function t186.refusal(stmt text) returns text language plpgsql as $$
declare h text;
begin
  execute stmt;
  raise exception 'Unexpected success';
exception when insufficient_privilege then
  get stacked diagnostics h = pg_exception_hint;
  return sqlstate || '|' || coalesce(h, '');
end $$;
grant execute on function t186.refusal(text) to authenticated;
-- one sign-up: a fresh code for the address, then the door
create function t186.join(addr text, oname text, wanted text) returns jsonb language plpgsql as $$
begin
  perform public.signup_code(addr, 'd-' || addr);
  return public.instant_org_signup(jsonb_build_object('email', addr, 'org_name', oname, 'slug', wanted), 'd-' || addr);
end $$;

insert into auth.users(id, email) select ('00000000-0000-0000-0000-00000000186' || n)::uuid, 'admin185-' || n || '@example.test' from generate_series(1, 3) n;
insert into app.platform_admins(user_id) select id from auth.users where email in ('admin185-1@example.test', 'admin185-2@example.test');
insert into auth.sessions(id, user_id, aal) select user_id, user_id, 'aal2' from app.platform_admins where user_id::text like '00000000-0000-0000-0000-00000000186%';
insert into app.org_signup_owner(user_id) values ('00000000-0000-0000-0000-000000001861');
insert into auth.users(id, email) values ('00000000-0000-0000-0000-000000001869', 'taken185@example.test');

-- ======== closed by default, closed to the API ========
select is((select instant from app.org_signup_config), false, 'instant sign-up is OFF until the owner turns it on');
select is((select daily_cap from app.org_signup_config), 20, 'the daily cap starts at 20');
select ok(not has_table_privilege(r, t, 'select,insert,update,delete'), r || ' has no access to ' || t)
  from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['app.org_signup_config', 'app.org_signup_watch']) t;
select ok(not has_function_privilege(r, 'public.instant_org_signup(jsonb,text)', 'execute'), r || ' cannot run instant_org_signup')
  from unnest(array['anon', 'authenticated']) r;
select ok(not has_function_privilege(r, 'public.signup_auto_approve(uuid)', 'execute'), r || ' cannot run signup_auto_approve')
  from unnest(array['anon', 'authenticated']) r;
select ok(has_function_privilege('service_role', 'public.instant_org_signup(jsonb,text)', 'execute')
  and has_function_privilege('service_role', 'public.signup_auto_approve(uuid)', 'execute'), 'the Edge Function (service role) can run both');

set local role service_role;
-- ======== the switch ========
select is((select t186.join('off@example.test', 'Off Cafe', 'off-cafe-186'))->>'reason', 'switch_off', 'switch off: queued for review, not created');
select is((select (t186.join('off2@example.test', 'Off Two', 'off-two-186')->>'auto')::boolean), false, 'and it says so');
reset role;
select is((select auto_approved from app.org_signup_requests where contact_email = 'off@example.test'), false, 'the request row is not marked auto');
select is((select review_flag from app.org_signup_requests where contact_email = 'off@example.test'), 'switch_off', 'and records why');
select is((select plan_interest from app.org_signup_requests where contact_email = 'off@example.test'), 'Community', 'it asks for Community only');
update app.org_signup_config set instant = true;

set local role service_role;
-- ======== on: joins at once ========
select is((select t186.join('ok@example.test', 'Good Cafe', 'good-cafe-186'))->>'auto', 'true', 'switch on: joins at once');
select throws_ok($$select public.instant_org_signup('{"email":"ok@example.test","org_name":"Again","slug":"again-186"}', 'd-ok@example.test')$$,
  'P0001', 'Invalid code', 'a code works once');
select throws_ok($$select t186.join('taken185@example.test', 'Taken Cafe', 'taken-cafe-186')$$, 'P0001', 'Existing login', 'an address that already has a login is refused');
select throws_ok($$select t186.join('dup@example.test', 'Dup', 'good-cafe-186')$$, 'P0001', 'Unavailable', 'an address someone else is waiting on is refused');
select throws_ok($$select t186.join('res@example.test', 'Reserved', 'admin')$$, 'P0001', 'Unavailable', 'a reserved slug is refused');
select throws_ok($$select t186.join('long@example.test', repeat('x', 81), 'long-186')$$, 'P0001', 'Bad name', 'a name over 80 characters is refused');
select throws_ok($$select t186.join('ctl@example.test', E'Bad\x01name', 'ctl-186')$$, 'P0001', 'Bad name', 'a name with a control character is refused');
-- a term of our own, so the whole-word rule is tested against a name the handle watch list cannot know
reset role;
insert into app.org_signup_codes(email, digest, expires_at) values ('stale@example.test', 'd-stale', now() - interval '1 minute');
set local role service_role;
select throws_ok($$select public.instant_org_signup('{"email":"stale@example.test","org_name":"Stale","slug":"stale-186"}', 'd-stale')$$, 'P0001', 'Invalid code', 'an expired code is refused');
select is((select t186.join('brand@example.test', 'ABTC Brunei Chapter', 'abtc-bn-186'))->>'reason', 'brand_name', 'a name that says ABTC waits for review');
reset role;
insert into app.org_signup_watch(kind, term) values ('name', 'zzqx'), ('name', 'zzqx roasters');
set local role service_role;
select is((select t186.join('brand2@example.test', 'The Zzqx Roasters Club', 'club-186'))->>'reason', 'brand_name', 'a watched name, as whole words anywhere in it, waits for review');
select is((select t186.join('notbrand@example.test', 'Azzqxa Coffee', 'azzqxa-186'))->>'auto', 'true', 'but a name that only CONTAINS the letters of a watched word does not');
select is((select t186.join('spam@mailinator.com', 'Spam Cafe', 'spam-cafe-186'))->>'reason', 'email_domain', 'a throwaway email domain waits for review');
reset role;
select is((select count(*)::int from app.org_signup_requests where auto_approved and created_at > now() - interval '24 hours'), 2, 'two joined at once so far');

-- ======== the daily cap ========
reset role;
select throws_ok('update app.org_signup_config set daily_cap = 201', '23514', null, 'a cap above 200 is refused');
select throws_ok('insert into app.org_signup_config(id) values (false)', '23514', null, 'there is only ever one config row');
select is((select count(*)::int from app.org_signup_requests where auto_approved and created_at > now() - interval '24 hours'), 2, 'still two joined at once');
update app.org_signup_config set daily_cap = 2;
set local role service_role;
select is((select t186.join('cap@example.test', 'Cap Cafe', 'cap-cafe-186'))->>'reason', 'daily_cap', 'at the cap the next one waits');
reset role;
update app.org_signup_config set daily_cap = 3;
set local role service_role;
select is((select t186.join('cap2@example.test', 'Cap Two', 'cap-two-186'))->>'auto', 'true', 'one more fits under a raised cap');
reset role;
update app.org_signup_config set daily_cap = 0;
set local role service_role;
select is((select t186.join('zero@example.test', 'Zero Cafe', 'zero-cafe-186'))->>'reason', 'daily_cap', 'a cap of zero stops instant sign-up without touching the switch');
reset role;
update app.org_signup_config set daily_cap = 20;

-- ======== auto-approval only attaches the login made for THIS request ========
select set_config('test.rid', (select id::text from app.org_signup_requests where contact_email = 'ok@example.test'), true);
select set_config('test.offid', (select id::text from app.org_signup_requests where contact_email = 'off@example.test'), true);
set local role service_role;
select throws_ok($$select public.signup_auto_approve(current_setting('test.rid')::uuid)$$, 'P0001', 'Login changed', 'no login yet: nothing is created');
select is((select count(*)::int from public.orgs where slug = 'good-cafe-186'), 0, 'no organisation exists yet');
select throws_ok($$select public.signup_auto_approve(current_setting('test.offid')::uuid)$$,
  'P0001', 'Closed', 'a request that was NOT marked auto can never be auto-approved');
reset role;
insert into auth.users(id, email, email_confirmed_at, raw_app_meta_data)
values ('00000000-0000-0000-0000-000000001868', 'ok@example.test', now(), jsonb_build_object('signup_request', gen_random_uuid()::text));
set local role service_role;
select throws_ok($$select public.signup_auto_approve(current_setting('test.rid')::uuid)$$, 'P0001', 'Login changed', 'a login made for another request is never attached');
reset role;
delete from auth.users where id = '00000000-0000-0000-0000-000000001868';
insert into auth.users(id, email, email_confirmed_at, raw_app_meta_data)
values ('00000000-0000-0000-0000-000000001867', 'ok@example.test', now(), jsonb_build_object('signup_request', current_setting('test.rid')));
set local role service_role;
select is((select public.signup_auto_approve(current_setting('test.rid')::uuid))->>'slug', 'good-cafe-186', 'the right login: the organisation is created');
select throws_ok($$select public.signup_auto_approve(current_setting('test.rid')::uuid)$$, 'P0001', 'Closed', 'and it cannot run twice');
reset role;
select is((select count(*)::int from public.org_members m join public.orgs o on o.id = m.org_id
  where o.slug = 'good-cafe-186' and m.role = 'owner' and m.user_id = '00000000-0000-0000-0000-000000001867'), 1, 'that login is the owner');
select is((select status from app.org_signup_requests where id = current_setting('test.rid')::uuid), 'approved', 'the request is closed');
select is((select count(*)::int from app.admin_audit_log where action = 'signup.auto_approve' and detail = jsonb_build_object('request_id', current_setting('test.rid'))), 1, 'one audit row, ids only');

-- ======== the console: the list, and the pause switch ========
set local role authenticated;
select t186.claim(3);
select is(t186.refusal('select public.admin_signup_recent()'), '42501|admin_required', 'an organiser cannot read the list');
select is(t186.refusal('select public.admin_signup_pause()'), '42501|admin_required', 'an organiser cannot pause');
select t186.claim(2);
select is((select public.admin_signup_recent()->>'used_24h')::int, 3, 'a platform admin sees how many joined in 24 hours');
select is(jsonb_array_length(public.admin_signup_recent()->'rows'), 10, 'and the joined and held requests');
select is((select (public.admin_signup_recent()->'rows'->0) ? 'contact_email'), true, 'with the email');
select is((select (public.admin_signup_recent()->'rows'->0) ? 'contact_name'), false, 'but nothing else about the person');
select is(t186.refusal('select public.admin_signup_pause()'), '42501|signup_owner_required', 'a platform admin who is not the owner cannot pause');
select t186.claim(1, 'aal1');
select is(t186.refusal('select public.admin_signup_pause()'), '42501|admin_mfa_required', 'the owner needs MFA too');
select t186.claim(1);
select lives_ok('select public.admin_signup_pause()', 'the owner can pause');
reset role;
select is((select instant from app.org_signup_config), false, 'the switch is off');
select is((select count(*)::int from app.admin_audit_log where action = 'signup.pause'), 1, 'and the pause is audited');
set local role service_role;
select is((select t186.join('after@example.test', 'After Cafe', 'after-cafe-186'))->>'reason', 'switch_off', 'after a pause, nobody joins at once');

select * from finish();
rollback;
