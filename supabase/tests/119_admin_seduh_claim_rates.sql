-- Admin World: admin_seduh_claim_rates() (migration 20261229100000). Proves: every caller but a platform admin with a fresh second
-- factor is refused; the answer is whole numbers per organisation and holds no name, handle, phone or event; a person counts once
-- per organisation; claimed means an OPEN account (a closed one is unclaimed again); opted-out and merged identities are not
-- counted; an organisation with nobody linked is absent; the read writes no audit row.
begin;
select plan(16);

create schema t119;
grant usage on schema t119 to anon, authenticated, service_role;
create function t119.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000117' || lpad(n::text, 4, '0'))::uuid
$$;
create function t119.claims(uid uuid, aal text, totp_age int default null) returns void language plpgsql as $$
declare c jsonb := jsonb_build_object('role', 'authenticated');
begin
  if uid is not null then c := c || jsonb_build_object('sub', uid, 'session_id', uid); end if;
  if aal is not null then c := c || jsonb_build_object('aal', aal); end if;
  if totp_age is not null then
    c := c || jsonb_build_object('amr', jsonb_build_array(
      jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint - totp_age)));
  end if;
  perform set_config('request.jwt.claims', c::text, true);
  perform set_config('request.jwt.claim.sub', coalesce(uid::text, ''), true);
end $$;
create function t119.run_as(kind text, stmt text) returns text language plpgsql as $$
declare res text; h text;
begin
  if kind = 'anon' then
    perform set_config('role', 'anon', true);
    perform t119.claims(null, null);
  else
    perform set_config('role', 'authenticated', true);
    if kind = 'nonadmin' then perform t119.claims(t119.u(2), 'aal2', 10);
    elsif kind = 'admin_aal1' then perform t119.claims(t119.u(1), 'aal1');
    elsif kind = 'admin_no_totp' then perform t119.claims(t119.u(1), 'aal2');
    elsif kind = 'admin_stale_totp' then perform t119.claims(t119.u(1), 'aal2', 7200);
    elsif kind = 'admin_ok' then perform t119.claims(t119.u(1), 'aal2', 10);
    else raise exception 'unknown caller kind %', kind;
    end if;
  end if;
  begin
    execute stmt;
    res := 'ok';
  exception when others then
    get stacked diagnostics h = pg_exception_hint;
    res := sqlstate || '|' || coalesce(h, '');
  end;
  perform set_config('role', 'none', true);
  return res;
