-- Seduh ID claim links for sent-in results (migration 20270128100000_results_public_claims.sql). Fictional data only.
-- Proves:
--   * ACL: the claims table is closed to every API role; make_claims is the service role's alone; results_claim_list is open to
--     anon; seduh_claim_result is signed-in only.
--   * LINKS: make_claims refuses a result that is not approved, returns one 64-hex secret, stores only hashes, and a claimed
--     placing is never replaced on a second call; the links page shows what is already public and never a token or hash.
--   * CLAIM: only a signed-in person with an open Seduh ID; a wrong, used, expired or foreign token is refused with its own hint;
--     the claim writes an ORGANISER-REPORTED entry to the caller's own record only; a second claim by the same account on the
--     same result is refused; the same claim again is idempotent; nobody is matched by name.
--   * THE ENTRY IS PROTECTED: seduh_update_entry refuses it (not_editable) while an ordinary entry still updates; the person may
--     still delete it; the public profile shows provenance organiser_reported only while their setting is public.
begin;
select plan(38);

create schema t149;
grant usage on schema t149 to anon, authenticated, service_role;
create function t149.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-' || lpad((149000 + n)::text, 12, '0'))::uuid
$$;
create function t149.run(stmt text) returns text language plpgsql as $$
declare v_hint text;
begin
  execute stmt;
  return 'ok';
exception when others then
  get stacked diagnostics v_hint = pg_exception_hint;
  return sqlstate || '/' || case when v_hint ~ '^[a-z_]+$' then v_hint else '' end;
end $$;
create function t149.as_run(n int, stmt text) returns text language plpgsql as $$
declare r text;
begin
  if n = 0 then set local role anon; else perform set_config('request.jwt.claim.sub', t149.u(n)::text, true); set local role authenticated; end if;
  r := t149.run(stmt);
  reset role;
  return r;
end $$;
create function t149.j(n int, q text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  if n = 0 then set local role anon; else perform set_config('request.jwt.claim.sub', t149.u(n)::text, true); set local role authenticated; end if;
  execute q into r;
  reset role;
  return r;
end $$;
create function t149.svc(q text) returns text language plpgsql as $$
declare r text;
begin
  set local role service_role;
  execute q into r;
  reset role;
  return r;
end $$;
create function t149.tok(secret text, i int) returns text language sql immutable as $$
  select encode(sha256(convert_to(secret || ':' || i::text, 'UTF8')), 'hex')
$$;
grant execute on all functions in schema t149 to anon, authenticated, service_role;

-- fixtures (as postgres): users 1..3. Accounts: alpha (1) and bravo (2) are open; user 3 has no account.
insert into auth.users (id, email) select t149.u(n), 'u' || n || '@t149.seduh-next' from generate_series(1, 3) n;
insert into app.seduh_identities (id, phone_e164, display_name, source, country_code)
  select t149.u(n), '+67314900' || lpad(n::text, 2, '0'), 'T149 Person ' || n, 'organiser_roster', 'BN' from generate_series(1, 2) n;
insert into app.seduh_accounts (id, identity_id, user_id, handle, claim_method, adult_attested_at)
  select t149.u(100 + n), t149.u(n), t149.u(n), h, 'organiser_link', now()
    from (values (1, 'alpha-t149'), (2, 'bravo-t149')) v(n, h);

-- two sent-in results: one approved (3 placings), one still pending
insert into app.results_public_submissions
  (id, status, sender_name, sender_email, organiser_name, event_name, event_date, city, competition_name, placings, consent_at,
   email_verified_at, source_fp, reviewed_at, event_id)
values (t149.u(900), 'approved', 'Sender One', 'sender1@t149.example', 'Org One', 'Sample Cup 2026', date '2026-11-14', 'Kota Kinabalu',
        'Sample Cup', '[{"place":1,"name":"Ali One","team":null,"country":null},{"place":2,"name":"Bea Two","team":null,"country":null},{"place":13,"name":"Cy Three","team":null,"country":null}]'::jsonb,
        now(), now(), 'fp', now(), t149.u(950));
insert into app.results_public_submissions
  (id, status, sender_name, sender_email, organiser_name, event_name, placings, consent_at, email_verified_at, source_fp)
values (t149.u(901), 'pending', 'Sender Two', 'sender2@t149.example', 'Org Two', 'Pending Cup',
        '[{"place":1,"name":"Dee Four","team":null,"country":null}]'::jsonb, now(), now(), 'fp');

insert into app.results_public_submissions
  (id, status, sender_name, sender_email, organiser_name, event_name, city, competition_name, placings, consent_at, email_verified_at,
   source_fp, reviewed_at, event_id)
values (t149.u(902), 'approved', 'Sender Three', 'sender3@t149.example', 'Org Three', 'Kopi Cup ' || chr(8205) || 'x', 'Bandar ' || chr(8203),
        repeat('a', 119) || ' ' || repeat('b', 30),
        '[{"place":1,"name":"Eli Five","team":null,"country":null}]'::jsonb, now(), now(), 'fp', now(), t149.u(951));

-- ============ ACL and catalog ============
select ok(not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r where has_table_privilege(r, 'app.results_public_claims', 'select,insert,update,delete'))
          and (select relrowsecurity from pg_class where oid = 'app.results_public_claims'::regclass)
          and not exists (select 1 from pg_policy where polrelid = 'app.results_public_claims'::regclass),
  'the claims table is closed to every API role (RLS on, no policy, no privilege)');
