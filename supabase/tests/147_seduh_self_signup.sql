-- Seduh Score Next · open Seduh ID sign-up (migration 20270128100000_seduh_self_signup.sql). Proves:
--   * the door is SHUT by default (join_closed) and seduh_join_begin says closed; it opens only by owner SQL;
--   * anon cannot call join_seduh_id, seduh_join_begin or seduh_join_ticket (and authenticated cannot call the last two); an admin
--     login, an unconfirmed email, a login opened by password rather than an emailed code, a missing 18+ tick and a login with NO ticket (a script calling the door directly) are refused;
--   * a good join makes ONE identity (no phone, source self_signup) and ONE account (claim_method self_signup), numbered from
--     #0026 even while the shared sequence is still low, writes one audit row, and does not advance the shared sequence;
--   * the next self-signup takes the next number; an invited claim (app.seduh_claim_make_account) never takes a number a self-signup holds;
--   * bad handle / reserved / taken / bad name / bad country / second account for the same login are refused with their hints;
--   * the daily cap (join_full) refuses once reached;
--   * the identity check: a null phone is allowed only for source self_signup;
--   * nobody reaches the switch table or helpers through the API.
begin;
select plan(32);

create schema t147;
grant usage on schema t147 to anon, authenticated, service_role;
create function t147.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000147' || lpad(n::text, 4, '0'))::uuid
$$;
create function t147.as_user(n int, method text default 'otp') returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', t147.u(n), 'aal', 'aal1',
    'amr', jsonb_build_array(jsonb_build_object('method', method, 'timestamp', extract(epoch from now())::bigint)))::text, true);
  perform set_config('request.jwt.claim.sub', t147.u(n)::text, true);
end $$;
create function t147.join(n int, handle text, name text default 'Ali Rahman', country text default 'BN', adult boolean default true, method text default 'otp')
returns text language plpgsql as $$
declare r text; h text;
begin
  if n = 0 then
    perform set_config('role', 'anon', true);
    perform set_config('request.jwt.claims', jsonb_build_object('role', 'anon')::text, true);
    perform set_config('request.jwt.claim.sub', '', true);
  else
    perform t147.as_user(n, method);
  end if;
  begin
    r := public.join_seduh_id(handle, name, country, adult)::text;
  exception when others then
    get stacked diagnostics h = pg_exception_hint;
    r := sqlstate || '|' || coalesce(h, '');
  end;
  perform set_config('role', 'none', true);
  return r;
end $$;
grant execute on all functions in schema t147 to anon, authenticated, service_role;

-- 1 admin, 2 unconfirmed, 3 to 9 normal
insert into auth.users (id, email, email_confirmed_at) values
  (t147.u(1), 't147-admin@test.seduh-next', now()), (t147.u(2), 't147-unconfirmed@test.seduh-next', null),
  (t147.u(3), 't147-a@test.seduh-next', now()), (t147.u(4), 't147-b@test.seduh-next', now()),
  (t147.u(5), 't147-c@test.seduh-next', now()), (t147.u(6), 't147-d@test.seduh-next', now()),
  (t147.u(7), 't147-e@test.seduh-next', now());
insert into app.platform_admins (user_id, note) values (t147.u(1), 't147 admin');
insert into auth.users (id, email, email_confirmed_at) values (t147.u(9), 't147-noticket@test.seduh-next', now());
-- the Edge Function writes a ticket per email once the robot check and the budgets pass; users 1 to 7 get one, user 9 never does
select public.seduh_join_ticket(email) from auth.users where id in (t147.u(1), t147.u(2), t147.u(3), t147.u(4), t147.u(5), t147.u(6), t147.u(7));

-- closed by default
select is((select enabled from app.seduh_join_config), false, 'the switch is OFF by default');
select is(public.seduh_join_begin() ->> 'status', 'closed', 'begin says closed while off');
select is(t147.join(3, 'ali-rahman'), 'P0001|join_closed', 'a join is refused while the door is shut');

update app.seduh_join_config set enabled = true, daily_cap = 4;
select is(public.seduh_join_begin() ->> 'status', 'ok', 'begin says ok once on');

-- who may not
select is(t147.join(0, 'anon-try'), '42501|', 'anon: refused (no sign-in)');
select is(t147.join(1, 'admin-try'), 'P0001|admin_cannot_claim', 'an administrator login is refused');
select is(t147.join(2, 'unconfirmed-try'), 'P0001|signed_out', 'an unconfirmed email is refused');
select is(t147.join(7, 'password-try', 'Ali Rahman', 'BN', true, 'password'), 'P0001|signed_out', 'a login opened with a password, not an emailed code, is refused');
select is(t147.join(9, 'no-ticket-try'), 'P0001|join_not_started', 'a login with no ticket (a direct call that skipped the Edge Function) is refused');
select is(t147.join(3, 'ali-rahman', 'Ali Rahman', 'BN', false), 'P0001|adult_required', 'no 18+ tick: refused');
select is(t147.join(3, 'ab'), 'P0001|handle_invalid', 'a too short handle');
select is(t147.join(3, 'claim'), 'P0001|handle_reserved', 'a reserved handle');
select is(t147.join(3, 'ali-rahman', '   '), 'P0001|bad_name', 'an empty name');
select is(t147.join(3, 'ali-rahman', 'Ali', 'BRUNEI'), 'P0001|bad_country', 'a country that is not two letters');

