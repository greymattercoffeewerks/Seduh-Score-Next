-- Seduh ID badges, phase 1 (migration 20270120100000_seduh_badges.sql). Fictional data only.
-- Ids 00000000-0000-0000-0000-000000142nnn via t142.u(n); names start "T142", handles end -t142.
-- Proves:
--   * ACL: public.public_seduh_badges is executable by anon and authenticated (SECURITY DEFINER, empty search_path); the
--     state function and both new tables are reachable by no API role.
--   * EARNED badges come from recorded results only: podium, champion and hat-trick from three podium places; a TEST event, an
--     unpublished event and a disputed result never count; a hidden record shows no result badges.
--   * DERIVED badges: founding number 1 (the owner's) is the Founder, numbers 2 to 25 are Pioneers (never Founder), 26 is neither; a claim at 23:59 Brunei time on 31 Dec 2026 is Class of
--     2026 and a claim one minute later is not.
--   * VISIBILITY: a hidden name, a closed account and an unknown handle all give the same empty answer.
--   * GRANTS: only a 'manual' badge can be granted; a grant shows on the granted shelf.
--   * NOTHING INTERNAL: no uuid and no phone in the door's output.
begin;
select plan(30);

create schema t142;
grant usage on schema t142 to anon, authenticated, service_role;
create function t142.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-' || lpad((142000 + n)::text, 12, '0'))::uuid
$$;
create function t142.door(handle text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role anon;
  select public.public_seduh_badges(handle) into r;
  reset role;
  return r;
end $$;
-- the keys of one section of the door's answer, in the door's order
create function t142.keys(handle text, section text) returns text language sql as $$
  select coalesce(string_agg(e ->> 'key', ', ' order by ord), '')
    from jsonb_array_elements(t142.door(handle) -> section) with ordinality as x(e, ord)
$$;
create function t142.try_grant(ident uuid, k text) returns text language plpgsql as $$
begin
  insert into app.seduh_badge_grants (identity_id, badge_key) values (ident, k);
  return 'ok';
exception when others then
  return sqlstate;
end $$;
grant execute on all functions in schema t142 to anon, authenticated, service_role;

-- ============ fixtures (as postgres) ============
-- identities: 1 alpha (founding 25, three podiums), 2 bravo (founding 26, only a TEST win), 3 charlie (name hidden),
-- 4 delta (recorded results hidden), 5 echo (account closed)
insert into auth.users (id, email) select t142.u(n), 'u' || n || '@t142.seduh-next' from generate_series(1, 7) n;
insert into orgs (id, name, slug) values (t142.u(901), 'T142 Org', 't142-org');
insert into app.seduh_identities (id, phone_e164, display_name, source, country_code)
  select t142.u(n), '+67314200' || lpad(n::text, 2, '0'), 'T142 ' || nm, 'organiser_roster', 'BN'
    from (values (1, 'Alpha'), (2, 'Bravo'), (3, 'Charlie'), (4, 'Delta'), (5, 'Echo'), (6, 'Foxtrot'), (7, 'Golf')) v(n, nm);
-- founding_number and claimed_at are frozen after insert (forbid_parent_change), so they are set here, one distinct number each.
insert into app.seduh_accounts (id, identity_id, user_id, handle, claim_method, adult_attested_at, founding_number, claimed_at)
  select t142.u(100 + n), t142.u(n), t142.u(n), h, 'organiser_link', now(), fn, ca
    from (values (1, 'alpha-t142', 25, timestamptz '2026-12-31 23:59:00+08'),
                 (2, 'bravo-t142', 26, timestamptz '2027-01-01 00:00:00+08'),
                 (3, 'charlie-t142', 500, now()),
                 (4, 'delta-t142', 27, timestamptz '2026-12-30 10:00:00+08'),
                 (5, 'echo-t142', 501, now())) v(n, h, fn, ca);
update app.seduh_accounts set closed_at = now() where id = t142.u(105);
-- 6 foxtrot is Seduh ID #0001, which only the owner switch allows (the trigger in 20261115120000)
select set_config('app.seduh_owner_assignment', 'on', true);
insert into app.seduh_accounts (id, identity_id, user_id, handle, claim_method, adult_attested_at, founding_number, claimed_at)
  values (t142.u(106), t142.u(6), t142.u(6), 'foxtrot-t142', 'organiser_link', now(), 1, timestamptz '2026-11-15 10:00:00+08');
select set_config('app.seduh_owner_assignment', 'off', true);
update app.seduh_profile_settings set vis_identity = 'hidden' where account_id = t142.u(103);
update app.seduh_profile_settings set vis_recorded_results = 'hidden' where account_id = t142.u(104);

insert into people (id, org_id, display_name, phone)
  select t142.u(200 + n), t142.u(901), 'T142 P' || n, '+67314210' || lpad(n::text, 2, '0') from generate_series(1, 5) n;
select set_config('app.seduh_link_write', 'on', true);
update people set global_person_id = t142.u(n) from unnest(array[1, 2, 3, 4, 5]) n where people.id = t142.u(200 + n);
select set_config('app.seduh_link_write', '', true);

-- E1 Cup Taster podium (Alpha 1st, Charlie 2nd, Delta 3rd); E2 Throwdown standings (Alpha 2nd); E3 Cup Taster standings
-- (Alpha 3rd); E4 a TEST Cup Taster (Bravo 1st, published, then flagged); E5 an UNPUBLISHED Cup Taster (Alpha 1st)
insert into events (id, org_id, format, name, event_date) values
  (t142.u(301), t142.u(901), 'cup_taster', 'T142 One', '2026-10-01'),
  (t142.u(302), t142.u(901), 'throwdown', 'T142 Two', '2026-11-27'),
  (t142.u(303), t142.u(901), 'cup_taster', 'T142 Three', '2026-12-04'),
  (t142.u(304), t142.u(901), 'cup_taster', 'T142 Test', '2026-12-11'),
  (t142.u(305), t142.u(901), 'cup_taster', 'T142 Unpublished', '2026-12-18');
insert into event_entries (id, event_id, person_id, display_name, cafe)
  select t142.u(400 + e * 10 + n), t142.u(300 + e), t142.u(200 + n), 'T142 ' || nm, 'Cafe ' || nm
    from (values (1, 'Alpha'), (2, 'Bravo'), (3, 'Charlie'), (4, 'Delta'), (5, 'Echo')) v(n, nm), generate_series(1, 5) e;
create function t142.pod(p int, nm text) returns jsonb language sql immutable as $$
  select jsonb_build_object('rank', p, 'name', 'T142 ' || nm, 'cafe', 'Cafe ' || nm, 'correct', 5, 'total', 6)
$$;
create function t142.stand(p int, nm text) returns jsonb language sql immutable as $$
  select jsonb_build_object('place', p, 'name', 'T142 ' || nm, 'cafe', 'Cafe ' || nm, 'round', 'Final')
$$;
insert into public.public_results (id, org_id, event_id, payload) values
  (t142.u(601), t142.u(901), t142.u(301), jsonb_build_object('format', 'cup_taster', 'eventName', 'T142 One',
     'podium', jsonb_build_array(t142.pod(1, 'Alpha'), t142.pod(2, 'Charlie'), t142.pod(3, 'Delta')))),
  (t142.u(602), t142.u(901), t142.u(302), jsonb_build_object('format', 'throwdown', 'eventName', 'T142 Two',
     'standings', jsonb_build_array(t142.stand(1, 'Echo'), t142.stand(2, 'Alpha')))),
  (t142.u(603), t142.u(901), t142.u(303), jsonb_build_object('format', 'cup_taster', 'eventName', 'T142 Three',
     'standings', jsonb_build_array(t142.stand(1, 'Echo'), t142.stand(2, 'Bravo'), t142.stand(3, 'Alpha')))),
  (t142.u(604), t142.u(901), t142.u(304), jsonb_build_object('format', 'cup_taster', 'eventName', 'T142 Test',
     'podium', jsonb_build_array(t142.pod(1, 'Bravo'))));
update events set is_test = true where id = t142.u(304);

-- Behind the Bar: E6 a real event ENDED by Alpha's login (counts); E7 a TEST event ended by Bravo's login (does not count);
-- E8 a real event ended with no person recorded (counts for nobody); E9 a real event ended by Bravo with NO published results. Foxtrot is an organisation member who ended nothing.
insert into org_members (org_id, user_id, role) values (t142.u(901), t142.u(1), 'organiser'), (t142.u(901), t142.u(6), 'organiser');
insert into events (id, org_id, format, name, event_date, is_test, ended_at, ended_by, ended_via) values
  (t142.u(306), t142.u(901), 'cup_taster', 'T142 Ended By Alpha', '2026-12-20', false, timestamptz '2026-12-20 20:00:00+08', t142.u(1), 'organiser'),
  (t142.u(307), t142.u(901), 'cup_taster', 'T142 Test Ended', '2026-12-21', true, timestamptz '2026-12-21 20:00:00+08', t142.u(2), 'organiser'),
  (t142.u(308), t142.u(901), 'cup_taster', 'T142 Ended No Person', '2026-12-22', false, timestamptz '2026-12-22 20:00:00+08', null, 'concluded'),
  (t142.u(309), t142.u(901), 'cup_taster', 'T142 Ended Empty', '2026-12-23', false, timestamptz '2026-12-23 20:00:00+08', t142.u(2), 'organiser');
-- only E6 and E8 have published results: E9 (ended by Bravo, nothing published) must not count
insert into public.public_results (id, org_id, event_id, payload) values
  (t142.u(606), t142.u(901), t142.u(306), jsonb_build_object('format', 'cup_taster', 'eventName', 'T142 Ended By Alpha')),
  (t142.u(608), t142.u(901), t142.u(308), jsonb_build_object('format', 'cup_taster', 'eventName', 'T142 Ended No Person'));
-- Bravo also has a real 2nd place at E3 (so Bravo has a podium but no win); the TEST win must not make a champion.


-- All-Rounder: Golf (#40) has recorded results in THREE formats: Cup Taster (E11), Throwdown (E12) and Liga Seduh (E13), each a
-- 4th place so no podium badge is involved.
insert into app.seduh_accounts (id, identity_id, user_id, handle, claim_method, adult_attested_at, founding_number, claimed_at)
  values (t142.u(107), t142.u(7), t142.u(7), 'golf-t142', 'organiser_link', now(), 40, timestamptz '2027-01-05 10:00:00+08');
insert into people (id, org_id, display_name, phone) values (t142.u(207), t142.u(901), 'T142 P7', '+6731421007');
select set_config('app.seduh_link_write', 'on', true);
update people set global_person_id = t142.u(7) where id = t142.u(207);
select set_config('app.seduh_link_write', '', true);
insert into events (id, org_id, format, name, event_date) values
  (t142.u(311), t142.u(901), 'cup_taster', 'T142 Golf Cup', '2026-12-10'),
  (t142.u(312), t142.u(901), 'throwdown', 'T142 Golf Throwdown', '2026-12-11'),
  (t142.u(313), t142.u(901), 'liga_seduh', 'T142 Golf Liga', '2026-12-12');
insert into event_entries (id, event_id, person_id, display_name, cafe)
  select t142.u(700 + n), t142.u(310 + n), t142.u(207), 'T142 Golf', 'Cafe Golf' from generate_series(1, 3) n;
insert into public.public_results (id, org_id, event_id, payload) values
  (t142.u(611), t142.u(901), t142.u(311), jsonb_build_object('format', 'cup_taster', 'eventName', 'T142 Golf Cup', 'standings', jsonb_build_array(t142.stand(4, 'Golf')))),
  (t142.u(612), t142.u(901), t142.u(312), jsonb_build_object('format', 'throwdown', 'eventName', 'T142 Golf Throwdown', 'standings', jsonb_build_array(t142.stand(4, 'Golf')))),
  (t142.u(613), t142.u(901), t142.u(313), jsonb_build_object('format', 'liga_seduh', 'eventName', 'T142 Golf Liga', 'standings', jsonb_build_array(t142.stand(4, 'Golf'))));

-- ============ ACL and catalog ============
select is((select count(*)::int from pg_proc p where p.oid = 'public.public_seduh_badges(text)'::regprocedure
            and has_function_privilege('anon', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute')
            and p.prosecdef and p.proconfig @> array['search_path=""']), 1,
  'the badges door: anon and authenticated, SECURITY DEFINER, empty search_path');
select is((select coalesce(string_agg(r, ', '), 'none') from unnest(array['anon', 'authenticated', 'service_role', 'public']) r
            where has_function_privilege(r, 'app.seduh_badge_state(uuid, uuid, boolean)', 'execute')),
  'none', 'app.seduh_badge_state is executable by no API role');
select is((select coalesce(string_agg(r || ':' || t, ', '), 'none')
             from unnest(array['anon', 'authenticated', 'service_role']) r,
                  unnest(array['app.seduh_badge_defs', 'app.seduh_badge_grants']) t
            where has_table_privilege(r, t, 'select,insert,update,delete')),
  'none', 'both badge tables are reachable by no API role');
select is((select count(*)::int from app.seduh_badge_defs where kind = 'earned'), 12, 'the catalogue has 12 earned badges');

-- ============ earned from recorded results ============
select is(t142.keys('alpha-t142', 'earned'), 'first_pour, podium, champion, hat_trick, launch_season, behind_the_bar',
  'Alpha: first pour, podium, champion, hat-trick, launch season (3 podiums, 2026), Behind the Bar (ended a real event); the unpublished event adds nothing, 2 formats is not an all-rounder');
select is(t142.keys('bravo-t142', 'earned'), 'first_pour, podium, launch_season',
  'Bravo: a real 2nd place gives a podium; the TEST win gives no champion');
select is((t142.door('alpha-t142') -> 'progress' -> 'all_rounder' ->> 'have')::int, 2, 'progress: Alpha has played 2 of the 3 formats');
select is(t142.keys('delta-t142', 'earned'), '', 'Delta hides recorded results: no result-based badge is shown');
select is(t142.keys('alpha-t142', 'locked') like '%judges_chair%' and t142.keys('alpha-t142', 'locked') like '%perfect_palate%', true,
  'the badges the feed cannot award yet are listed as locked');
select is((select bool_and(not (e ->> 'awardable')::boolean) from jsonb_array_elements(t142.door('alpha-t142') -> 'locked') e
            where e ->> 'key' in ('judges_chair', 'perfect_palate', 'second_life', 'passport_stamped')), true,
  '...and marked not awardable');
select is(t142.keys('foxtrot-t142', 'earned') like '%behind_the_bar%', false,
  'Behind the Bar: being a member of an organisation is not enough, only ending a real event is');
select is((select e ->> 'earned_on' from jsonb_array_elements(t142.door('alpha-t142') -> 'earned') e where e ->> 'key' = 'behind_the_bar'),
  '2026-12-20', 'Behind the Bar is dated by the event Alpha ended; the test event and the event with no person recorded give it to nobody');
select is((t142.door('alpha-t142') ->> 'earned_total')::int, 12, 'the door reports the size of the earned catalogue');

-- ============ derived badges ============
select is(t142.keys('alpha-t142', 'granted'), 'pioneer, class_of_2026', 'Alpha (#25, claimed 23:59 Brunei on 31 Dec): Pioneer and Class of 2026, and NOT Founder');
select is(t142.keys('foxtrot-t142', 'granted'), 'founder, class_of_2026', 'Foxtrot (#1, the owner''s number): Founder, the only one');
select is((select count(*)::int from jsonb_array_elements(t142.door('alpha-t142') -> 'granted') e where e ->> 'key' = 'founder'), 0, 'a Pioneer never holds Founder');
select is(t142.keys('bravo-t142', 'granted'), '', 'Bravo (#26, claimed 00:00 Brunei on 1 Jan): neither');
select is(t142.keys('delta-t142', 'granted'), 'class_of_2026', 'Delta (#27, claimed in 2026): Class of 2026 only, and it still shows with the record hidden');

-- ============ visibility ============
select is(t142.door('charlie-t142') ->> 'has_badges', 'false', 'a hidden name shows no badges');
select is(t142.door('echo-t142') ->> 'has_badges', 'false', 'a closed account shows none');
select is(t142.door('nobody-t142') = t142.door('charlie-t142'), true, 'an unknown handle gives the same empty answer as a hidden name');

-- ============ grants ============
select is(t142.try_grant(t142.u(1), 'champion'), '23514', 'a derived or earned badge cannot be granted');
select is(t142.try_grant(t142.u(1), 'the_architect'), 'ok', 'a manual badge can be granted');
select is(t142.keys('alpha-t142', 'granted'), 'pioneer, class_of_2026, the_architect', '...and it shows on the granted shelf');

-- ============ disputes and nothing internal ============
insert into app.seduh_result_disputes (account_id, event_id, result_key)
  values (t142.u(101), t142.u(303), app.seduh_result_key(t142.u(303), 'T142 Alpha', 'Cafe Alpha'));
select is(t142.keys('alpha-t142', 'earned'), 'first_pour, podium, champion, launch_season, behind_the_bar',
  'a result Alpha disputes ("This isn''t mine") stops counting: no longer three podiums, no hat-trick');
select is(t142.door('alpha-t142')::text ~ '[0-9a-f]{8}-[0-9a-f]{4}-' or t142.door('alpha-t142')::text like '%+673%', false,
  'the door returns no uuid and no phone number');

-- ============ All-Rounder (Liga is the third format) ============
select is(t142.keys('golf-t142', 'earned'), 'first_pour, all_rounder, launch_season',
  'Golf: recorded results in Cup Taster, Throwdown and Liga Seduh give All-Rounder');
select is((t142.door('golf-t142') -> 'progress' -> 'all_rounder' ->> 'have')::int, 3, 'progress: Golf has played 3 of the 3 formats');
select is((select awardable from app.seduh_badge_defs where badge_key = 'all_rounder'), true,
  'All-Rounder is awardable (migration 20270125100000)');

select is((select prosrc like '%format in (''cup_taster'', ''btc'', ''throwdown'', ''liga_seduh'')%' and prosrc not like '%where format is not null%'
             from pg_proc where oid = 'app.seduh_badge_state(uuid, uuid, boolean)'::regprocedure), true,
  'All-Rounder counts only the four original formats, so a format added later cannot move the goal post');

select * from finish();
rollback;
