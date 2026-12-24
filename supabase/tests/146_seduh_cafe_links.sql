-- T-ID2.CF1: a person's own café link (migration 20270123100000_seduh_cafe_links.sql). Fictional data only.
-- Proves:
--   * ACL: the three café doors are executable by `authenticated` only; the helpers by no API role; both tables are reachable by no
--     API role (RLS on, no policy).
--   * THE ALLOW-LIST IS THE DATABASE'S: an account that is not in app.seduh_cafe_pilot cannot add a link (42501 `not_available`),
--     sees `available: false`, and shows NO café on the public page even when a row exists for it and its setting is public.
--   * WHO MAY WRITE: only the caller's OWN open account (anon, a login with no account and a CLOSED account: 42501 `no_account`);
--     another person's link is `not_found`, the same answer as a missing id, and is left unchanged.
--   * WHAT IS SHOWN: the public door returns the link only while the account is in the pilot AND vis_cafe_affiliations = 'public'.
--   * TEXT AND LIMITS: trimmed; control and direction-override characters refused; role vocabulary; duplicate name (any case); cap of 10.
--   * the table's shape guards (confirmed needs its proof; the parent is frozen) and the migration's rollback block.
begin;
select plan(39);

create schema t146;
grant usage on schema t146 to anon, authenticated, service_role;
create function t146.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-' || lpad((146000 + n)::text, 12, '0'))::uuid
$$;
create function t146.run(stmt text) returns text language plpgsql as $$
declare v_hint text;
begin
  execute stmt;
  return 'ok';
exception when others then
  get stacked diagnostics v_hint = pg_exception_hint;
  return sqlstate || '/' || case when v_hint ~ '^[a-z_]+$' then v_hint else '' end;
end $$;
create function t146.as_run(n int, stmt text) returns text language plpgsql as $$
declare r text;
begin
  if n = 0 then set local role anon; else perform set_config('request.jwt.claim.sub', t146.u(n)::text, true); set local role authenticated; end if;
  r := t146.run(stmt);
  reset role;
  return r;
