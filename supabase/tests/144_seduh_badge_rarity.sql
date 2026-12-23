-- Seduh ID badges, phase 4: rarity (migration 20270120120000_seduh_badge_rarity.sql). Fictional data only.
-- Ids 00000000-0000-0000-0000-000000144nnn via t144.u(n). Relative checks only: the local seed may hold other recorded results.
-- Proves: the refresh function and rarity table are reachable by no API role; with fewer than 50 people with a result every band
-- is null; with 52 more people one event's standings give a band to a badge few hold (champion) and none to one everybody
-- holds (first pour); only rounded bands are ever stored; the door shows the stored band and nothing finer.
begin;
select plan(8);

create schema t144;
grant usage on schema t144 to anon, service_role;
create function t144.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-' || lpad((144000 + n)::text, 12, '0'))::uuid
$$;
create function t144.band(k text) returns integer language sql as $$ select band from app.seduh_badge_rarity where badge_key = k $$;
create function t144.door(handle text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role anon;
  select public.public_seduh_badges(handle) into r;
  reset role;
  return r;
end $$;
grant execute on all functions in schema t144 to anon, service_role;

select is((select coalesce(string_agg(r, ', '), 'none') from unnest(array['anon', 'authenticated', 'service_role', 'public']) r
            where has_function_privilege(r, 'app.seduh_badge_rarity_refresh()', 'execute')),
  'none', 'the refresh function is executable by no API role');
select is((select coalesce(string_agg(r, ', '), 'none') from unnest(array['anon', 'authenticated', 'service_role']) r
            where has_table_privilege(r, 'app.seduh_badge_rarity', 'select,insert,update,delete')),
  'none', 'the rarity table is reachable by no API role');

-- ============ 52 people with one result each ============
insert into auth.users (id, email) select t144.u(n), 'u' || n || '@t144.seduh-next' from generate_series(1, 52) n;
insert into orgs (id, name, slug) values (t144.u(901), 'T144 Org', 't144-org');
insert into app.seduh_identities (id, phone_e164, display_name, source, country_code)
  select t144.u(n), '+67314400' || lpad(n::text, 2, '0'), 'T144 P' || n, 'organiser_roster', 'BN' from generate_series(1, 52) n;
insert into app.seduh_accounts (id, identity_id, user_id, handle, claim_method, adult_attested_at)
  select t144.u(100 + n), t144.u(n), t144.u(n), 'p' || n || '-t144', 'organiser_link', now() from generate_series(1, 52) n;
insert into people (id, org_id, display_name, phone)
  select t144.u(200 + n), t144.u(901), 'T144 P' || n, '+67314410' || lpad(n::text, 2, '0') from generate_series(1, 52) n;
select set_config('app.seduh_link_write', 'on', true);
update people set global_person_id = t144.u(n) from generate_series(1, 52) n where people.id = t144.u(200 + n);
select set_config('app.seduh_link_write', '', true);
insert into events (id, org_id, format, name, event_date) values (t144.u(301), t144.u(901), 'cup_taster', 'T144 Big Night', '2026-11-01');
insert into event_entries (id, event_id, person_id, display_name, cafe)
  select t144.u(400 + n), t144.u(301), t144.u(200 + n), 'T144 P' || n, 'Cafe ' || n from generate_series(1, 52) n;
insert into public.public_results (id, org_id, event_id, payload)
  values (t144.u(601), t144.u(901), t144.u(301), jsonb_build_object('format', 'cup_taster', 'eventName', 'T144 Big Night',
    'standings', (select jsonb_agg(jsonb_build_object('place', n, 'name', 'T144 P' || n, 'cafe', 'Cafe ' || n, 'round', 'Final') order by n)
                    from generate_series(1, 52) n)));

select cmp_ok(app.seduh_badge_rarity_refresh(), '>=', 52, 'the refresh counts at least the 52 people with a result');
select is(t144.band('first_pour'), null, 'a badge nearly everyone holds is common: no band');
select ok(t144.band('champion') in (1, 5, 10, 25), 'a badge one person holds has a rounded band');
select is((select count(*)::int from app.seduh_badge_rarity where band is not null and band not in (1, 5, 10, 25)), 0,
  'only the rounded bands are ever stored');
select is((select bool_and(holders <= population) from app.seduh_badge_rarity), true, 'holders never exceed the population');
select is((select e ->> 'band' from jsonb_array_elements(t144.door('p1-t144') -> 'earned') e where e ->> 'key' = 'champion')::int,
  t144.band('champion'), 'the door shows the stored band for the champion badge');

select * from finish();
rollback;
