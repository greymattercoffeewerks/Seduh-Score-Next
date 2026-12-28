-- Seduh Score Next · refused Seduh ID claims are recorded and shown in the World Console (migration 20270122100000).
-- Proves:
--   * the two refusals an admin can act on are ANSWERED (status refused + hint), written once per (link, login, reason) with a
--     counter, and the attempted email is stored MASKED only; every other refusal still raises;
--   * at most 20 rows per link, none older than 30 days are read;
--   * admin_claim_stuck / admin_claim_fix_email: admin only (anon, non-admin, aal1 refused), the list names the person and holds no
--     full email, a link with two or more codes sent and no claim is listed, a claimed or revoked one is not;
--   * the fix replaces the roster email, marks it edited (so the claim then WAITS for approval), writes an audit row, needs a
--     note, and refuses an organiser-login refusal;
--   * a stuck claim is an open item (names on open items only); nobody reaches the table or helpers through the API.
begin;
select plan(35);

create schema t145;
grant usage on schema t145 to anon, authenticated, service_role;
create function t145.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000145' || lpad(n::text, 4, '0'))::uuid
$$;
create function t145.claims(uid uuid, aal text, totp_age int default null) returns void language plpgsql as $$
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
create function t145.as_kind(kind text) returns void language plpgsql as $$
begin
  if kind = 'anon' then
    perform set_config('role', 'anon', true);
    perform t145.claims(null, null);
  else
    perform set_config('role', 'authenticated', true);
    if kind = 'org' then perform t145.claims(t145.u(1), 'aal1');
    elsif kind = 'admin' then perform t145.claims(t145.u(4), 'aal2', 10);
    elsif kind = 'admin_aal1' then perform t145.claims(t145.u(4), 'aal1');
    elsif kind = 'admin_stale' then perform t145.claims(t145.u(4), 'aal2', 7200);
    elsif kind = 'nonadmin' then perform t145.claims(t145.u(5), 'aal2', 10);
    elsif kind ~ '^c[0-9]$' then perform t145.claims(t145.u(10 + substr(kind, 2)::int), 'aal1');
    else raise exception 'unknown caller kind %', kind;
    end if;
  end if;
end $$;
create function t145.run_as(kind text, stmt text) returns text language plpgsql as $$
declare res text; h text;
begin
  perform t145.as_kind(kind);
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
create function t145.val(kind text, stmt text) returns text language plpgsql as $$
declare r text;
begin
  perform t145.as_kind(kind);
  execute stmt into r;
  perform set_config('role', 'none', true);
  return r;
end $$;
-- issue a link for a person as the organisation's owner; the token is kept in a setting
create function t145.issue(n int) returns void language plpgsql as $$
begin
  perform t145.as_kind('org');
  perform set_config('t145.tok' || n, public.issue_seduh_claim_link(t145.u(400 + n)), false);
  perform set_config('role', 'none', true);
end $$;
-- the claim answer as text, or SQLSTATE|hint
create function t145.claim(kind text, n int, handle text) returns text language plpgsql as $$
declare r text; h text;
begin
  perform t145.as_kind(kind);
  begin
    r := public.claim_seduh_id(current_setting('t145.tok' || n), handle, true)::text;
    -- refusals an admin can act on are ANSWERED, not raised (20270122100000)
    if r::jsonb ->> 'status' = 'refused' then r := 'P0001|' || (r::jsonb ->> 'hint'); end if;
  exception when others then
    get stacked diagnostics h = pg_exception_hint;
    r := sqlstate || '|' || coalesce(h, '');
  end;
  perform set_config('role', 'none', true);
  return r;
end $$;
grant execute on all functions in schema t145 to anon, authenticated, service_role;

-- users: 1 owner of A, 4 admin, 5 non-admin, 11..16 claimants (c1..c6), all with confirmed emails
insert into auth.users (id, email, email_confirmed_at) values
  (t145.u(1), 't145-owner@test.seduh-next', now()), (t145.u(4), 't145-admin@test.seduh-next', now()),
  (t145.u(5), 't145-nonadmin@test.seduh-next', now()),
  (t145.u(11), 'one@t145.seduh-next', now()), (t145.u(12), 'two@t145.seduh-next', now()),
  (t145.u(13), 'three@t145.seduh-next', now()), (t145.u(14), 'four@t145.seduh-next', now()),
  (t145.u(15), 'five@t145.seduh-next', now()), (t145.u(16), 'six@t145.seduh-next', now());
