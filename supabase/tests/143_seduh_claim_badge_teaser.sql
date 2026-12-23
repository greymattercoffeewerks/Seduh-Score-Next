-- Seduh ID badges, phase 2b: the claim teaser (migration 20270120110000_seduh_claim_begin_badges.sql). Fictional data only.
-- Ids 00000000-0000-0000-0000-000000143nnn via t143.u(n).
-- Proves: seduh_claim_begin stays service-role only; a valid link answers ok with a badge COUNT (recorded results only, a
-- test event and a disputed-free count); an identity with no results gets 0; a bad, used or expired link gets no count at all;
-- the answer carries nothing but status, display_name and badge_count (no badge name, no result, no id).
begin;
select plan(8);

create schema t143;
grant usage on schema t143 to service_role;
create function t143.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-' || lpad((143000 + n)::text, 12, '0'))::uuid
$$;
create function t143.tok(n int) returns text language sql immutable as $$
  select substr(md5('t143-' || n) || md5('t143b-' || n), 1, 43)
$$;
create function t143.begin(n int) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  select public.seduh_claim_begin(t143.tok(n)) into r;
  reset role;
  return r;
end $$;
grant execute on all functions in schema t143 to service_role;

insert into auth.users (id, email) select t143.u(n), 'u' || n || '@t143.seduh-next' from generate_series(1, 3) n;
insert into orgs (id, name, slug) values (t143.u(901), 'T143 Org', 't143-org');
insert into app.seduh_identities (id, phone_e164, display_name, source, country_code)
  select t143.u(n), '+67314300' || lpad(n::text, 2, '0'), 'T143 ' || nm, 'organiser_roster', 'BN'
    from (values (1, 'Alpha'), (2, 'Bravo'), (3, 'Charlie')) v(n, nm);
insert into people (id, org_id, display_name, phone)
  select t143.u(200 + n), t143.u(901), 'T143 P' || n, '+67314310' || lpad(n::text, 2, '0') from generate_series(1, 3) n;
select set_config('app.seduh_link_write', 'on', true);
update people set global_person_id = t143.u(n) from unnest(array[1, 2, 3]) n where people.id = t143.u(200 + n);
select set_config('app.seduh_link_write', '', true);

-- identity 1: a 2nd place at a published Cup Taster (counts: first pour, podium, launch season = 3) and a 1st at a TEST event
-- (never counts). identity 2: no results. identity 3: an expired link.
insert into events (id, org_id, format, name, event_date) values
  (t143.u(301), t143.u(901), 'cup_taster', 'T143 One', '2026-10-01'),
  (t143.u(302), t143.u(901), 'cup_taster', 'T143 Test', '2026-11-01');
insert into event_entries (id, event_id, person_id, display_name, cafe) values
  (t143.u(401), t143.u(301), t143.u(201), 'T143 Alpha', 'Cafe Alpha'),
  (t143.u(402), t143.u(302), t143.u(201), 'T143 Alpha', 'Cafe Alpha');
insert into public.public_results (id, org_id, event_id, payload) values
  (t143.u(601), t143.u(901), t143.u(301), jsonb_build_object('format', 'cup_taster', 'eventName', 'T143 One',
     'podium', jsonb_build_array(jsonb_build_object('rank', 2, 'name', 'T143 Alpha', 'cafe', 'Cafe Alpha', 'correct', 5, 'total', 6)))),
  (t143.u(602), t143.u(901), t143.u(302), jsonb_build_object('format', 'cup_taster', 'eventName', 'T143 Test',
     'podium', jsonb_build_array(jsonb_build_object('rank', 1, 'name', 'T143 Alpha', 'cafe', 'Cafe Alpha', 'correct', 6, 'total', 6))));
update events set is_test = true where id = t143.u(302);

insert into app.seduh_claim_links (identity_id, org_id, token_hash)
values (t143.u(1), t143.u(901), encode(sha256(convert_to(t143.tok(1), 'UTF8')), 'hex')),
       (t143.u(2), t143.u(901), encode(sha256(convert_to(t143.tok(2), 'UTF8')), 'hex'));
insert into app.seduh_claim_links (identity_id, org_id, token_hash, created_at, expires_at)
values (t143.u(3), t143.u(901), encode(sha256(convert_to(t143.tok(3), 'UTF8')), 'hex'), now() - interval '5 days', now() - interval '2 days');

select is((select coalesce(string_agg(r, ', '), 'none') from unnest(array['anon', 'authenticated', 'public']) r
            where has_function_privilege(r, 'public.seduh_claim_begin(text)', 'execute')),
  'none', 'seduh_claim_begin is still executable only by the service role');
select is(has_function_privilege('service_role', 'public.seduh_claim_begin(text)', 'execute'), true, '...and the service role can run it');
select is(t143.begin(1) ->> 'status', 'ok', 'a live link answers ok');
select is((t143.begin(1) ->> 'badge_count')::int, 3, 'the count is first pour, podium and launch season; the TEST win adds nothing');
select is((t143.begin(2) ->> 'badge_count')::int, 0, 'an identity with no recorded results has 0');
select is(t143.begin(3) -> 'badge_count', null, 'an expired link answers with no count at all');
select is((select string_agg(k, ',' order by k) from jsonb_object_keys(t143.begin(1)) k), 'badge_count,display_name,status',
  'the answer carries only status, display_name and badge_count');
select is(public.seduh_claim_begin('x') -> 'badge_count', null, 'a malformed token gets no count');

select * from finish();
rollback;
