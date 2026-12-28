-- Seduh Score Next · "Link my results" and merging two Seduh IDs (migration 20270203100000).
-- Identities: A (user 1, keeper), B (user 2, a second Seduh ID of the same person), P (a phone identity, unclaimed),
-- user 3 another person, user 4 the platform admin.
begin;
select no_plan();
create schema t162;
grant usage on schema t162 to authenticated, anon;
create function t162.u(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-00000001620' || n)::uuid $$;
create function t162.i(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-00000001621' || n)::uuid $$;
create function t162.a(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-00000001622' || n)::uuid $$;
create function t162.as(n int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', t162.u(n)::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', t162.u(n), 'session_id', t162.u(n),
    'aal', case when n = 4 then 'aal2' else 'aal1' end,
    'amr', jsonb_build_array(jsonb_build_object('method', case when n = 4 then 'totp' else 'otp' end,
      'timestamp', extract(epoch from now())::bigint)))::text, true);
end $$;
create function t162.hint(stmt text) returns text language plpgsql as $$
declare v_hint text;
begin
  execute stmt;
  return 'ok';
exception when others then
  get stacked diagnostics v_hint = pg_exception_hint;
  return coalesce(nullif(v_hint, ''), sqlstate);
end $$;
grant execute on all functions in schema t162 to authenticated, anon;

insert into auth.users(id, email, email_confirmed_at) select t162.u(n), 'p' || n || '@t162.test', now() from generate_series(1, 4) n;
insert into app.platform_admins(user_id) values (t162.u(4));
insert into auth.sessions(id, user_id, aal) values (t162.u(4), t162.u(4), 'aal2');
insert into app.seduh_identities(id, phone_e164, display_name, source) values
  (t162.i(1), null, 'Ali', 'self_signup'), (t162.i(2), null, 'Ali Two', 'self_signup'),
  (t162.i(3), '+6738160001', 'Ali Roster', 'archive'), (t162.i(4), null, 'Someone', 'self_signup');
insert into app.seduh_accounts(id, identity_id, user_id, handle, founding_number, claim_method, adult_attested_at) values
  (t162.a(1), t162.i(1), t162.u(1), 'ali-162', 16201, 'self_signup', now()),
  (t162.a(2), t162.i(2), t162.u(2), 'ali-two-162', 16202, 'self_signup', now()),
  (t162.a(3), t162.i(4), t162.u(3), 'someone-162', 16203, 'self_signup', now());
insert into app.seduh_self_reported_entries(account_id, year, competition_name, kind)
values (t162.a(1), 2024, 'First', 'competed'), (t162.a(2), 2025, 'Second', 'competed');

set local role authenticated;
select t162.as(1);
select is(t162.hint($$select public.seduh_ask_link_results('8160001')$$), 'phone_invalid', 'a number needs its country code');
select is(public.seduh_ask_link_results('+673 816 0001') ->> 'status', 'sent', 'asking to link a number');
select is(t162.hint($$select public.seduh_ask_link_results('+6738160009')$$), 'link_request_waiting', 'one request at a time');
select is(public.seduh_my_link_requests() -> 0 ->> 'status', 'pending', 'the person sees it waiting');
select is(public.seduh_my_link_requests() -> 0 ->> 'other_handle', null, 'and nothing about what the number matched');

select t162.as(3);
select is(t162.hint(format('select public.seduh_withdraw_link_request(%s)',
  (select 0))), 'link_request_closed', 'an unknown request cannot be withdrawn');
select is(public.seduh_ask_link_results('+6730000000') ->> 'status', 'sent', 'a number nobody has gets the same answer');
select is(public.seduh_my_link_requests() -> 0 ->> 'status', 'pending', 'and looks the same to the person');
select is(t162.hint('select public.admin_link_requests()'), 'admin_required', 'a person cannot read the admin queue');
select is(t162.hint($$select public.admin_link_request_decide(1, 'approve', null)$$), 'admin_required', 'nor decide');

set local role anon;
select throws_ok($$select public.seduh_ask_link_results('+6738160001')$$, '42501', null, 'anonymous callers are refused');
set local role authenticated;

select t162.as(4);
select is(jsonb_array_length(public.admin_link_requests()), 2, 'the admin sees both');
select ok(public.admin_link_requests()::text !~ '8160001', 'and no phone number');
select set_config('t162.r1', (select e ->> 'id' from jsonb_array_elements(public.admin_link_requests()) e
  where e -> 'requester' ->> 'handle' = 'ali-162'), true);
select set_config('t162.r3', (select e ->> 'id' from jsonb_array_elements(public.admin_link_requests()) e
  where e -> 'requester' ->> 'handle' = 'someone-162'), true);
select is(t162.hint(format($$select public.admin_link_request_decide(%s, 'approve', null)$$, current_setting('t162.r3'))),
  'link_request_empty', 'a request that matched nothing cannot be approved');
select is(t162.hint(format($$select public.admin_link_request_decide(%s, 'reject', null)$$, current_setting('t162.r3'))),
  'ok', 'but can be rejected');
select is(t162.hint(format($$select public.admin_link_request_decide(%s, 'approve', null)$$, current_setting('t162.r1'))),
  'ok', 'the matching request is approved');
reset role;
select is((select status from app.seduh_identities where id = t162.i(3)), 'merged', 'the phone identity is merged');
select is((select merged_into from app.seduh_identities where id = t162.i(3)), t162.i(1), 'into the person who asked');

-- Columns added after this migration (20270128120000 adds `source` and `claim_id` to entries) must survive a join.
alter table app.seduh_self_reported_entries add column zz_later text not null default 'default';
alter table app.seduh_courses add column zz_later text not null default 'default';
alter table app.seduh_cafe_links add column zz_later text not null default 'default';
update app.seduh_self_reported_entries set zz_later = 'kept' where account_id = t162.a(2);
insert into app.seduh_courses(account_id, title, provider, completed_year, zz_later) values (t162.a(2), 'Sensory', 'SCA', 2025, 'kept');
insert into app.seduh_cafe_links(account_id, cafe_name, role, zz_later) values (t162.a(2), 'Noice', 'barista', 'kept');
select set_config('t162.entry', (select id::text from app.seduh_self_reported_entries where account_id = t162.a(2)), true);
-- a stand-in for the claim-links table, only where 20270128120000 is not in yet
select (to_regclass('app.results_public_claims') is null)::text as standin \gset
\if :standin
alter table app.seduh_self_reported_entries add column claim_id bigint;
create table app.results_public_claims (id bigint primary key, submission_id int not null, claimed_account_id uuid,
  entry_id bigint references app.seduh_self_reported_entries (id) on delete set null);
update app.seduh_self_reported_entries set claim_id = 1 where account_id = t162.a(2);
insert into app.results_public_claims values (1, 1, t162.a(2), current_setting('t162.entry')::bigint);
\endif

-- two claimed accounts; the second one hides its own entries
update app.seduh_profile_settings set vis_self_reported_results = 'hidden' where account_id = t162.a(2);
update app.seduh_profile_settings set listed_on_country_pages = true where account_id = t162.a(1);
set local role authenticated;
select t162.as(1);
select is(t162.hint($$select public.seduh_ask_merge('000000000000')$$), 'merge_code_invalid', 'a made-up code is refused');
select set_config('t162.code', public.seduh_merge_code(), true);
select is(t162.hint(format('select public.seduh_ask_merge(%L)', current_setting('t162.code'))), 'merge_same_account',
  'a code cannot be used on the Seduh ID that made it');
select t162.as(2);
select is(public.seduh_ask_merge(lower(current_setting('t162.code'))) ->> 'status', 'sent', 'the other ID enters the code');
select is(public.seduh_my_link_requests() -> 0 ->> 'other_handle', 'ali-162', 'and sees which one it proved');
select t162.as(3);
select is(t162.hint(format('select public.seduh_ask_merge(%L)', current_setting('t162.code'))), 'merge_code_invalid',
  'a code works once');
select t162.as(4);
select set_config('t162.r2', (public.admin_link_requests() -> 0 ->> 'id'), true);
select is(t162.hint(format($$select public.admin_link_request_decide(%s, 'approve', null)$$, current_setting('t162.r2'))),
  'bad_request', 'the admin must say which to keep');
-- the request was made by user 2; keep the other one (user 1)
select is(t162.hint(format($$select public.admin_link_request_decide(%s, 'approve', 'other')$$, current_setting('t162.r2'))),
  'ok', 'joined');
reset role;
select is((select count(*)::int from app.seduh_self_reported_entries where account_id = t162.a(1)), 2,
  'both sets of entries are on the kept account');
select ok((select closed_at is not null from app.seduh_accounts where id = t162.a(2)), 'the other account is closed');
select is((select string_agg(zz_later, ',') from (
    select zz_later from app.seduh_self_reported_entries where account_id = t162.a(1) and competition_name = 'Second'
    union all select zz_later from app.seduh_courses where account_id = t162.a(1)
    union all select zz_later from app.seduh_cafe_links where account_id = t162.a(1)) x),
  'kept,kept,kept', 'every column moves with the row, including one added later');
\if :standin
select is((select claimed_account_id::text || ' ' || entry_id::text from app.results_public_claims where id = 1),
  t162.a(1)::text || ' ' || current_setting('t162.entry'), 'a claimed placing follows its holder, entry and all');
\endif
select is((select coalesce(string_agg(c.relname, ', '), 'none') from pg_class c
     join pg_attribute a on a.attrelid = c.oid and a.attname = 'account_id' and not a.attisdropped
    where c.relnamespace = 'app'::regnamespace and c.relkind = 'r' and c.relname like 'seduh%'
      and c.relname not in ('seduh_claim_requests', 'seduh_claim_audit', 'seduh_reserved_numbers')
      and position(c.relname in (select prosrc from pg_proc where proname = 'seduh_account_merge_apply')) = 0),
  'none', 'every table that holds a person''s rows is handled by the join');
select ok((select prosrc !~ 'insert into app\.seduh_(?!identity_merges)' from pg_proc where proname = 'seduh_account_merge_apply'),
  'no table is copied by a hand-written column list');
select is((select merged_into from app.seduh_identities where id = t162.i(2)), t162.i(1), 'and its identity points at the kept one');
select is((select status from app.seduh_link_requests where id = current_setting('t162.r2')::bigint), 'approved',
  'the request is recorded as approved, not withdrawn');
select is((select count(*)::int from app.admin_audit_log where action = 'identity.merge' and actor_id = t162.u(4)), 2,
  'both joins are audited');

select is((select vis_self_reported_results from app.seduh_profile_settings where account_id = t162.a(1)), 'hidden',
  'what either account hid stays hidden');
select ok((select not listed_on_country_pages from app.seduh_profile_settings where account_id = t162.a(1)),
  'and a country listing needs both to have asked for it');

set local role authenticated;
select t162.as(2);
select is(t162.hint('select public.seduh_my_link_requests()'), 'no_account', 'the closed account can ask nothing more');

select * from finish();
rollback;
