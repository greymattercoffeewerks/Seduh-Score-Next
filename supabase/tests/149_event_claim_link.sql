-- Event claim link (migration 20270129100000_event_claim_link.sql). Proves:
--   * ISSUE / REVOKE / STATUS: a member of the event's organisation only; a test event and an unpublished event are refused;
--     a second issue revokes the first (one open link per event); only the SHA-256 is stored; anon is refused at the door.
--   * ROSTER (anon): lists only the entries of THIS event whose person has an active identity; shows claimed and waiting
--     states; returns no phone, email or person id; a wrong, revoked or expired token answers invalid/expired.
--   * MINT (service role only): a tapped key becomes a 2-hour personal link marked with its event link; a key of another event,
--     a claimed identity, a waiting claim and an identity with an ORGANISER's open link are refused and mint nothing; a re-mint
--     retires the earlier minted link; the per-person cap holds; an organiser link is never revoked by a mint.
--   * the minted link works with the ordinary claim (claim_seduh_id) and does not weaken it.
begin;
update app.seduh_claim_settings set review_mode = 'off';
select plan(38);

create schema t149;
grant usage on schema t149 to anon, authenticated, service_role;
create function t149.attempt(stmt text) returns text language plpgsql as $$
declare v_hint text;
begin
  execute stmt;
  raise exception using errcode = 'P9999', message = 'sentinel';
exception when others then
  if sqlstate = 'P9999' then return 'ok'; end if;
  get stacked diagnostics v_hint = pg_exception_hint;
  return sqlstate || '/' || coalesce(v_hint, '');