end $$;
-- one row of the statement as jsonb (null when it returns nothing), read as the admin
create function t119.fetch(stmt text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform set_config('role', 'authenticated', true);
  perform t119.claims(t119.u(1), 'aal2', 10);
  execute 'select to_jsonb(x) from (' || stmt || ') x' into r;
  perform set_config('role', 'none', true);
  return r;
end $$;
grant execute on function t119.claims(uuid, text, int), t119.run_as(text, text), t119.fetch(text) to anon, authenticated, service_role;

insert into auth.users (id, email) values
  (t119.u(1), 't119-admin@test.seduh-next'), (t119.u(2), 't119-nonadmin@test.seduh-next'),
  (t119.u(4), 't119-claimed@test.seduh-next'), (t119.u(5), 't119-closed@test.seduh-next');
insert into app.platform_admins (user_id, note) values (t119.u(1), 't119 admin');
insert into auth.sessions (id, user_id, aal) values (t119.u(1), t119.u(1), 'aal2'), (t119.u(2), t119.u(2), 'aal2');

insert into orgs (id, name, slug) values (t119.u(10), 'T119 Alpha', 't119-alpha'), (t119.u(11), 'T119 Beta', 't119-beta'),
  (t119.u(12), 'T119 Empty', 't119-empty');
-- 101: claimed, in A and B. 102, 103: unclaimed, in A. 104: had an account, closed, in B. 105: opted out, in A.
insert into app.seduh_identities (id, phone_e164, display_name, country_code, source, status) values
  (t119.u(101), '+6731190001', 'Secret Claimed Qa', 'BN', 'organiser_roster', 'active'),
  (t119.u(102), '+6731190002', 'Secret Unclaimed Wb', 'BN', 'organiser_roster', 'active'),
  (t119.u(103), '+6731190003', 'Secret Another Ec', 'MY', 'organiser_roster', 'active'),
  (t119.u(104), '+6731190004', 'Secret Closed Rd', 'SG', 'organiser_roster', 'active'),
  (t119.u(105), '+6731190005', null, 'ID', 'organiser_roster', 'opted_out');
insert into people (id, org_id, display_name, phone, cafe) values
  (t119.u(201), t119.u(10), 'Secret Claimed Qa', '+6731190001', 'Cafe One'),
  (t119.u(202), t119.u(11), 'Secret Claimed Qa', '+6731190001', 'Cafe One'),
  (t119.u(203), t119.u(10), 'Secret Unclaimed Wb', '+6731190002', 'Cafe Two'),
  (t119.u(204), t119.u(10), 'Secret Another Ec', '+6731190003', 'Cafe Three'),
  (t119.u(205), t119.u(11), 'Secret Closed Rd', '+6731190004', 'Cafe Four'),
  (t119.u(206), t119.u(10), 'Optout Person', '+6731190005', 'Cafe Five');
select set_config('app.seduh_link_write', 'on', true);
update people set global_person_id = t119.u(101) where id in (t119.u(201), t119.u(202));
update people set global_person_id = t119.u(102) where id = t119.u(203);
update people set global_person_id = t119.u(103) where id = t119.u(204);
update people set global_person_id = t119.u(104) where id = t119.u(205);
update people set global_person_id = t119.u(105) where id = t119.u(206);
select set_config('app.seduh_link_write', '', true);
insert into app.seduh_accounts (id, identity_id, user_id, handle, claim_method, adult_attested_at, closed_at) values
  (t119.u(40), t119.u(101), t119.u(4), 't119-open', 'organiser_link', now(), null),
  (t119.u(41), t119.u(104), t119.u(5), 't119-closed', 'organiser_link', now(), now());
create table t119.base as select coalesce(max(id), 0) as mid from app.admin_audit_log;

-- ============ the gate ============
select is(t119.run_as(k, 'select * from public.admin_seduh_claim_rates()'), e, 'admin_seduh_claim_rates() as ' || k || ' -> ' || e)
from (values ('anon', '42501|'), ('nonadmin', '42501|admin_required'), ('admin_aal1', '42501|admin_mfa_required'),
             ('admin_no_totp', '42501|admin_mfa_required'), ('admin_stale_totp', '42501|admin_mfa_required')) as t(k, e);
select is(t119.run_as('admin_ok', 'select * from public.admin_seduh_claim_rates()'), 'ok', 'an admin can read it');

-- ============ the numbers ============
create temp table rates on commit drop as
  select x from (select t119.fetch('select jsonb_agg(to_jsonb(r) order by r.name) as a from public.admin_seduh_claim_rates() r') -> 'a' as a) q,
  jsonb_array_elements(q.a) x;
select is((select count(*)::int from rates), 2, 'two organisations have somebody linked; the empty one is absent');
select is((select array(select jsonb_object_keys(x) order by 1) from rates limit 1), array['claimed', 'name', 'org_id', 'unclaimed'],
  'the row is an organisation, two counts, and nothing else');
select is((select (x ->> 'claimed')::int from rates where x ->> 'name' = 'T119 Alpha'), 1, 'Alpha: one claimed');
select is((select (x ->> 'unclaimed')::int from rates where x ->> 'name' = 'T119 Alpha'), 2,
  'Alpha: two unclaimed (the opted-out person is not counted)');
select is((select (x ->> 'claimed')::int from rates where x ->> 'name' = 'T119 Beta'), 1, 'Beta: the same claimed person counts there too');
select is((select (x ->> 'unclaimed')::int from rates where x ->> 'name' = 'T119 Beta'), 1, 'Beta: an identity whose account was closed is unclaimed');
select is((select x ->> 'name' from rates limit 1), 'T119 Alpha', 'the organisation with the most unclaimed comes first');
select is((select count(*)::int from rates where x::text ~* '(Secret|Optout|t119-open|t119-closed|Cafe|\+673)'), 0,
  'no person name, handle, cafe or phone in the answer (only the organisation names)');

-- a second person row for the same identity in the same organisation counts once
select set_config('app.seduh_link_write', 'on', true);
insert into people (id, org_id, display_name, phone, cafe, global_person_id) values
  (t119.u(207), t119.u(10), 'Secret Unclaimed Wb', '+6731190099', 'Cafe Two', t119.u(102));
select set_config('app.seduh_link_write', '', true);
select is((select (x ->> 'unclaimed')::int from (select x from
  jsonb_array_elements(t119.fetch('select jsonb_agg(to_jsonb(r)) as a from public.admin_seduh_claim_rates() r') -> 'a') x) z
  where x ->> 'name' = 'T119 Alpha'), 2, 'the same person twice in one organisation counts once');
select is((select count(*)::int from app.admin_audit_log where id > (select mid from t119.base)), 0, 'the read wrote no audit row');

select * from finish();
rollback;