select ok(has_function_privilege('service_role', 'public.results_public_make_claims(uuid)', 'execute')
          and not has_function_privilege('anon', 'public.results_public_make_claims(uuid)', 'execute')
          and not has_function_privilege('authenticated', 'public.results_public_make_claims(uuid)', 'execute'),
  'make_claims is the service role''s alone');
select ok(has_function_privilege('anon', 'public.results_claim_list(text)', 'execute')
          and has_function_privilege('authenticated', 'public.results_claim_list(text)', 'execute')
          and not has_function_privilege('service_role', 'public.results_claim_list(text)', 'execute'),
  'the links page door is open to anon and signed-in people');
select ok(has_function_privilege('authenticated', 'public.seduh_claim_result(text)', 'execute')
          and not has_function_privilege('anon', 'public.seduh_claim_result(text)', 'execute')
          and not has_function_privilege('service_role', 'public.seduh_claim_result(text)', 'execute'),
  'the claim door is signed-in only');

-- ============ making the links ============
select is(t149.run($$select t149.svc($q$select public.results_public_make_claims('00000000-0000-0000-0000-000000149901'::uuid)$q$)$$),
  'P0001/not_approved', 'a result that is not approved gets no links');
create temp table t149_secret as
  select t149.svc($q$select public.results_public_make_claims('00000000-0000-0000-0000-000000149900'::uuid)$q$) as s;
grant select on t149_secret to anon, authenticated, service_role;
select ok((select s ~ '^[0-9a-f]{64}$' from t149_secret), 'an approved result gets one 64-hex secret');
select is((select count(*) from app.results_public_claims where submission_id = t149.u(900)), 3::bigint, 'one claim per placing');
select ok(not exists (select 1 from app.results_public_claims c, t149_secret x
                       where c.token_hash = x.s or c.links_hash = x.s or c.token_hash = t149.tok(x.s, c.idx)),
  'no stored value is the secret or a token (only hashes)');
select ok(exists (select 1 from app.results_public_claims c, t149_secret x
                   where c.idx = 1 and c.token_hash = encode(sha256(convert_to(t149.tok(x.s, 1), 'UTF8')), 'hex')),
  'each token is derived from the secret and the position, so the sender''s page can re-derive it');

-- ============ the links page ============
select is((t149.j(0, format($$select public.results_claim_list(%L)$$, (select s from t149_secret))) -> 'event_name') #>> '{}', 'Sample Cup 2026',
  'the links page shows the event');
select is(jsonb_array_length(t149.j(0, format($$select public.results_claim_list(%L)$$, (select s from t149_secret))) -> 'placings'), 3,
  'and every placing');
select ok(not (t149.j(0, format($$select public.results_claim_list(%L)$$, (select s from t149_secret)))::text ~* 'token|hash|account|sender|email'),
  'and never a token, hash, account or email');
select is(t149.as_run(0, $$select public.results_claim_list(repeat('0', 64))$$), 'P0001/links_invalid', 'a wrong secret is one answer');
select is(t149.as_run(0, $$select public.results_claim_list('not-hex')$$), 'P0001/links_invalid', 'a malformed secret is the same answer');

-- ============ the claim ============
select is(t149.as_run(0, format($$select public.seduh_claim_result(%L)$$, t149.tok((select s from t149_secret), 0))), '42501/',
  'anon cannot claim (no execute privilege)');
select is(t149.as_run(3, format($$select public.seduh_claim_result(%L)$$, t149.tok((select s from t149_secret), 0))), '42501/no_account',
  'a login without a Seduh ID cannot claim (phase B is separate)');
select is(t149.as_run(1, $$select public.seduh_claim_result(repeat('a', 64))$$), 'P0001/link_invalid', 'an unknown token is refused');
select is(t149.as_run(1, $$select public.seduh_claim_result('short')$$), 'P0001/link_invalid', 'a malformed token is refused');

select is((t149.j(1, format($$select public.seduh_claim_result(%L)$$, t149.tok((select s from t149_secret), 0))) -> 'entry' ->> 'provenance'),
  'organiser_reported', 'alpha claims placing 1: the entry is organiser-reported');
select is((select competition_name || '|' || placement || '|' || result_text || '|' || year || '|' || source from app.seduh_self_reported_entries where account_id = t149.u(101)),
  'Sample Cup|1|1st place|2026|organiser_reported', 'with the event, place and year of the result');