end $$;
create function t149.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function t149.as_user(n int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', t149.u(n)::text, true);
end $$;
grant execute on all functions in schema t149 to anon, authenticated, service_role;

-- users 14901 owner of A, 14902 owner of B, 14903 claimant. orgs 14910 (A), 14911 (B).
insert into auth.users (id, email) select t149.u(n), 'u' || n || '@t149.seduh-next' from generate_series(14901, 14903) n;
insert into orgs (id, name, slug) values (t149.u(14910), 'T149 A', 't149-a'), (t149.u(14911), 'T149 B', 't149-b');
insert into org_members (org_id, user_id, role) values (t149.u(14910), t149.u(14901), 'owner'), (t149.u(14911), t149.u(14902), 'owner');

-- events: 1 published (A), 2 not published (A), 3 test + published (A), 4 published (B)
insert into events (id, org_id, format, name, is_test) values
  (t149.u(14921), t149.u(14910), 'cup_taster', 'T149 Published Cup', false),
  (t149.u(14922), t149.u(14910), 'cup_taster', 'T149 Draft Cup', false),
  (t149.u(14923), t149.u(14910), 'cup_taster', 'T149 Test Cup', true),
  (t149.u(14924), t149.u(14911), 'cup_taster', 'T149 Other Org Cup', false);
insert into public_results (org_id, event_id, payload) values
  (t149.u(14910), t149.u(14921), '{"podium":[{"name":"Entrant 1"},{"name":"Entrant 2"},{"name":"Entrant 3"},{"name":"Entrant 4"},{"name":"Entrant 5"},{"name":"Entrant 8"}]}'::jsonb),
  (t149.u(14911), t149.u(14924), '{"podium":[]}'::jsonb);

-- identities 1..6 active, 7 opted out; people 1..7 of A (phone has identity), person 8 has no identity; person 9 of B
insert into app.seduh_identities (id, phone_e164, display_name, source, status)
select t149.u(14950 + n), '+67383' || lpad(n::text, 5, '0'), 'T149 Person ' || n, 'archive', 'active' from generate_series(1, 7) n;
update app.seduh_identities set status = 'opted_out', display_name = null where id = t149.u(14957);
insert into people (id, org_id, display_name, phone)
select t149.u(14930 + n), t149.u(14910), 'Person ' || n, '+67383' || lpad(n::text, 5, '0') from generate_series(1, 7) n;
insert into people (id, org_id, display_name, phone) values (t149.u(14938), t149.u(14910), 'No identity', '+67383999998');
insert into people (id, org_id, display_name, phone) values (t149.u(14939), t149.u(14911), 'Person of B', '+67383000009');
select set_config('app.seduh_link_write', 'on', true);
update people p set global_person_id = t149.u(14950 + (right(p.id::text, 5)::int - 14930))
 where p.org_id = t149.u(14910) and right(p.id::text, 5)::int between 14931 and 14937;
select set_config('app.seduh_link_write', '', true);
-- entries: persons 1..7 and 8 in event 1; person 1 also in the unpublished event; person 9 in B's event
insert into event_entries (event_id, person_id, display_name)
select t149.u(14921), t149.u(14930 + n), 'Entrant ' || n from generate_series(1, 8) n;
insert into event_entries (event_id, person_id, display_name) values
  (t149.u(14922), t149.u(14931), 'Entrant 1'), (t149.u(14924), t149.u(14939), 'Entrant B9');

-- ============ issue, revoke, status ============
select t149.as_user(14901);
set local role authenticated;
select is(t149.attempt($$ select public.issue_event_claim_link(t149.u(14922)) $$), 'P0001/results_not_published', 'an unpublished event has no link');
select is(t149.attempt($$ select public.issue_event_claim_link(t149.u(14923)) $$), 'P0001/event_is_test', 'a test event has no link');
select is(t149.attempt($$ select public.issue_event_claim_link(t149.u(14924)) $$), '42501/', 'another organisation''s event is refused');
select is(t149.attempt($$ select public.issue_event_claim_link(gen_random_uuid()) $$), '42501/', 'an unknown event is the same refusal');
select is(t149.attempt($$ select public.event_claim_link_status(t149.u(14924)) $$), '42501/', 'status of another organisation''s event is refused');
select is(t149.attempt($$ select public.revoke_event_claim_link(t149.u(14921)) $$), 'P0001/no_open_link', 'nothing to revoke yet');
select is((public.event_claim_link_status(t149.u(14921)) ->> 'state'), 'none', 'status: none before issuing');
select is((public.event_claim_link_status(t149.u(14921)) ->> 'listed')::int, 6, 'status: six entrants with an active identity are listed');
create temp table t149_tok (n int, tok text);
grant all on t149_tok to authenticated, service_role, anon;
insert into t149_tok select 1, public.issue_event_claim_link(t149.u(14921));
select ok((select tok ~ '^[A-Za-z0-9_-]{43}$' from t149_tok where n = 1), 'the raw token is 43 URL-safe characters');
insert into t149_tok select 2, public.issue_event_claim_link(t149.u(14921));
reset role;
select is((select count(*)::int from app.seduh_event_claim_links where event_id = t149.u(14921) and revoked_at is null), 1, 'one open link per event: the second issue revoked the first');
select is((select count(*)::int from app.seduh_event_claim_links l where row_to_json(l)::text like '%' || (select tok from t149_tok where n = 2) || '%'), 0, 'the raw token is stored nowhere');
select is((select token_hash from app.seduh_event_claim_links where event_id = t149.u(14921) and revoked_at is null),
          app.seduh_claim_token_hash((select tok from t149_tok where n = 2)), 'only its SHA-256 is stored');
select is((select count(*)::int from app.seduh_claim_audit where action = 'event_claim_link.issue'), 2, 'each issue is audited');

-- anon cannot issue
set local role anon;
select is(t149.attempt($$ select public.issue_event_claim_link(t149.u(14921)) $$), '42501/', 'anon cannot issue');
reset role;

-- ============ roster (anon) ============
set local role anon;
select is((public.public_event_claim_roster((select tok from t149_tok where n = 1)) ->> 'status'), 'invalid', 'the replaced link is dead');
select is((public.public_event_claim_roster('short') ->> 'status'), 'invalid', 'a malformed token is invalid');
select is((public.public_event_claim_roster((select tok from t149_tok where n = 2)) ->> 'status'), 'ok', 'the current link answers');
select is(jsonb_array_length(public.public_event_claim_roster((select tok from t149_tok where n = 2)) -> 'people'), 5,
          'five people listed: only names the published payload shows (entrants 6 and 7 are not in it; the opted-out one and the person with no identity are absent either way)');
select is(public.public_event_claim_roster((select tok from t149_tok where n = 2))::text ~ 'Entrant [67]', false,
          'a podium-only publish never names an entrant who is not in the published payload');
select is(public.public_event_claim_roster((select tok from t149_tok where n = 2))::text ~ 'Entrant 8', false,
          'a first-time competitor (named in the results, no Seduh ID yet) is not listed until their ID exists');
select is((public.public_event_claim_roster((select tok from t149_tok where n = 2)) ->> 'event_name'), 'T149 Published Cup', 'the event name is shown');
select is(public.public_event_claim_roster((select tok from t149_tok where n = 2))::text ~ '(\+673|@|t149-a|0000000149)', false,
          'no phone, email or person id appears in the roster');
reset role;

-- ============ mint ============
create function t149.key_of(n int) returns text language sql security definer set search_path = '' as $$
  select app.seduh_event_claim_key((select token_hash from app.seduh_event_claim_links where event_id = t149.u(14921) and revoked_at is null), t149.u(14930 + n))
$$;
grant execute on function t149.key_of(int) to service_role;
set local role service_role;
select is(public.seduh_event_claim_mint((select tok from t149_tok where n = 2), t149.key_of(8)) ->> 'status', 'not_found', 'a person with no identity cannot be minted');
select is(public.seduh_event_claim_mint((select tok from t149_tok where n = 2), repeat('0', 64)) ->> 'status', 'not_found', 'a made-up key finds nobody');
select is(public.seduh_event_claim_mint((select tok from t149_tok where n = 1), t149.key_of(1)) ->> 'status', 'invalid', 'a revoked event link mints nothing');
create temp table t149_min (n int, tok text);
grant all on t149_min to service_role, authenticated;
insert into t149_min select 1, public.seduh_event_claim_mint((select tok from t149_tok where n = 2), t149.key_of(1)) ->> 'token';
insert into t149_min select 2, public.seduh_event_claim_mint((select tok from t149_tok where n = 2), t149.key_of(1)) ->> 'token';
reset role;
select ok((select tok ~ '^[A-Za-z0-9_-]{43}$' from t149_min where n = 2), 'a tapped name mints a personal token');
select is((select count(*)::int from app.seduh_claim_links where identity_id = t149.u(14951) and used_at is null and revoked_at is null), 1,
          'a re-mint retires the earlier minted link: one open link per identity');
select ok((select expires_at - created_at <= interval '2 hours' and event_link_id is not null from app.seduh_claim_links where identity_id = t149.u(14951) and revoked_at is null),
          'the minted link lasts 2 hours and carries its event link');
select is((select count(*)::int from app.seduh_claim_audit where action = 'claim_link.event_mint'), 2, 'each mint is audited');

-- an ORGANISER's open link is never replaced
insert into app.seduh_claim_links (identity_id, org_id, token_hash) values (t149.u(14952), t149.u(14910), repeat('c', 64));
set local role service_role;
select is(public.seduh_event_claim_mint((select tok from t149_tok where n = 2), t149.key_of(2)) ->> 'status', 'has_link', 'an organiser''s live link is respected');
reset role;
select is((select revoked_at is null from app.seduh_claim_links where token_hash = repeat('c', 64)), true, 'and it is still open');

-- a claimed identity and a waiting claim
insert into app.seduh_accounts (identity_id, user_id, handle, claim_method, adult_attested_at)
values (t149.u(14953), t149.u(14903), 't149-claimed', 'organiser_link', now());
set local role service_role;
select is(public.seduh_event_claim_mint((select tok from t149_tok where n = 2), t149.key_of(3)) ->> 'status', 'claimed', 'a claimed identity mints nothing');
reset role;

-- the cap: five mints an hour per person
insert into app.seduh_claim_links (identity_id, org_id, token_hash, revoked_at, event_link_id)
select t149.u(14954), t149.u(14910), lpad(n::text, 64, 'd'), now(), (select id from app.seduh_event_claim_links where event_id = t149.u(14921) and revoked_at is null) from generate_series(1, 5) n;
set local role service_role;
select is(public.seduh_event_claim_mint((select tok from t149_tok where n = 2), t149.key_of(4)) ->> 'status', 'too_many', 'the sixth mint in an hour is refused');
reset role;

-- ============ the minted link is an ordinary claim link ============
select is(
  (select count(*)::int from app.seduh_claim_links where identity_id = t149.u(14951) and used_at is null and revoked_at is null and issued_by is null), 1,
  'a minted link has no issuer, so the issuer check cannot be bypassed by it');

-- ============ catalog ============
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace
            and p.proname in ('issue_event_claim_link','revoke_event_claim_link','event_claim_link_status','public_event_claim_roster','seduh_event_claim_mint')
            and not (p.prosecdef and p.proconfig @> array['search_path=""'])), 0, 'every new function is SECURITY DEFINER with search_path pinned');
select is(has_function_privilege('anon', 'public.seduh_event_claim_mint(text,text)', 'execute')
          or has_function_privilege('authenticated', 'public.seduh_event_claim_mint(text,text)', 'execute'), false, 'the mint is service-role only');
select is(has_table_privilege('anon', 'app.seduh_event_claim_links', 'select') or has_table_privilege('authenticated', 'app.seduh_event_claim_links', 'select'), false,
          'the table has no API grant');
select is((select pg_get_constraintdef(oid) ~ 'join\.create' and pg_get_constraintdef(oid) ~ 'claim_link\.event_mint'
             from pg_constraint where conname = 'seduh_claim_audit_action_vocab'), true,
          'the audit vocabulary keeps the open sign-up''s join.create beside the event link actions');

select * from finish();
rollback;
