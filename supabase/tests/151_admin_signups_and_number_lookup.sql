-- Admin World, 28 Dec 2026 (migration 20270129100000): an exact Seduh number opens a person at any time, and the sign-up figures.
-- Proves: the gate on admin_seduh_signups(); its figures move by exactly the accounts added (open, by how they started, in 7 days;
-- a closed account counts for nothing); the number lookup finds any OPEN account, not a closed one or an unknown number, and
-- writes no audit row; admin_identity_person reads a person with an open account but nothing waiting (open_item false) and still
-- refuses a person with neither, the same as an id that does not exist; and the WRITES are not widened: unlinking a person with
-- nothing waiting on them is still refused.
begin;
select plan(25);

create schema t151;
grant usage on schema t151 to anon, authenticated, service_role;
create function t151.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000151' || lpad(n::text, 4, '0'))::uuid
$$;
create function t151.claims(uid uuid, aal text, totp_age int default null) returns void language plpgsql as $$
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
create function t151.run_as(kind text, stmt text) returns text language plpgsql as $$
declare res text; h text;
begin
  if kind = 'anon' then
    perform set_config('role', 'anon', true);
    perform t151.claims(null, null);
  else
    perform set_config('role', 'authenticated', true);
    if kind = 'nonadmin' then perform t151.claims(t151.u(2), 'aal2', 10);
    elsif kind = 'admin_aal1' then perform t151.claims(t151.u(1), 'aal1');
    elsif kind = 'admin_no_totp' then perform t151.claims(t151.u(1), 'aal2');
    elsif kind = 'admin_stale_totp' then perform t151.claims(t151.u(1), 'aal2', 7200);
    elsif kind = 'admin_ok' then perform t151.claims(t151.u(1), 'aal2', 10);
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
create function t151.fetch(stmt text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform set_config('role', 'authenticated', true);
  perform t151.claims(t151.u(1), 'aal2', 10);
  execute 'select to_jsonb(x) from (' || stmt || ') x' into r;
  perform set_config('role', 'none', true);
  return r;
end $$;
grant execute on function t151.claims(uuid, text, int), t151.run_as(text, text), t151.fetch(text) to anon, authenticated, service_role;

insert into auth.users (id, email) values
  (t151.u(1), 't151-admin@test.seduh-next'), (t151.u(2), 't151-nonadmin@test.seduh-next'),
  (t151.u(4), 't151-a@test.seduh-next'), (t151.u(5), 't151-b@test.seduh-next'),
  (t151.u(6), 't151-c@test.seduh-next'), (t151.u(7), 't151-d@test.seduh-next');
insert into app.platform_admins (user_id, note) values (t151.u(1), 't151 admin');
insert into auth.sessions (id, user_id, aal) values (t151.u(1), t151.u(1), 'aal2'), (t151.u(2), t151.u(2), 'aal2');

create table t151.before as select t151.fetch('select * from public.admin_seduh_signups()') as r;
grant select on t151.before to authenticated;

insert into orgs (id, name, slug) values (t151.u(10), 'T151 Alpha', 't151-alpha');
-- 101: roster, open account, a privacy request waiting (an open item). 102: roster, NO account. 103: self-signup (no phone), open
-- account, nothing waiting. 104: roster, account CLOSED. 105: roster, open account, linked to a person, nothing waiting.
insert into app.seduh_identities (id, phone_e164, display_name, country_code, source, status) values
  (t151.u(101), '+6731510001', 'Open Item Qa', 'BN', 'organiser_roster', 'active'),
  (t151.u(102), '+6731510002', 'No Account Wb', 'BN', 'organiser_roster', 'active'),
  (t151.u(103), null, 'Self Signup Ec', 'MY', 'self_signup', 'active'),
  (t151.u(104), '+6731510004', 'Closed Rd', 'SG', 'organiser_roster', 'active'),
  (t151.u(105), '+6731510005', 'Quiet Linked Fe', 'ID', 'organiser_roster', 'active');
insert into people (id, org_id, display_name, phone, cafe) values
  (t151.u(205), t151.u(10), 'Quiet Linked Fe', '+6731510005', 'Cafe Five');
select set_config('app.seduh_link_write', 'on', true);
update people set global_person_id = t151.u(105) where id = t151.u(205);
select set_config('app.seduh_link_write', '', true);
insert into app.seduh_accounts (id, identity_id, user_id, handle, claim_method, adult_attested_at, closed_at) values
  (t151.u(40), t151.u(101), t151.u(4), 't151-open', 'organiser_link', now(), null),
  (t151.u(41), t151.u(103), t151.u(5), 't151-self', 'self_signup', now(), null),
  (t151.u(42), t151.u(104), t151.u(6), 't151-closed', 'organiser_link', now(), now()),
  (t151.u(43), t151.u(105), t151.u(7), 't151-quiet', 'organiser_link', now(), null);
insert into app.seduh_privacy_requests (identity_id, kind, received_on, created_by)
values (t151.u(101), 'access', (now() at time zone 'Asia/Brunei')::date - 1, t151.u(1));
create table t151.num as select
  (select founding_number from app.seduh_accounts where id = t151.u(40)) as open_n,
  (select founding_number from app.seduh_accounts where id = t151.u(41)) as self_n,
  (select founding_number from app.seduh_accounts where id = t151.u(42)) as closed_n;
grant select on t151.num to authenticated;
create table t151.base as select coalesce(max(id), 0) as mid from app.admin_audit_log;
create table t151.after as select t151.fetch('select * from public.admin_seduh_signups()') as r;
grant select on t151.after to authenticated;

-- ============ the gate ============
select is(t151.run_as(k, 'select * from public.admin_seduh_signups()'), e, 'admin_seduh_signups() as ' || k || ' -> ' || e)
from (values ('anon', '42501|'), ('nonadmin', '42501|admin_required'), ('admin_aal1', '42501|admin_mfa_required'),
             ('admin_no_totp', '42501|admin_mfa_required'), ('admin_stale_totp', '42501|admin_mfa_required')) as t(k, e);
select is(t151.run_as('admin_ok', 'select * from public.admin_seduh_signups()'), 'ok', 'an admin can read the sign-up figures');

-- ============ the figures move by exactly what was added ============
select is((select (a.r ->> 'accounts_open')::int - (b.r ->> 'accounts_open')::int from t151.after a, t151.before b), 3,
  'three open accounts were added (the closed one counts for nothing)');
select is((select (a.r ->> 'accounts_organiser_link')::int - (b.r ->> 'accounts_organiser_link')::int from t151.after a, t151.before b), 2,
  'two of them came through an organiser link');
select is((select (a.r ->> 'accounts_self_signup')::int - (b.r ->> 'accounts_self_signup')::int from t151.after a, t151.before b), 1,
  'one signed up themselves');
select is((select (a.r ->> 'identities_self_signup')::int - (b.r ->> 'identities_self_signup')::int from t151.after a, t151.before b), 1,
  'and one self-signup identity exists');
select is((select (a.r ->> 'identities_active')::int - (b.r ->> 'identities_active')::int from t151.after a, t151.before b), 5,
  'five active identities were added');
select is((select (a.r ->> 'joined_7_days')::int - (b.r ->> 'joined_7_days')::int from t151.after a, t151.before b), 3,
  'three joined in the last 7 days');
select is((select array(select jsonb_object_keys(r) order by 1) from t151.after),
  array['accounts_open', 'accounts_organiser_link', 'accounts_self_signup', 'identities_active', 'identities_self_signup',
        'joined_7_days', 'joined_today'], 'the answer is seven counts and nothing about a person');

-- ============ the number lookup ============
select is(t151.fetch('select identity_id::text as i from public.admin_identity_find_number(' || (select open_n from t151.num) || ')') ->> 'i',
  t151.u(101)::text, 'a person with an open item is found by number');
select is(t151.fetch('select identity_id::text as i from public.admin_identity_find_number(' || (select self_n from t151.num) || ')') ->> 'i',
  t151.u(103)::text, 'a self-signup with nothing waiting is found by number');
select is(t151.fetch('select identity_id::text as i from public.admin_identity_find_number(' || (select closed_n from t151.num) || ')'), null,
  'a closed account gives nothing');
select is(t151.fetch('select identity_id::text as i from public.admin_identity_find_number(2147483000)'), null,
  'a number nobody holds gives the same nothing');
select is((select count(*)::int from app.admin_audit_log where id > (select mid from t151.base)), 0, 'the reads wrote no audit row');

-- ============ the person page ============
select is(t151.fetch($q$select public.admin_identity_person('00000000-0000-0000-0000-000001510101') as p$q$) -> 'p' ->> 'open_item', 'true',
  'a person with an open item opens, and is marked open');
select is(t151.fetch($q$select public.admin_identity_person('00000000-0000-0000-0000-000001510103') as p$q$) -> 'p' ->> 'open_item', 'false',
  'a person with an open account and nothing waiting opens, marked not open');
select is(t151.run_as('admin_ok', $q$select public.admin_identity_person('00000000-0000-0000-0000-000001510102')$q$), '22023|identity_not_found',
  'an identity with no account and no open item is refused like an unknown id');
select is(t151.run_as('admin_ok', $q$select public.admin_identity_person('00000000-0000-0000-0000-000001510104')$q$), '22023|identity_not_found',
  'so is one whose account is closed');
select is((select count(*)::int
             from jsonb_object_keys(t151.fetch($q$select public.admin_identity_person('00000000-0000-0000-0000-000001510103') as p$q$) -> 'p') k
            where k ~* 'phone|score|place|event'), 0, 'the reply holds no phone, score, placing or event');

-- ============ the writes are not widened ============
select is(t151.run_as('admin_ok', $q$select public.admin_identity_unlink('00000000-0000-0000-0000-000001510205', 'other')$q$), '22023|person_not_found',
  'unlinking a person with nothing waiting on them is still refused');
select is((select count(*)::int from public.people where id = t151.u(205) and global_person_id is not null), 1,
  'and they are still linked');

select * from finish();
rollback;
