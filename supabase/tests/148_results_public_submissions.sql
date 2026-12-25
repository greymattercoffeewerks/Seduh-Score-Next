-- Seduh Score Next · the open "send your results" page (migration 20270127100000_results_public_submissions).
-- Proves the door shape, not the owner's screen (the Edge Function tests and the console tests cover that):
--   * the two new app tables are closed to every API role (RLS on, no policy, no table privilege) and anon, signed-in people and
--     the service role cannot read them: a non-member reads zero rows because there is nothing to read through the API;
--   * submit_results_public is the service role's alone (never anon, never a signed-in login), the two admin doors are
--     signed-in only, and every helper in app is closed to the API;
--   * an anonymous caller is refused every door, and a signed-in login that is not a platform admin is refused both admin doors
--     with the standard admin_required hint, so approving cannot be reached without the platform-admin gate.
begin;
select plan(20);

select is(
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'app' and c.relname in ('results_public_submissions', 'results_public_settings') and c.relrowsecurity),
  2::bigint, 'both new tables have row level security on');
select is(
  (select count(*) from pg_policy p join pg_class c on c.oid = p.polrelid
    where c.relname in ('results_public_submissions', 'results_public_settings')),
  0::bigint, 'and no policy, so no API role can read or write them');
select is(
  (select count(*) from (values ('anon'), ('authenticated'), ('service_role')) r(role),
          (values ('app.results_public_submissions'), ('app.results_public_settings')) t(name)
    where has_table_privilege(r.role, t.name, 'select,insert,update,delete')),
  0::bigint, 'anon, signed-in and service roles hold no privilege on either table');
select is(
  (select count(*) from (values ('anon'), ('authenticated')) r(role)
    where has_function_privilege(r.role, 'public.submit_results_public(jsonb,text,text)', 'execute')),
  0::bigint, 'submit_results_public cannot be called by anon or a signed-in login');
select ok(has_function_privilege('service_role', 'public.submit_results_public(jsonb,text,text)', 'execute'),
  'only the Edge Function (service role) can call submit_results_public');
select is(
  (select count(*) from (values
      ('public.admin_list_results_public(text)'),
      ('public.admin_review_results_public(uuid,text,text,text,text)')) f(name)
    where has_function_privilege('anon', f.name, 'execute') or has_function_privilege('service_role', f.name, 'execute')),
  0::bigint, 'the two admin doors are closed to anon and the service role');
select ok(
  has_function_privilege('authenticated', 'public.admin_list_results_public(text)', 'execute')
  and has_function_privilege('authenticated', 'public.admin_review_results_public(uuid,text,text,text,text)', 'execute'),
  'and open to signed-in logins, where the platform-admin and owner gates decide');
select is(
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app' and p.proname in ('results_public_purge', 'results_public_event', 'results_public_rebuild_placings')
      and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
        or has_function_privilege('service_role', p.oid, 'execute'))),
  0::bigint, 'the purge and the two validators in app are closed to every API role');

-- anonymous
set local role anon;
select throws_ok($$select public.admin_list_results_public('pending')$$, '42501', null, 'anon cannot list sent-in results');
select throws_ok($$select public.submit_results_public('{}'::jsonb, 'x', 'y')$$, '42501', null, 'anon cannot submit through the database');
select throws_ok($$select * from app.results_public_submissions$$, '42501', null, 'anon cannot read the table');
reset role;

-- a signed-in login that is not a platform admin
select set_config('request.jwt.claims',
  jsonb_build_object('role', 'authenticated', 'sub', '00000000-0000-0000-0000-000000147001', 'aal', 'aal2')::text, true);
set local role authenticated;
select throws_ok($$select public.admin_list_results_public('pending')$$, '42501', null, 'a login that is not a platform admin cannot list');
select throws_ok(
  $$select public.admin_review_results_public('00000000-0000-0000-0000-000000147002'::uuid, 'approve', null, 'known_to_me', '2026-12-24 03:00:00+00')$$,
  '42501', null, 'and cannot approve');
select throws_ok($$select * from app.results_public_submissions$$, '42501', null, 'a signed-in login cannot read the table');
reset role;
-- the optional link: https only, 12 to 300 characters. (A regex repeat count above 255 was refused by Postgres on every link; these
-- send real links through the real door, as the Edge Function does.)
create function pg_temp.send(p_email text, p_proof text) returns uuid language plpgsql as $$
begin
  insert into app.org_signup_codes (email, digest, expires_at) values ('results:' || p_email, 'd148', now() + interval '10 minutes')
    on conflict (email) do update set digest = 'd148', expires_at = excluded.expires_at;
  return public.submit_results_public(jsonb_build_object(
    'email', p_email, 'sender_name', 'Sam Sender', 'organiser_name', 'Sample Collective', 'proof_url', p_proof,
    'consent', true,
    'event', jsonb_build_object('name', 'Sample Cup ' || p_email),
    'placings', jsonb_build_array(jsonb_build_object('place', 1, 'name', 'Siti'))), 'd148', 'fp148');
end $$;
select lives_ok($$select pg_temp.send('a148@example.test', 'https://example.com/results-post')$$, 'a normal link is accepted');
select lives_ok($$select pg_temp.send('b148@example.test', 'https://example.com/' || repeat('a', 280))$$, 'a link of exactly 300 characters is accepted');
select throws_ok($$select pg_temp.send('c148@example.test', 'https://example.com/' || repeat('a', 281))$$, '22023', null, 'a link of 301 characters is refused');
select throws_ok($$select pg_temp.send('d148@example.test', 'http://example.com/results-post')$$, '22023', null, 'a plain http link is refused');
select throws_ok($$select pg_temp.send('e148@example.test', 'https://example.com/has space')$$, '22023', null, 'a link with a space is refused');
select is((select max(char_length(proof_url)) from app.results_public_submissions), 300, 'the stored link keeps all 300 characters');
select * from finish();
rollback;
