-- F-01 follow-up (migration 20270103100000_seduh_claim_operator_approval.sql): a claim that no untouched roster email backs waits
-- for the platform operator. Proves:
--   * people.email_edited_at: null at insert, set when an email is added or changed, not when it is rewritten the same;
--   * a claim completes at once only for a confirmed login email equal to a roster email that was never edited; no roster email,
--     or an edited one, answers {status: pending} and makes no account; a login email that differs from the roster's is still
--     refused (email_mismatch); the same login asking again is the same request; another login gets claim_pending;
--   * admin_claim_requests / admin_claim_decide: only an admin with a fresh second factor; the list names the person, the
--     organisation, the handle and the reason and nothing else; approve makes the account exactly as a claim does (link used,
--     audit rows); reject revokes the link and makes nothing; a decided request is closed; a late approval revokes the link;
--   * the switch (review_mode off) restores the immediate claim; nobody can reach the tables or helpers through the API.
begin;
select plan(53);

create schema t123;
grant usage on schema t123 to anon, authenticated, service_role;
create function t123.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000123' || lpad(n::text, 4, '0'))::uuid
$$;
create function t123.claims(uid uuid, aal text, totp_age int default null) returns void language plpgsql as $$
declare c jsonb := jsonb_build_object('role', 'authenticated', 'amr', jsonb_build_array(jsonb_build_object('method', 'otp')));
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
-- kind: anon | org (owner of A) | admin | admin_aal1 | admin_stale | nonadmin | c<n> (claimant n)
create function t123.as_kind(kind text) returns void language plpgsql as $$
begin
  if kind = 'anon' then
    perform set_config('role', 'anon', true);
    perform t123.claims(null, null);
  else
    perform set_config('role', 'authenticated', true);
    if kind = 'org' then perform t123.claims(t123.u(1), 'aal1');
    elsif kind = 'admin' then perform t123.claims(t123.u(4), 'aal2', 10);
    elsif kind = 'admin_aal1' then perform t123.claims(t123.u(4), 'aal1');
    elsif kind = 'admin_stale' then perform t123.claims(t123.u(4), 'aal2', 7200);
    elsif kind = 'nonadmin' then perform t123.claims(t123.u(5), 'aal2', 10);
    elsif kind ~ '^c[0-9]$' then perform t123.claims(t123.u(10 + substr(kind, 2)::int), 'aal1');
    else raise exception 'unknown caller kind %', kind;
    end if;
  end if;
end $$;
create function t123.run_as(kind text, stmt text) returns text language plpgsql as $$
declare res text; h text;
begin
  perform t123.as_kind(kind);
  begin
    execute stmt;
    res := 'ok';
  exception when others then
    get stacked diagnostics h = pg_exception_hint;
    res := sqlstate || '|' || case when h ~ '^[a-z_]+$' then h else '' end;
  end;
  perform set_config('role', 'none', true);
  return res;
end $$;
create function t123.val(kind text, stmt text) returns text language plpgsql as $$
declare r text;
begin
  perform t123.as_kind(kind);
  execute stmt into r;
  perform set_config('role', 'none', true);
  return r;
end $$;
-- issue a link for a person as the organisation's owner; the token is kept in a setting
create function t123.issue(n int) returns void language plpgsql as $$
begin
  perform t123.as_kind('org');
  perform set_config('t123.tok' || n, public.issue_seduh_claim_link(t123.u(400 + n)), false);
  perform set_config('role', 'none', true);
end $$;
-- the claim answer as text, or SQLSTATE|hint
create function t123.claim(kind text, n int, handle text) returns text language plpgsql as $$
declare r text; h text;
begin
  perform t123.as_kind(kind);
  begin
    r := public.claim_seduh_id(current_setting('t123.tok' || n), handle, true)::text;
    -- refusals an admin can act on are ANSWERED, not raised (20270122100000)
    if r::jsonb ->> 'status' = 'refused' then r := 'P0001|' || (r::jsonb ->> 'hint'); end if;
  exception when others then
    get stacked diagnostics h = pg_exception_hint;
    r := sqlstate || '|' || coalesce(h, '');
  end;
  perform set_config('role', 'none', true);
  return r;
end $$;
grant execute on all functions in schema t123 to anon, authenticated, service_role;

-- users: 1 owner of A, 4 admin, 5 non-admin, 11..16 claimants (c1..c6), all with confirmed emails
insert into auth.users (id, email, email_confirmed_at) values
  (t123.u(1), 't123-owner@test.seduh-next', now()), (t123.u(4), 't123-admin@test.seduh-next', now()),
  (t123.u(5), 't123-nonadmin@test.seduh-next', now()),
  (t123.u(11), 'one@t123.seduh-next', now()), (t123.u(12), 'two@t123.seduh-next', now()),
  (t123.u(13), 'three@t123.seduh-next', now()), (t123.u(14), 'four@t123.seduh-next', now()),
  (t123.u(15), 'five@t123.seduh-next', now()), (t123.u(16), 'six@t123.seduh-next', now());