select is(t149.as_run(2, format($$select public.seduh_claim_result(%L)$$, t149.tok((select s from t149_secret), 0))), 'P0001/link_used',
  'another person cannot use alpha''s used link');
select is((t149.j(1, format($$select public.seduh_claim_result(%L)$$, t149.tok((select s from t149_secret), 0))) ->> 'already'), 'true',
  'alpha repeating the same claim changes nothing');
select is((select count(*) from app.seduh_self_reported_entries where account_id = t149.u(101)), 1::bigint, 'still one entry');
select is(t149.as_run(1, format($$select public.seduh_claim_result(%L)$$, t149.tok((select s from t149_secret), 1))), 'P0001/already_claimed_here',
  'one person cannot take a second placing from the same result');
select is(t149.j(2, format($$select public.seduh_claim_result(%L)$$, t149.tok((select s from t149_secret), 2))) -> 'entry' ->> 'result_text', '13th place',
  'bravo claims placing 13 and the ordinal is right');
update app.results_public_claims set expires_at = now() - interval '1 day' where submission_id = t149.u(900) and idx = 1;
select is(t149.as_run(2, format($$select public.seduh_claim_result(%L)$$, t149.tok((select s from t149_secret), 1))), 'P0001/link_expired',
  'an expired link is refused');

-- ============ the entry is protected ============
select is(t149.as_run(1, format($$select public.seduh_update_entry(%s, 2026, 'Edited', 'competed')$$, (select id from app.seduh_self_reported_entries where account_id = t149.u(101)))),
  'P0001/not_editable', 'the person cannot edit an organiser-reported entry');
select is(t149.j(1, $$select public.seduh_add_entry(2025, 'My own', 'competed')$$) -> 'provenance' #>> '{}', 'self_reported', 'an ordinary entry stays self-reported');
select is(t149.j(1, format($$select public.seduh_update_entry(%s, 2025, 'My own edited', 'competed')$$,
  (select id from app.seduh_self_reported_entries where account_id = t149.u(101) and source = 'self_reported'))) ->> 'competition_name', 'My own edited',
  'and still updates');
-- the public profile: shown only while the setting is public, labelled organiser_reported
update app.seduh_profile_settings set vis_identity = 'public', vis_self_reported_results = 'hidden' where account_id = t149.u(101);
select ok(not (t149.j(0, $$select public.public_seduh_profile('alpha-t149')$$)::text like '%organiser_reported%'), 'hidden while the setting is hidden');
update app.seduh_profile_settings set vis_identity = 'public', vis_self_reported_results = 'public' where account_id = t149.u(101);
select ok(t149.j(0, $$select public.public_seduh_profile('alpha-t149')$$)::text like '%"provenance": "organiser_reported"%', 'shown with provenance organiser_reported when public');

-- ============ the person may delete it ============
select is(t149.as_run(1, format($$select public.seduh_delete_entry(%s)$$,
  (select id from app.seduh_self_reported_entries where account_id = t149.u(101) and source = 'organiser_reported'))),
  'ok', 'alpha deletes the organiser-reported entry');
select is((select count(*) from app.results_public_claims where submission_id = t149.u(900) and claimed_account_id = t149.u(101) and entry_id is null), 1::bigint,
  'after deleting, the claim stays used and cannot be taken again');

-- ============ text the submission allows but the entry table would refuse ============
create temp table t149_s2 as
  select t149.svc($q$select public.results_public_make_claims('00000000-0000-0000-0000-000000149902'::uuid)$q$) as s;
grant select on t149_s2 to anon, authenticated, service_role;
select is(t149.j(2, format($$select public.seduh_claim_result(%L)$$, t149.tok((select s from t149_s2), 0))) -> 'entry' ->> 'competition_name',
  repeat('a', 119), 'a name with a zero-width joiner or a space left at the cut is cleaned, so the claim does not fail');
select is((select location from app.seduh_self_reported_entries where claim_id = (select id from app.results_public_claims where submission_id = t149.u(902))),
  'Bandar', 'and so is the city');

-- ============ re-making links, and the frozen columns ============
create temp table t149_s3 as
  select t149.svc($q$select public.results_public_make_claims('00000000-0000-0000-0000-000000149900'::uuid)$q$) as s;
select is((select s from t149_s3), null, 'links are not re-made once any placing is claimed (the secret cannot be shown again)');
select is(t149.run($$update app.results_public_claims set token_hash = repeat('0', 64) where submission_id = '00000000-0000-0000-0000-000000149900'$$),
  '23001/', 'a token hash cannot be rewritten (parent freeze)');
update app.results_public_submissions set status = 'rejected', reviewed_at = now(), event_id = null where id = t149.u(902);
select is(t149.as_run(1, format($$select public.seduh_claim_result(%L)$$, t149.tok((select s from t149_s2), 0))), 'P0001/result_unavailable',
  'a claim on a result that is no longer approved is refused');

select * from finish();
rollback;