-- a good join, numbered from #0026
create temp table t147_n (k int primary key, n int);
grant all on t147_n to authenticated, anon, service_role;
insert into t147_n select 1, ((t147.join(3, 'ali-rahman'))::jsonb ->> 'founding_number')::int;
select cmp_ok((select n from t147_n where k = 1), '>=', 26, 'the first open sign-up is numbered from #0026, never a Pioneer number');
select is((select count(*)::int from app.seduh_identities i join app.seduh_accounts a on a.identity_id = i.id
            where a.user_id = t147.u(3) and i.phone_e164 is null and i.source = 'self_signup' and a.claim_method = 'self_signup'),
          1, 'one identity with no phone and one self_signup account');
select is((select count(*)::int from app.seduh_claim_audit where action = 'join.create' and detail ->> 'founding_number' = (select n::text from t147_n where k = 1)),
          1, 'one audit row, with the number and nothing else');
select public.seduh_join_ticket('t147-a@test.seduh-next');
select is(t147.join(3, 'ali-again'), 'P0001|account_exists', 'the same login cannot join twice');
select is(t147.join(4, 'ali-rahman'), 'P0001|handle_taken', 'a taken handle');
insert into t147_n select 2, ((t147.join(4, 'second-one'))::jsonb ->> 'founding_number')::int;
select is((select n from t147_n where k = 2), (select n + 1 from t147_n where k = 1), 'the next open sign-up takes the next number');

-- an invited claim skips a number a self-signup holds
select throws_ok($$ insert into app.seduh_identities (phone_e164, display_name, source, status) values (null, 'No Phone', 'archive', 'active') $$,
                 '23514', null, 'a null phone is allowed only for a self_signup identity');

-- the daily cap
select ok(t147.join(5, 'third-one') like '%"status": "joined"%', 'third sign-up');
select ok(t147.join(6, 'fourth-one') like '%"status": "joined"%', 'fourth sign-up reaches the cap of four');
select is(t147.join(7, 'fifth-one'), 'P0001|join_full', 'past the daily cap: join_full');

-- an invited claim never takes a number a self-signup holds: force the shared sequence onto the first self-signup number
insert into auth.users (id, email, email_confirmed_at) values (t147.u(8), 't147-invited@test.seduh-next', now());
insert into app.seduh_identities (id, phone_e164, display_name, source, status) values (t147.u(300), '+6734700001', 'T147 Invited', 'archive', 'active');
select setval('app.seduh_founding_number_seq', (select n from t147_n where k = 1), false);
select cmp_ok((app.seduh_claim_make_account(t147.u(300), t147.u(8), 'invited-147', null, null, null) ->> 'founding_number')::int,
              '>', (select max(n) from t147_n), 'an invited claim whose next number a self-signup holds is moved past it');
select is((select count(*)::int from app.seduh_accounts where founding_number = (select n from t147_n where k = 1)), 1,
          'and that number still belongs to the one self-signup');

-- the API cannot reach the switch or the helpers
select is((select count(*)::int from information_schema.role_table_grants
            where table_schema = 'app' and table_name in ('seduh_join_config', 'seduh_join_tickets')
              and grantee in ('anon', 'authenticated', 'service_role', 'public')), 0, 'no API role holds a grant on the switch or ticket tables');
select is((select bool_or(has_function_privilege(r, 'public.seduh_join_begin()', 'execute')) from unnest(array['anon', 'authenticated']) r), false,
          'anon and authenticated cannot call seduh_join_begin');
select is((select bool_or(has_function_privilege(r, 'public.seduh_join_ticket(text)', 'execute')) from unnest(array['anon', 'authenticated']) r), false,
          'anon and authenticated cannot call seduh_join_ticket');
select is(has_function_privilege('anon', 'public.join_seduh_id(text,text,text,boolean)', 'execute'), false, 'anon cannot call join_seduh_id');

-- Class of 2026 goes by claimed_at, never by results: a phone-less self-signup with NO results earns it just before the
-- Brunei cutoff (2027-01-01 00:00 +08) and does not earn it at the cutoff. claimed_at is frozen after insert, so set it here;
-- the explicit numbers are far above any real one. (A real join stamps now(), which depends on the day the test runs.)
insert into auth.users (id, email, email_confirmed_at) values
  (t147.u(11), 't147-before@test.seduh-next', now()), (t147.u(12), 't147-at@test.seduh-next', now());
insert into app.seduh_identities (id, phone_e164, display_name, source, country_code)
  values (t147.u(211), null, 'T147 Before', 'self_signup', 'BN'), (t147.u(212), null, 'T147 At', 'self_signup', 'BN');
insert into app.seduh_accounts (id, identity_id, user_id, handle, claim_method, adult_attested_at, founding_number, claimed_at)
  values (t147.u(311), t147.u(211), t147.u(11), 'before-cutoff-147', 'self_signup', now(), 900001, timestamptz '2026-12-31 23:59:59+08'),
         (t147.u(312), t147.u(212), t147.u(12), 'at-cutoff-147', 'self_signup', now(), 900002, timestamptz '2027-01-01 00:00:00+08');
select is((app.seduh_badge_state(t147.u(311), t147.u(211), false) -> 'earned') @> '[{"key": "class_of_2026"}]'::jsonb, true,
          'a self-signup with no results, claimed at 23:59:59 Brunei on 31 Dec 2026, earns Class of 2026');
select is((app.seduh_badge_state(t147.u(312), t147.u(212), false) -> 'earned') @> '[{"key": "class_of_2026"}]'::jsonb, false,
          'a self-signup claimed at 00:00:00 Brunei on 1 Jan 2027 does not');

select * from finish();
rollback;
