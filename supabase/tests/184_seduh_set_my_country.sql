-- A claimed person sets their OWN country (migration 20270214100000_seduh_set_my_country.sql). Fictional data only.
-- Proves:
--   * ACL: public.seduh_set_my_country is executable by `authenticated` only (not anon, service_role, PUBLIC); SECURITY DEFINER with
--     search_path pinned to the empty string.
--   * WHO MAY WRITE: only the caller's OWN open, attested account on an active identity. Anon, a login with no account, a CLOSED
--     account and an account on a MERGED identity are all refused with the one 42501 `no_account`, and change nothing.
--   * OWN ROW ONLY: the door takes no id; person 1 setting a country never touches person 2's identity.
--   * VALUE: trimmed and upper-cased; empty or null clears it; anything that is not two letters is P0001 `bad_country` and leaves the
--     stored value as it was. Only country_code changes (the name is untouched).
begin;
select plan(20);

create schema t184;
grant usage on schema t184 to anon, authenticated, service_role;
create function t184.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-' || lpad((184000 + n)::text, 12, '0'))::uuid
$$;
create function t184.run(n int, stmt text) returns text language plpgsql as $$
declare v_hint text;
begin
  if n = 0 then set local role anon; else perform set_config('request.jwt.claim.sub', t184.u(n)::text, true); set local role authenticated; end if;
  execute stmt;
  reset role;
  return 'ok';
exception when others then
  reset role;
  get stacked diagnostics v_hint = pg_exception_hint;
  return sqlstate || '/' || case when v_hint ~ '^[a-z_]+$' then v_hint else '' end;
end $$;
grant execute on all functions in schema t184 to anon, authenticated, service_role;

-- users 1..5; 5 has no account. Identities 1..4 (4 is merged into 1's identity... a merge target 9); 3's account is closed.
insert into auth.users (id, email) select t184.u(n), 'u' || n || '@t184.seduh-next' from generate_series(1, 5) n;
insert into app.seduh_identities (id, phone_e164, display_name, source, country_code)
  select t184.u(n), '+67318400' || lpad(n::text, 2, '0'), 'T184 Person ' || n, 'organiser_roster', null from unnest(array[1, 2, 3, 4, 9]) n;
update app.seduh_identities set status = 'merged', merged_into = t184.u(9) where id = t184.u(4);
insert into app.seduh_accounts (id, identity_id, user_id, handle, claim_method, adult_attested_at)
  select t184.u(100 + n), t184.u(n), t184.u(n), h, 'organiser_link', now()
    from (values (1, 'alpha-t184'), (2, 'bravo-t184'), (3, 'charlie-t184'), (4, 'delta-t184')) v(n, h);
update app.seduh_accounts set closed_at = now() where id = t184.u(103);

select is((select has_function_privilege('authenticated', 'public.seduh_set_my_country(text)', 'execute')), true, 'authenticated may run it');
select is((select coalesce(string_agg(r, ', '), 'none') from unnest(array['anon', 'service_role', 'public']) r
            where has_function_privilege(r, 'public.seduh_set_my_country(text)', 'execute')), 'none', '...and neither anon, service_role nor PUBLIC');
select ok((select p.prosecdef and p.proconfig @> array['search_path=""'] from pg_proc p where p.oid = 'public.seduh_set_my_country(text)'::regprocedure),
  'SECURITY DEFINER with search_path pinned');

-- refused callers
select is(t184.run(0, $$ select public.seduh_set_my_country('BN') $$), '42501/', 'anon is refused (no execute privilege)');
select is(t184.run(5, $$ select public.seduh_set_my_country('BN') $$), '42501/no_account', 'a login with no account is refused');
select is(t184.run(3, $$ select public.seduh_set_my_country('BN') $$), '42501/no_account', 'a closed account is refused');
select is(t184.run(4, $$ select public.seduh_set_my_country('BN') $$), '42501/no_account', 'an account on a merged identity is refused');
select is((select count(*)::int from app.seduh_identities where id in (t184.u(3), t184.u(4)) and country_code is not null), 0, 'the refused callers changed nothing');

-- own row, value rules
select is(t184.run(1, $$ select public.seduh_set_my_country('  bn ') $$), 'ok', 'a padded lower-case code is accepted');
select is((select country_code from app.seduh_identities where id = t184.u(1)), 'BN', '...and stored trimmed and upper-cased');
select is((select display_name from app.seduh_identities where id = t184.u(1)), 'T184 Person 1', 'the name is untouched');
select is((select country_code from app.seduh_identities where id = t184.u(2)), null, 'another person is untouched');
select is(t184.run(1, $$ select public.seduh_set_my_country('ID') $$), 'ok', 'it can be changed');
select is((select country_code from app.seduh_identities where id = t184.u(1)), 'ID', '...to the new value');
select is(t184.run(1, $$ select public.seduh_set_my_country('BRN') $$), 'P0001/bad_country', 'three letters are refused');
select is(t184.run(1, $$ select public.seduh_set_my_country('1A') $$), 'P0001/bad_country', 'a digit is refused');
select is(t184.run(1, $$ select public.seduh_set_my_country('B') $$), 'P0001/bad_country', 'one letter is refused');
select is((select country_code from app.seduh_identities where id = t184.u(1)), 'ID', 'a refused value leaves the stored one');
select is(t184.run(1, $$ select public.seduh_set_my_country('') $$), 'ok', 'an empty value clears it');
select is((select country_code from app.seduh_identities where id = t184.u(1)), null, '...to null');

select * from finish();
rollback;