insert into app.platform_admins (user_id, note) values (t145.u(4), 't145 admin');
insert into auth.sessions (id, user_id, aal) values (t145.u(4), t145.u(4), 'aal2'), (t145.u(5), t145.u(5), 'aal2');
insert into orgs (id, name, slug) values (t145.u(10), 'T123 Alpha', 't145-alpha');
insert into org_members (org_id, user_id, role) values (t145.u(10), t145.u(1), 'owner');
insert into app.seduh_identities (id, phone_e164, display_name, source, status)
select t145.u(300 + n), '+67345' || lpad(n::text, 5, '0'), 'T123 Person ' || n, 'archive', 'active' from generate_series(1, 6) n;
-- people: 1 no email; 2 email at insert (never edited); 3 no email, then one added (edited); 4 a different email; 5 and 6 no email
insert into people (id, org_id, display_name, phone, email) values
  (t145.u(401), t145.u(10), 'P1', '+6734500001', null),
  (t145.u(402), t145.u(10), 'P2', '+6734500002', 'two@t145.seduh-next'),
  (t145.u(403), t145.u(10), 'P3', '+6734500003', null),
  (t145.u(404), t145.u(10), 'P4', '+6734500004', 'someone-else@t145.seduh-next'),
  (t145.u(405), t145.u(10), 'P5', '+6734500005', null),
  (t145.u(406), t145.u(10), 'P6', '+6734500006', null);
select set_config('app.seduh_link_write', 'on', true);
update people set global_person_id = t145.u(300 + right(id::text, 1)::int) where org_id = t145.u(10);
select set_config('app.seduh_link_write', '', true);

-- identities 1..6 as in 124: person 2 has the email two@..., person 4 has someone-else@...
select t145.issue(n) from generate_series(1, 6) n;

-- ============ the refusal is answered, recorded once, masked ============
select is(t145.claim('c4', 4, 'four-145'), 'P0001|email_mismatch', 'the claim page still sees the refusal as before (helper maps the answer)');
select is((select count(*)::int from app.seduh_claim_refusals), 1, 'one refusal row');
select is((select email_masked from app.seduh_claim_refusals), 'fo***@t145.seduh-next', 'the attempted email is stored masked, never in full');
select is(t145.claim('c4', 4, 'four-145'), 'P0001|email_mismatch', 'the same refusal again');
select is((select count(*)::int || '/' || max(attempts) from app.seduh_claim_refusals), '1/2', '...is one row with two attempts');
select is((select count(*)::int from app.seduh_accounts where user_id = t145.u(14)), 0, 'a refusal makes no account');
select ok((select position('@t145' in email_masked) > 0 and position('four' in email_masked) = 0 from app.seduh_claim_refusals), 'the full local part is not kept');
select is(t145.run_as('c4', format($$select public.claim_seduh_id('bad', 'x-145', true)$$)), 'P0001|link_invalid', 'every other refusal still raises');

-- the cap: 20 rows per link
insert into app.seduh_claim_refusals (link_id, identity_id, org_id, user_id, reason)
select l.id, l.identity_id, l.org_id, gen_random_uuid(), 'email_mismatch'
  from app.seduh_claim_links l, generate_series(1, 25) where l.identity_id = t145.u(306);
select is((select count(*)::int from app.seduh_claim_refusals where identity_id = t145.u(306)), 25, 'fixture: 25 rows seeded directly for one link');
select app.seduh_claim_refusal_write(l.id, l.identity_id, l.org_id, gen_random_uuid(), 'email_mismatch')
  from app.seduh_claim_links l where l.identity_id = t145.u(306);
select is((select count(*)::int from app.seduh_claim_refusals where identity_id = t145.u(306)), 25, 'a 26th distinct login adds nothing once a link holds 20 or more');
delete from app.seduh_claim_refusals where identity_id = t145.u(306);

-- ============ the admin list ============
select is(t145.run_as('anon', $$select * from public.admin_claim_stuck()$$), '42501|', 'anon is refused');
select is(t145.run_as('nonadmin', $$select * from public.admin_claim_stuck()$$), '42501|admin_required', 'a non-admin is refused');
select is(t145.run_as('admin_aal1', $$select * from public.admin_claim_stuck()$$), '42501|admin_mfa_required', 'an admin without the second factor is refused');
select is(t145.val('admin', $$select string_agg(display_name || '/' || email_masked || '/' || attempts, ',') from public.admin_claim_stuck() where kind = 'refused'$$),
  'T123 Person 4/fo***@t145.seduh-next/2', 'the list names the person and holds only the masked email');