insert into app.platform_admins (user_id, note) values (t123.u(4), 't123 admin');
insert into auth.sessions (id, user_id, aal) values (t123.u(4), t123.u(4), 'aal2'), (t123.u(5), t123.u(5), 'aal2');
insert into orgs (id, name, slug) values (t123.u(10), 'T123 Alpha', 't123-alpha');
insert into org_members (org_id, user_id, role) values (t123.u(10), t123.u(1), 'owner');
insert into app.seduh_identities (id, phone_e164, display_name, source, status)
select t123.u(300 + n), '+67323' || lpad(n::text, 5, '0'), 'T123 Person ' || n, 'archive', 'active' from generate_series(1, 6) n;
-- people: 1 no email; 2 email at insert (never edited); 3 no email, then one added (edited); 4 a different email; 5 and 6 no email
insert into people (id, org_id, display_name, phone, email) values
  (t123.u(401), t123.u(10), 'P1', '+6732300001', null),
  (t123.u(402), t123.u(10), 'P2', '+6732300002', 'two@t123.seduh-next'),
  (t123.u(403), t123.u(10), 'P3', '+6732300003', null),
  (t123.u(404), t123.u(10), 'P4', '+6732300004', 'someone-else@t123.seduh-next'),
  (t123.u(405), t123.u(10), 'P5', '+6732300005', null),
  (t123.u(406), t123.u(10), 'P6', '+6732300006', null);
select set_config('app.seduh_link_write', 'on', true);
update people set global_person_id = t123.u(300 + right(id::text, 1)::int) where org_id = t123.u(10);
select set_config('app.seduh_link_write', '', true);

-- ============ people.email_edited_at ============
select is((select count(*)::int from people where org_id = t123.u(10) and email_edited_at is not null), 0, 'no person has an edited email at insert');
select is(t123.run_as('org', format($$update people set email = 'three@t123.seduh-next' where id = '%s'$$, t123.u(403))), 'ok', 'an organiser adds an email to a person who had none');
select ok((select email_edited_at is not null from people where id = t123.u(403)), 'adding an email to a person who had none marks it edited');
update people set email = 'two@t123.seduh-next', display_name = 'P2 renamed' where id = t123.u(402);
select ok((select email_edited_at is null from people where id = t123.u(402)), 'rewriting the same email does not');
update people set email = null where id = t123.u(405);
select ok((select email_edited_at is null from people where id = t123.u(405)), 'clearing an email does not');

-- a signed-in person's email is marked on INSERT, and the column cannot be written by a client (security review)
select is(t123.run_as('org', $$insert into people (id, org_id, display_name, phone, email) values ('00000000-0000-0000-0000-0000000004f7', t123.u(10), 'P7', '+6732300007', 'seven@t123.seduh-next')$$), 'ok', 'an organiser can add a person with an email');
select ok((select email_edited_at is not null from people where id = '00000000-0000-0000-0000-0000000004f7'), 'an email an organiser typed at creation counts as edited');
select is(t123.run_as('org', $$update people set email = 'second-mailbox@t123.seduh-next' where id = '00000000-0000-0000-0000-0000000004f7'$$), 'ok', 'an organiser can change the email');
select is(t123.run_as('org', $$update people set email_edited_at = null where id = '00000000-0000-0000-0000-0000000004f7'$$), 'ok', 'and try to clear the mark');
select ok((select email_edited_at is not null from people where id = '00000000-0000-0000-0000-0000000004f7'), 'the mark stays: edit-then-reset does not work');
select is(t123.run_as('org', $$update people set email_edited_at = null, email = 'third@t123.seduh-next' where id = '00000000-0000-0000-0000-0000000004f7'$$), 'ok', 'clearing the mark in the same statement as the change');
select ok((select email_edited_at is not null from people where id = '00000000-0000-0000-0000-0000000004f7'), 'the mark stays then too');
delete from people where id = '00000000-0000-0000-0000-0000000004f7';

