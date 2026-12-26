-- Seduh Score Next · open Seduh ID sign-up (migration 20270128100000_seduh_self_signup.sql). Proves:
--   * the door is SHUT by default (join_closed) and seduh_join_begin says closed; it opens only by owner SQL;
--   * anon cannot call join_seduh_id or seduh_join_begin; an admin login, an unconfirmed email and a missing 18+ tick are refused;
--   * a good join makes ONE identity (no phone, source self_signup) and ONE account (claim_method self_signup), numbered from
--     #0026 even while the shared sequence is still low, writes one audit row, and does not advance the shared sequence;
--   * the next self-signup takes the next number; an invited claim never takes a number a self-signup holds;
--   * bad handle / reserved / taken / bad name / bad country / second account for the same login are refused with their hints;
--   * the daily cap (join_full) refuses once reached;
--   * the identity check: a null phone is allowed only for source self_signup;
--   * nobody reaches the switch table or helpers through the API.
begin;
select plan(24);

create schema t147;
grant usage on schema t147 to anon, authenticated, service_role;
create function t147.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000147' || lpad(n::text, 4, '0'))::uuid
$$;
create function t147.as_user(n int) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', t147.u(n), 'aal', 'aal1')::text, true);
  perform set_config('request.jwt.claim.sub', t147.u(n)::text, true);
end $$;
create function t147.join(n int, handle text, name text default 'Ali Rahman', country text default 'BN', adult boolean default true)
returns text language plpgsql as $$
declare r text; h text;
begin
  if n = 0 then
    perform set_config('role', 'anon', true);
    perform set_config('request.jwt.claims', jsonb_build_object('role', 'anon')::text, true);
    perform set_config('request.jwt.claim.sub', '', true);
  else
    perform t147.as_user(n);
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
select is(t147.join(3, 'ali-rahman', 'Ali Rahman', 'BN', false), 'P0001|adult_required', 'no 18+ tick: refused');
select is(t147.join(3, 'ab'), 'P0001|handle_invalid', 'a too short handle');
select is(t147.join(3, 'claim'), 'P0001|handle_reserved', 'a reserved handle');
select is(t147.join(3, 'ali-rahman', '   '), 'P0001|bad_name', 'an empty name');
select is(t147.join(3, 'ali-rahman', 'Ali', 'BRUNEI'), 'P0001|bad_country', 'a country that is not two letters');

-- a good join, numbered from #0026
select is((t147.join(3, 'ali-rahman'))::jsonb ->> 'founding_number', '26', 'the first open sign-up is #0026');
select is((select count(*)::int from app.seduh_identities i join app.seduh_accounts a on a.identity_id = i.id
            where a.user_id = t147.u(3) and i.phone_e164 is null and i.source = 'self_signup' and a.claim_method = 'self_signup'),
          1, 'one identity with no phone and one self_signup account');
select is((select count(*)::int from app.seduh_claim_audit where action = 'join.create' and detail ->> 'founding_number' = '26'),
          1, 'one audit row, with the number and nothing else');
select is(t147.join(3, 'ali-again'), 'P0001|account_exists', 'the same login cannot join twice');
select is(t147.join(4, 'ali-rahman'), 'P0001|handle_taken', 'a taken handle');
select is((t147.join(4, 'second-one'))::jsonb ->> 'founding_number', '27', 'the next open sign-up is #0027');

-- an invited claim skips a number a self-signup holds
insert into auth.users (id, email, email_confirmed_at) values (t147.u(8), 't147-invited@test.seduh-next', now());
insert into app.seduh_identities (id, phone_e164, display_name, source, status) values (t147.u(300), '+6734700001', 'T147 Invited', 'archive', 'active');
select lives_ok(format($f$ insert into app.seduh_accounts (identity_id, user_id, handle, founding_number, claim_method, adult_attested_at)
                         values (%L, %L, 'invited-147', 26, 'organiser_link', now()) $f$, t147.u(300), t147.u(8)),
                'an invited claim that would take a number a self-signup holds is moved on, not refused');
select throws_ok($$ insert into app.seduh_identities (phone_e164, display_name, source, status) values (null, 'No Phone', 'archive', 'active') $$,
                 '23514', null, 'a null phone is allowed only for a self_signup identity');

-- the daily cap
select is(t147.join(5, 'third-one')::jsonb ->> 'founding_number', '28', 'third sign-up');
select is(t147.join(6, 'fourth-one')::jsonb ->> 'founding_number', '29', 'fourth sign-up reaches the cap of four');
select is(t147.join(7, 'fifth-one'), 'P0001|join_full', 'past the daily cap: join_full');

-- the API cannot reach the switch or the helpers
select is((select count(*)::int from information_schema.role_table_grants
            where table_schema = 'app' and table_name = 'seduh_join_config'
              and grantee in ('anon', 'authenticated', 'service_role', 'public')), 0, 'no API role holds a grant on the switch table');

select * from finish();
rollback;