end $$;
create function t146.j(n int, q text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform set_config('request.jwt.claim.sub', t146.u(n)::text, true);
  set local role authenticated;
  execute q into r;
  reset role;
  return r;
end $$;
create function t146.pub(h text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role anon;
  select public.public_seduh_profile(h) into r;
  reset role;
  return r;
end $$;
grant execute on all functions in schema t146 to anon, authenticated, service_role;

-- fixtures (as postgres): users 1..4. Accounts: alpha (1, in the pilot), bravo (2, NOT in the pilot), charlie (3, closed). User 4: no account.
insert into auth.users (id, email) select t146.u(n), 'u' || n || '@t146.seduh-next' from generate_series(1, 4) n;
insert into app.seduh_identities (id, phone_e164, display_name, source, country_code)
  select t146.u(n), '+67314600' || lpad(n::text, 2, '0'), 'T146 Person ' || n, 'organiser_roster', 'BN' from generate_series(1, 3) n;
insert into app.seduh_accounts (id, identity_id, user_id, handle, claim_method, adult_attested_at)
  select t146.u(100 + n), t146.u(n), t146.u(n), h, 'organiser_link', now()
    from (values (1, 'alpha-t146'), (2, 'bravo-t146'), (3, 'charlie-t146')) v(n, h);
update app.seduh_accounts set closed_at = now() where id = t146.u(103);
insert into app.seduh_cafe_pilot (account_id) values (t146.u(101));

-- ============ ACL and catalog ============
select ok(not exists (select 1 from unnest(array['public.seduh_my_cafes()', 'public.seduh_add_cafe(text, text)', 'public.seduh_remove_cafe(bigint)']) f
                       where has_function_privilege('anon', f, 'execute') or has_function_privilege('service_role', f, 'execute')
                          or not has_function_privilege('authenticated', f, 'execute')),
  'the three café doors are executable by authenticated only');
select ok(not exists (select 1 from unnest(array['app.seduh_cafe_pilot_account(uuid)', 'app.seduh_cafe_link_json(app.seduh_cafe_links)']) f
                       cross join unnest(array['anon', 'authenticated', 'service_role']) r
                      where has_function_privilege(r, f, 'execute')),
  'the helpers are executable by no API role');
select ok(not exists (select 1 from unnest(array['app.seduh_cafe_links', 'app.seduh_cafe_pilot']) t
                       cross join unnest(array['anon', 'authenticated', 'service_role']) r
                      where has_table_privilege(r, t, 'select,insert,update,delete')),
  'both tables are reachable by no API role');
select is((select count(*)::int from pg_class where oid in ('app.seduh_cafe_links'::regclass, 'app.seduh_cafe_pilot'::regclass) and relrowsecurity), 2, 'RLS is on for both');
select is((select count(*)::int from pg_policies where schemaname = 'app' and tablename in ('seduh_cafe_links', 'seduh_cafe_pilot')), 0, 'and neither has a policy');
select is(t146.as_run(1, $$ select count(*) from app.seduh_cafe_links $$), '42501/', 'a signed-in person cannot read the table directly');
select is(t146.as_run(1, $$ insert into app.seduh_cafe_pilot (account_id) values ('00000000-0000-0000-0000-000000146102') $$), '42501/', 'nor add themselves to the allow-list');

-- ============ who may use the doors ============
select is(t146.as_run(0, $$ select public.seduh_my_cafes() $$), '42501/', 'anon: refused');
select is(t146.as_run(4, $$ select public.seduh_add_cafe('Noice', 'barista') $$), '42501/no_account', 'a login with no account: no_account');
select is(t146.as_run(3, $$ select public.seduh_add_cafe('Noice', 'barista') $$), '42501/no_account', 'a CLOSED account: no_account');
select is(t146.as_run(2, $$ select public.seduh_add_cafe('Noice', 'barista') $$), '42501/not_available', 'an account NOT in the allow-list: not_available');
select is(t146.j(2, $$ select public.seduh_my_cafes() $$), '{"available": false, "links": [], "limit": 10}'::jsonb, 'and it is told available = false, with nothing listed');
select is((select count(*)::int from app.seduh_cafe_links), 0, 'nothing was written by any refused call');

-- ============ the pilot account ============
create temp table t146_a as select t146.j(1, $$ select public.seduh_add_cafe('  Noice ', 'barista') $$) as j;
select is((select j ->> 'cafe_name' from t146_a), 'Noice', 'the name is trimmed');
select is((select j ->> 'status' from t146_a), 'self_reported', 'a new link is self-reported');
select ok(not ((select j from t146_a) ? 'account_id'), 'the reply carries no account id');
select is(t146.j(1, $$ select public.seduh_my_cafes() -> 'available' $$), 'true'::jsonb, 'the pilot account sees available = true');
select is(jsonb_array_length(t146.j(1, $$ select public.seduh_my_cafes() -> 'links' $$)), 1, 'and its one link');
select is(t146.as_run(1, $$ select public.seduh_add_cafe('noice', 'owner') $$), 'P0001/already_linked', 'the same name in another case is refused');
select is(t146.as_run(1, $$ select public.seduh_add_cafe('Other', 'chef') $$), 'P0001/bad_role', 'a role outside the vocabulary is refused');
select is(t146.as_run(1, $$ select public.seduh_add_cafe('   ', 'barista') $$), 'P0001/bad_cafe_name', 'an empty name is refused');
select is(t146.as_run(1, $$ select public.seduh_add_cafe(E'Bad\u202Ename', 'barista') $$), 'P0001/bad_cafe_name', 'a direction override is refused');
select is(t146.as_run(1, $$ select public.seduh_add_cafe(E'Bad\x01name', 'barista') $$), 'P0001/bad_cafe_name', 'a control character is refused');
select is(t146.as_run(1, $$ select public.seduh_add_cafe(repeat('x', 81), 'barista') $$), 'P0001/bad_cafe_name', 'a name over 80 characters is refused');

-- ============ what the public page shows ============
select is(t146.pub('alpha-t146') -> 'cafe_affiliations', '[{"name": "Noice", "role": "barista", "status": "self_reported"}]'::jsonb,
  'the public page lists the link, with name, role and status only');
update app.seduh_profile_settings set vis_cafe_affiliations = 'hidden' where account_id = t146.u(101);
select is(t146.pub('alpha-t146') -> 'cafe_affiliations', '[]'::jsonb, 'hidden setting: an empty list');
update app.seduh_profile_settings set vis_cafe_affiliations = 'public' where account_id = t146.u(101);
delete from app.seduh_cafe_pilot where account_id = t146.u(101);
select is(t146.pub('alpha-t146') -> 'cafe_affiliations', '[]'::jsonb, 'out of the allow-list: the page shows NO café although a row exists and the setting is public');
select is(t146.as_run(1, $$ select public.seduh_add_cafe('Again', 'barista') $$), '42501/not_available', 'and the add door refuses at once');
insert into app.seduh_cafe_pilot (account_id) values (t146.u(101));
-- another account with a row planted by the owner but NOT in the pilot is never shown
insert into app.seduh_cafe_links (account_id, cafe_name, role) values (t146.u(102), 'Planted Cafe', 'owner');
select is(t146.pub('bravo-t146') -> 'cafe_affiliations', '[]'::jsonb, 'a planted row for a non-pilot account is not shown');
select ok(not (t146.pub('alpha-t146') -> 'cafe_affiliations' ->> 0 ~ '"(account_id|id|user_id|identity_id|created_at)"'), 'the café part of the public answer names no id');

-- ============ removal, ownership and the cap ============
select is(t146.as_run(2, format($$ select public.seduh_remove_cafe(%s) $$, (select (j ->> 'id')::bigint from t146_a))), 'P0001/not_found', 'another person cannot remove my link: not_found');
select is((select count(*)::int from app.seduh_cafe_links where account_id = t146.u(101)), 1, 'and it is still there');
select is(t146.as_run(1, format($$ select public.seduh_remove_cafe(%s) $$, (select (j ->> 'id')::bigint from t146_a))), 'ok', 'I can remove my own');
select is(t146.as_run(1, $$ select public.seduh_remove_cafe(999999999) $$), 'P0001/not_found', 'a missing id: not_found (the same answer)');
select is((select string_agg(t146.as_run(1, format($$ select public.seduh_add_cafe('Cafe %s', 'manager') $$, g)), ',') from generate_series(1, 10) g),
  'ok,ok,ok,ok,ok,ok,ok,ok,ok,ok', 'ten links are accepted');
select is(t146.as_run(1, $$ select public.seduh_add_cafe('Cafe 11', 'manager') $$), 'P0001/too_many_cafes', 'the eleventh is refused');

-- ============ shape guards ============
select is(t146.run($$ update app.seduh_cafe_links set account_id = t146.u(102) where cafe_name = 'Cafe 1' $$), '23001/', 'the parent account cannot be changed');
select is(t146.run($$ update app.seduh_cafe_links set status = 'confirmed' where cafe_name = 'Cafe 1' $$), '23514/', 'confirmed needs its proof (who and when)');

-- ============ the migration's rollback block ============
select is(t146.run($$ drop function public.seduh_remove_cafe(bigint); drop function public.seduh_add_cafe(text, text); drop function public.seduh_my_cafes();
  drop function app.seduh_cafe_link_json(app.seduh_cafe_links); drop function app.seduh_cafe_pilot_account(uuid);
  drop table app.seduh_cafe_links; drop table app.seduh_cafe_pilot; $$), 'ok', 'the rollback drops the doors, the helpers and both tables');

select * from finish();
rollback;