-- ============ the claim: immediate or waiting ============
select t123.issue(n) from generate_series(1, 5) n;
select ok(t123.claim('c2', 2, 'two-123') like '%"status": "claimed"%', 'a roster email, never edited, equal to the login email: the claim completes at once');
select is((select count(*)::int from app.seduh_accounts where user_id = t123.u(12)), 1, '...and the account exists');
select is(t123.claim('c4', 4, 'four-123'), 'P0001|email_mismatch', 'a login email that differs from the roster email is still refused');
select is(t123.claim('c1', 1, 'one-123'), '{"handle": "one-123", "status": "pending"}', 'no roster email: pending');
select is(t123.claim('c3', 3, 'three-123'), '{"handle": "three-123", "status": "pending"}', 'an email added after the person was created: pending');
select is((select string_agg(reason, ',' order by identity_id) from app.seduh_claim_requests), 'no_roster_email,email_edited', 'the two reasons are recorded');
select is((select count(*)::int from app.seduh_accounts where user_id in (t123.u(11), t123.u(13))), 0, 'a waiting claim makes no account');
select is(t123.claim('c1', 1, 'one-123'), '{"handle": "one-123", "status": "pending"}', 'the same login asking again is the same answer');
select is((select count(*)::int from app.seduh_claim_requests where identity_id = t123.u(301)), 1, '...and the same single request');
select is(t123.claim('c5', 1, 'five-123'), 'P0001|claim_pending', 'another login with the same link: claim_pending');
select is(t123.claim('c5', 5, 'one-123'), 'P0001|handle_taken', 'a handle a waiting claim holds is taken for everyone else');
select is((select count(*)::int from app.seduh_claim_audit where action = 'claim.request'), 2, 'each waiting claim is audited once');

-- ============ the admin doors ============
select is((select string_agg(r.rolname, ', ' order by r.rolname) from pg_roles r
            where r.rolname in ('anon', 'authenticated', 'service_role')
              and has_function_privilege(r.rolname, 'public.admin_claim_requests()', 'execute')), 'authenticated', 'only authenticated can execute the list');
select is(t123.run_as('anon', $$select * from public.admin_claim_requests()$$), '42501|', 'anon is refused');
select is(t123.run_as('nonadmin', $$select * from public.admin_claim_requests()$$), '42501|admin_required', 'a non-admin is refused');
select is(t123.run_as('admin_aal1', $$select * from public.admin_claim_decide(1, 'approve', 'x')$$), '42501|admin_mfa_required', 'an admin without the second factor cannot decide');
select is(t123.run_as('admin_stale', $$select * from public.admin_claim_requests()$$), '42501|admin_mfa_required', 'a stale second factor is refused');
select is(t123.val('admin', $$select string_agg(display_name || '/' || org_name || '/' || handle || '/' || reason, ',' order by handle) from public.admin_claim_requests()$$),
  'T123 Person 1/T123 Alpha/one-123/no_roster_email,T123 Person 3/T123 Alpha/three-123/email_edited', 'the list names the person, the organisation, the handle and the reason');
select is(pg_get_function_result('public.admin_claim_requests()'::regprocedure),
  'TABLE(id bigint, display_name text, org_name text, handle text, reason text, requested_at timestamp with time zone, email_hint text)', 'and nothing else (no phone, email or user; the hint is a word, never the email)');
-- the email hint: a registration for the claimant's login email at an event of the claim's organisation; a roster email; or neither
select t123.claims(t123.u(1), 'aal1');  -- the event insert checks membership of its organisation
insert into events (id, org_id, format, name) values ('00000000-0000-0000-0000-000000123e01', t123.u(10), 'cup_taster', 'T123 event');
insert into event_registrations (event_id, reference, contact, email) values
  ('00000000-0000-0000-0000-000000123e01', 'SS-2345-6789', '{"name": "Reg"}'::jsonb, 'one@t123.seduh-next');
select t123.claims(null, null);
select is(t123.val('admin', $$select string_agg(handle || '=' || email_hint, ',' order by handle) from public.admin_claim_requests()$$),
  'one-123=registration,three-123=roster', 'the hint says where the claimant''s email appears: a registration, or the roster');
update event_registrations set withdrawn_at = now() where event_id = '00000000-0000-0000-0000-000000123e01';
select is(t123.val('admin', $$select email_hint from public.admin_claim_requests() where handle = 'one-123'$$), 'none', 'a withdrawn registration is no hint');
insert into event_registrations (event_id, reference, contact, email) values
  ('00000000-0000-0000-0000-000000123e01', 'SS-2345-6788', '{"name": "Other"}'::jsonb, 'unrelated@x.bn');
select is(t123.val('admin', $$select email_hint from public.admin_claim_requests() where handle = 'one-123'$$), 'none', 'a registration with another email is no hint');

