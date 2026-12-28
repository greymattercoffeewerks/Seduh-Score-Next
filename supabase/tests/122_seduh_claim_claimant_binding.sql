-- F-01 (security review 2026-12-20): the claimant of a Seduh ID link must be the person, not the organisation that holds the link
-- (migration 20270101100000_seduh_claim_claimant_binding.sql). Proves:
--   * the organiser who issued a link cannot claim it, and the link stays open and no account is made;
--   * another member of the issuing organisation cannot claim it either;
--   * a member of ANOTHER organisation that holds a person linked to the same identity cannot claim it;
--   * an unrelated login can claim when the roster holds no email (the legitimate path is unchanged);
--   * when a roster person has an email: a different confirmed email is refused (email_mismatch), a matching one with an
--     UNCONFIRMED address is refused, a matching confirmed one (any letter case) claims;
--   * the helper is executable by no API role; the rollback block removes it.
begin;
-- these tests prove the claim itself; the operator-approval step has its own file (123)
update app.seduh_claim_settings set review_mode = 'off';
select plan(18);

create schema t122;
grant usage on schema t122 to authenticated;
create function t122.u(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
create function t122.as_user(n int) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', t122.u(n)::text, true); perform set_config('request.jwt.claims', '{"role":"authenticated","amr":[{"method":"otp"}]}', true); end $$;
create function t122.attempt(stmt text) returns text language plpgsql as $$
declare v_hint text;
begin
  execute stmt;
  raise exception using errcode = 'P9999', message = 'sentinel';
exception when others then
  if sqlstate = 'P9999' then return 'ok'; end if;
  get stacked diagnostics v_hint = pg_exception_hint;
  return sqlstate || '/' || coalesce(v_hint, '');
end $$;
create function t122.claim(tok text, handle text) returns text language plpgsql as $$
declare v_hint text; v_res jsonb;
begin
  v_res := public.claim_seduh_id(tok, handle, true);
  -- the two refusals an admin can act on are ANSWERED, not raised (20270122100000): report them as the same text as before
  if v_res ->> 'status' = 'refused' then return 'P0001/' || (v_res ->> 'hint'); end if;
  return 'ok';
exception when others then
  get stacked diagnostics v_hint = pg_exception_hint;
  return sqlstate || '/' || coalesce(v_hint, '');
end $$;
grant execute on all functions in schema t122 to authenticated;

-- users: 12201 owner A (issuer), 12202 organiser A, 12203 owner B, 12204 and 12208 outsiders, 12205 matching email, 12206 wrong email,
-- 12207 matching email but UNCONFIRMED
insert into auth.users (id, email, email_confirmed_at)
select t122.u(n), 'u' || n || '@t122.seduh-next', now() from generate_series(12201, 12209) n;
update auth.users set email = 'Aisha@T122.Seduh-Next' where id = t122.u(12205);
update auth.users set email = 'aisha@t122.seduh-next', email_confirmed_at = null where id = t122.u(12207);
insert into orgs (id, name, slug) values (t122.u(12210), 'T122 A', 't122-a'), (t122.u(12211), 'T122 B', 't122-b'), (t122.u(12212), 'T122 C', 't122-c');
insert into org_members (org_id, user_id, role) values
  (t122.u(12210), t122.u(12201), 'owner'), (t122.u(12210), t122.u(12202), 'organiser'), (t122.u(12211), t122.u(12203), 'owner'), (t122.u(12212), t122.u(12209), 'owner');
insert into app.seduh_identities (id, phone_e164, display_name, source, status)
select t122.u(12300 + n), '+67312' || lpad(n::text, 5, '0'), 'T122 Person ' || n, 'archive', 'active' from generate_series(1, 4) n;
insert into people (id, org_id, display_name, phone, email) values
  (t122.u(12401), t122.u(12210), 'P1', '+6731200001', null),
  (t122.u(12402), t122.u(12210), 'P2 in A', '+6731200002', null),
  (t122.u(12412), t122.u(12211), 'P2 in B', '+6731200002', null),
  (t122.u(12403), t122.u(12210), 'P3', '+6731200003', 'aisha@t122.seduh-next'),
  (t122.u(12404), t122.u(12210), 'P4', '+6731200004', null);
select set_config('app.seduh_link_write', 'on', true);
update people set global_person_id = t122.u(12301) where id = t122.u(12401);
update people set global_person_id = t122.u(12302) where id in (t122.u(12402), t122.u(12412));
update people set global_person_id = t122.u(12303) where id = t122.u(12403);
update people set global_person_id = t122.u(12304) where id = t122.u(12404);
select set_config('app.seduh_link_write', '', true);

set local role authenticated;
select t122.as_user(12201);
select set_config('t122.t1', public.issue_seduh_claim_link(t122.u(12401)), false);
select set_config('t122.t2', public.issue_seduh_claim_link(t122.u(12402)), false);
select set_config('t122.t3', public.issue_seduh_claim_link(t122.u(12403)), false);
select set_config('t122.t4', public.issue_seduh_claim_link(t122.u(12404)), false);

-- ============ organisations cannot claim ============
select is(t122.claim(current_setting('t122.t1'), 'own-claim-122'), 'P0001/organiser_cannot_claim', 'the issuer cannot claim their own link');
select t122.as_user(12202);
select is(t122.claim(current_setting('t122.t1'), 'own-claim-122'), 'P0001/organiser_cannot_claim', 'another member of the issuing organisation cannot claim it');
select t122.as_user(12203);
select is(t122.claim(current_setting('t122.t2'), 'own-claim-122'), 'P0001/organiser_cannot_claim', 'a member of ANOTHER organisation that holds a person with this identity cannot claim it');
reset role;
select is((select count(*)::int from app.seduh_accounts where identity_id between t122.u(12301) and t122.u(12304)), 0, 'none of the refusals made an account');
select is((select count(*)::int from app.seduh_claim_links where identity_id between t122.u(12301) and t122.u(12304) and used_at is null and revoked_at is null), 4,
  '...and every link is still open');

-- ============ the legitimate person, no roster email ============
set local role authenticated;
select t122.as_user(12204);
select is(t122.claim(current_setting('t122.t1'), 'person-one-122'), 'ok', 'an unrelated login claims when the roster holds no email');
select t122.as_user(12208);
select is(t122.claim(current_setting('t122.t2'), 'person-two-122'), 'ok', 'and for an identity held by two organisations');

-- ============ the roster email binds the claim ============
select t122.as_user(12206);
select is(t122.claim(current_setting('t122.t3'), 'wrong-mail-122'), 'P0001/email_mismatch', 'a different confirmed email: email_mismatch');
select t122.as_user(12207);
select is(t122.claim(current_setting('t122.t3'), 'wrong-mail-122'), 'P0001/email_mismatch', 'the matching email but UNCONFIRMED: email_mismatch');
reset role;
select is((select count(*)::int from app.seduh_accounts where identity_id = t122.u(12303)), 0, 'neither made an account');
set local role authenticated;
select t122.as_user(12205);
select is(t122.claim(current_setting('t122.t3'), 'right-mail-122'), 'ok', 'the matching confirmed email, in another letter case, claims');
reset role;
select is((select count(*)::int from app.seduh_accounts where user_id in (t122.u(12204), t122.u(12208), t122.u(12205))), 3, 'three accounts in all');
select is((select count(*)::int from app.seduh_claim_audit where action = 'claim.complete' and identity_id between t122.u(12301) and t122.u(12303)), 3,
  'three claim.complete audit rows, refusals wrote none');

-- ============ ACL and rollback ============
select is((select count(*)::int from pg_proc p where p.pronamespace = 'app'::regnamespace and p.proname = 'seduh_claim_check_claimant'
            and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute'))), 0,
  'the helper is executable by no API role');
select ok((select p.prosecdef and p.proconfig @> array['search_path=""'] from pg_proc p where p.pronamespace = 'app'::regnamespace and p.proname = 'seduh_claim_check_claimant'),
  'the helper is SECURITY DEFINER with search_path pinned');
select ok((select position('seduh_claim_check_claimant' in pg_get_functiondef('public.claim_seduh_id(text,text,boolean)'::regprocedure)) > 0), 'claim_seduh_id calls the check');
savepoint rollback_block;
drop function if exists app.seduh_claim_check_claimant(uuid, uuid, uuid, uuid) cascade;
select is((select count(*)::int from pg_proc where proname = 'seduh_claim_check_claimant'), 0, 'the rollback block removes the helper (claim_seduh_id is restored by re-running 20261119)');
rollback to savepoint rollback_block;
select is((select count(*)::int from pg_proc where proname = 'seduh_claim_check_claimant'), 1, '(rolled back again: the helper is there)');

select * from finish();
rollback;