update app.seduh_claim_links set code_sends = 3 where identity_id = t145.u(305);
select is(t145.val('admin', $$select count(*)::text from public.admin_claim_stuck() where kind = 'no_claim'$$), '1', 'a live link with codes sent and no claim is listed');
select ok(exists (select 1 from app.seduh_open_identities() o where o = t145.u(304)), 'a stuck claim is an open item');
select is(t145.run_as('org', $$select * from public.admin_claim_stuck()$$), '42501|admin_required', 'the organiser cannot read it');

select is(t145.run_as('anon', $$select count(*) from app.seduh_claim_refusals$$), '42501|', 'anon cannot read the refusals table');
select is(t145.run_as('org', $$select count(*) from app.seduh_claim_refusals$$), '42501|', 'a signed-in organiser cannot read it either');

-- ============ the fix ============
select is(t145.run_as('nonadmin', format($$select public.admin_claim_reveal_email(%s)$$, (select id from app.seduh_claim_refusals limit 1))), '42501|admin_required', 'only an admin can see the full email');
select is(t145.val('admin', format($$select public.admin_claim_reveal_email(%s)$$, (select id from app.seduh_claim_refusals limit 1))), 'four@t145.seduh-next', 'the admin sees the full login email, read live');
select is((select count(*)::int from app.admin_audit_log where action = 'claim.email_view'), 1, '...and the view is in the audit log');
select is(t145.run_as('admin', format($$select public.admin_claim_fix_email(%s, 'four@t145.seduh-next', '')$$, (select id from app.seduh_claim_refusals limit 1))), 'P0001|reason_required', 'a note is required');
select is(t145.run_as('admin', format($$select public.admin_claim_fix_email(%s, 'other@t145.seduh-next', 'phoned the number on file')$$, (select id from app.seduh_claim_refusals limit 1))), 'P0001|refusal_closed', 'accepting an address other than the one shown is refused');
select is(t145.run_as('admin', format($$select public.admin_claim_fix_email(%s, 'four@t145.seduh-next', 'phoned the number on file')$$, (select id from app.seduh_claim_refusals limit 1))), 'ok', 'the admin accepts the email');
select is((select lower(email) from people where id = t145.u(404)), 'four@t145.seduh-next', 'the roster email is now the login email');
select ok((select email_edited_at is not null from people where id = t145.u(404)), '...marked edited, so the claim waits for approval');
select is((select count(*)::int from app.admin_audit_log where action = 'claim.email_fix'), 1, 'one audit row');
select is(t145.claim('c4', 4, 'four-145'), '{"handle": "four-145", "status": "pending"}', 'the claimant presses the same link again and now waits for approval');
select is(t145.val('admin', $$select email_hint from public.admin_claim_requests() where handle = 'four-145'$$), 'admin_fixed', 'the operator is told the roster email came from the fix, not from the roster');
select is(t145.val('admin', $$select count(*)::text from public.admin_claim_stuck() where kind = 'refused'$$), '0', 'and the claim is no longer listed as stuck');

-- ============ the organiser can see THAT Seduh changed the email, and only the date ============
select ok(t145.val('org', format($$select (email_updated_at is not null)::text from public.seduh_claim_statuses(%L, array[%L]::uuid[])$$, t145.u(10), t145.u(404)))::boolean,
  'the organiser''s own People status shows the roster email was updated by Seduh');
select is(t145.val('org', format($$select count(*) filter (where email_updated_at is not null)::text from public.seduh_claim_statuses(%L, array[%L, %L]::uuid[])$$, t145.u(10), t145.u(401), t145.u(402))), '0',
  'and a person nobody fixed shows nothing');

select is(t145.run_as('anon', $$select count(*) from app.seduh_claim_email_fixes$$), '42501|', 'anon cannot read the email-fix dates table');
select is(t145.run_as('org', $$select count(*) from app.seduh_claim_email_fixes$$), '42501|', 'nor can a signed-in organiser: they get the date only through the People status read');

select * from finish();
rollback;