-- ============ deciding ============
select is(t123.run_as('admin', format($$select public.admin_claim_decide(%s, 'maybe', 'x')$$, (select id from app.seduh_claim_requests where identity_id = t123.u(301)))), '22023|outcome_invalid', 'an unknown outcome is refused');
select is(t123.run_as('admin', format($$select public.admin_claim_decide(%s, 'approve', '')$$, (select id from app.seduh_claim_requests where identity_id = t123.u(301)))), 'P0001|reason_required', 'a note is required');
select is(t123.run_as('admin', $$select public.admin_claim_decide(999999, 'approve', 'x')$$), '22023|request_not_found', 'an unknown request');
select is(t123.run_as('admin', format($$select public.admin_claim_decide(%s, 'approve', 'Confirmed by phone with the person')$$, (select id from app.seduh_claim_requests where identity_id = t123.u(301)))), 'ok', 'approve');
select is((select a.handle || '/' || (a.user_id = t123.u(11))::text || '/' || a.claim_method from app.seduh_accounts a where a.identity_id = t123.u(301)), 'one-123/true/organiser_link', 'the account is the claimant''s, made as a claim makes it');
select is((select (l.used_at is not null)::text from app.seduh_claim_links l where l.identity_id = t123.u(301)), 'true', 'the link is used');
select is((select count(*)::int from app.seduh_claim_audit where action = 'claim.complete' and identity_id = t123.u(301) and detail ->> 'approved_request' = 'true'), 1, 'the claim audit says it was approved');
select is((select count(*)::int from app.admin_audit_log where action = 'claim.approve'), 1, 'the admin audit has one claim.approve');
select is(t123.run_as('admin', format($$select public.admin_claim_decide(%s, 'reject', 'again')$$, (select id from app.seduh_claim_requests where identity_id = t123.u(301)))), 'P0001|request_closed', 'a decided request is closed');
select is(t123.run_as('admin', format($$select public.admin_claim_decide(%s, 'reject', 'Not who the organiser says')$$, (select id from app.seduh_claim_requests where identity_id = t123.u(303)))), 'ok', 'reject');
select is((select count(*)::int from app.seduh_accounts where identity_id = t123.u(303)), 0, 'a rejected claim makes no account');
select is(t123.claim('c3', 3, 'three-123'), 'P0001|link_revoked', 'and its link is dead');

-- ============ a cancelled link, then a late approval ============
-- links are made directly: their dates cannot be edited, and a revoked link cannot be changed
insert into app.seduh_claim_links (id, identity_id, org_id, token_hash, created_at, expires_at, revoked_at)
values (t123.u(900), t123.u(306), t123.u(10), encode(sha256(convert_to(rpad('LATE', 43, 'x'), 'UTF8')), 'hex'), now() - interval '5 days', now() - interval '2 days', now() - interval '3 days');
insert into app.seduh_claim_requests (link_id, identity_id, org_id, user_id, handle, reason)
values (t123.u(900), t123.u(306), t123.u(10), t123.u(16), 'six-123', 'no_roster_email');
select is(t123.run_as('admin', format($$select public.admin_claim_decide(%s, 'approve', 'Late but checked')$$, (select id from app.seduh_claim_requests where identity_id = t123.u(306)))), 'P0001|link_revoked', 'a claim whose link the organiser cancelled cannot be approved (a clear hint, not a raw error)');
delete from app.seduh_claim_requests where identity_id = t123.u(306);
delete from app.seduh_claim_links where id = t123.u(900);
insert into app.seduh_claim_links (id, identity_id, org_id, token_hash, created_at, expires_at)
values (t123.u(900), t123.u(306), t123.u(10), encode(sha256(convert_to(rpad('LATE', 43, 'x'), 'UTF8')), 'hex'), now() - interval '5 days', now() - interval '2 days');
insert into app.seduh_claim_requests (link_id, identity_id, org_id, user_id, handle, reason)
values (t123.u(900), t123.u(306), t123.u(10), t123.u(16), 'six-123', 'no_roster_email');
select is(t123.run_as('admin', format($$select public.admin_claim_decide(%s, 'approve', 'Late but checked')$$, (select id from app.seduh_claim_requests where identity_id = t123.u(306)))), 'ok', 'an approval after the link expired still works');
select is((select (l.used_at is null and l.revoked_at is not null)::text from app.seduh_claim_links l where l.identity_id = t123.u(306)), 'true', '...and leaves the old link revoked, not used');

-- ============ the switch, the API and the catalog ============
update app.seduh_claim_settings set review_mode = 'off';
select t123.issue(5);
select ok(t123.claim('c5', 5, 'five-123') like '%"status": "claimed"%', 'with review off the claim completes at once (legacy tests rely on it)');
update app.seduh_claim_settings set review_mode = 'on';
select is((select count(*)::int from information_schema.role_table_grants where table_schema = 'app' and table_name in ('seduh_claim_requests', 'seduh_claim_settings')
            and grantee in ('anon', 'authenticated', 'service_role')), 0, 'no API role has a privilege on the new tables');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'app'::regnamespace and p.proname in ('seduh_claim_review_reason', 'seduh_claim_make_account', 'people_email_edited')
            and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute'))), 0, 'the helpers are executable by no API role');
select is((select count(*)::int from app.seduh_open_identities() o where o in (t123.u(301), t123.u(303))), 0, 'a decided claim is no longer an open item');

select * from finish();
rollback;
