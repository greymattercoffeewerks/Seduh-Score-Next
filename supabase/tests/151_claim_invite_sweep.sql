-- The sweep behind "Email me my Seduh ID link" (migration 20270129120000_claim_invite_sweep.sql). Proves:
--   * only the service role may run the three functions (authenticated, anon and PUBLIC may not);
--   * begin mints a personal link ONLY for a ticked, accepted, unwithdrawn, unsent registration of a published, non-test
--     event (published at least 10 minutes ago) whose roster person has an ACTIVE identity with no open link of any kind;
--     a first-time competitor (no identity yet), an unticked registration and a person with an organiser's open link get none;
--   * the minted link is a 72 hour personal link with no issuer, only its hash is stored, and an audit row is written;
--   * begin does not mark anything sent: a second call mints nothing (the open link is respected); done marks sent;
--     revoke kills a just-minted link so the next run mints again; a sent registration is never swept again;
--   * once an identity exists for a first-timer, the next sweep picks them up.
begin;
select plan(16);

create schema t151;
grant usage on schema t151 to anon, authenticated, service_role;
create function t151.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid
$$;
grant execute on all functions in schema t151 to anon, authenticated, service_role;

insert into auth.users (id, email) values (t151.u(15101), 'u1@t151.seduh-next');
insert into orgs (id, name, slug) values (t151.u(15110), 'T151 A', 't151-a');
insert into org_members (org_id, user_id, role) values (t151.u(15110), t151.u(15101), 'owner');
insert into events (id, org_id, format, name, is_test) values
  (t151.u(15121), t151.u(15110), 'cup_taster', 'T151 Cup', false),
  (t151.u(15122), t151.u(15110), 'cup_taster', 'T151 Fresh Cup', false);
insert into public_results (org_id, event_id, payload, published_at) values
  (t151.u(15110), t151.u(15121), '{"podium":[]}'::jsonb, now() - interval '1 hour'),
  (t151.u(15110), t151.u(15122), '{"podium":[]}'::jsonb, now() - interval '2 minutes');

-- persons 1..4 of event 1 (1 has an ID, 2 has no ID yet, 3 has an ID and an organiser's open link, 4 has an ID but did not tick), person 5 in the fresh event
insert into app.seduh_identities (id, phone_e164, display_name, source, status)
select t151.u(15150 + n), '+67384' || lpad(n::text, 5, '0'), 'T151 Person ' || n, 'archive', 'active' from generate_series(1, 5) n;
insert into people (id, org_id, display_name, phone)
select t151.u(15130 + n), t151.u(15110), 'Person ' || n, '+67384' || lpad(n::text, 5, '0') from generate_series(1, 5) n;
select set_config('app.seduh_link_write', 'on', true);
update people p set global_person_id = t151.u(15150 + (right(p.id::text, 5)::int - 15130))
 where p.org_id = t151.u(15110) and right(p.id::text, 5)::int in (15131, 15133, 15134, 15135);
select set_config('app.seduh_link_write', '', true);
insert into event_entries (id, event_id, person_id, display_name)
select t151.u(15170 + n), case when n = 5 then t151.u(15122) else t151.u(15121) end, t151.u(15130 + n), 'Entrant ' || n from generate_series(1, 5) n;
insert into event_registrations (id, event_id, reference, contact, members, email, claim_invite_at, on_roster_at, roster_ref, withdrawn_at)
select t151.u(15180 + n), case when n = 5 then t151.u(15122) else t151.u(15121) end, 'T151-AAAA-' || repeat(chr(64 + n), 4), '{"name":"x"}', '[]',
       'p' || n || '@t151.test', case when n = 4 then null else now() end, now(), t151.u(15170 + n), null
  from generate_series(1, 5) n;
insert into app.seduh_claim_links (identity_id, org_id, issued_by, token_hash, expires_at)
values (t151.u(15153), t151.u(15110), t151.u(15101), app.seduh_claim_token_hash('organiser-link-t151'), now() + interval '24 hours');

-- ============ who may call ============
select is((select coalesce(string_agg(r, ',' order by r), 'none') from unnest(array['anon', 'authenticated', 'public']) r
            where has_function_privilege(r, 'public.claim_invites_sweep_begin(integer)', 'execute')
               or has_function_privilege(r, 'public.claim_invites_sweep_done(uuid[])', 'execute')
               or has_function_privilege(r, 'public.claim_invites_sweep_revoke(uuid[])', 'execute')), 'none',
          'anon, authenticated and PUBLIC may not run the sweep');
select is((has_function_privilege('service_role', 'public.claim_invites_sweep_begin(integer)', 'execute')
       and has_function_privilege('service_role', 'public.claim_invites_sweep_done(uuid[])', 'execute')
       and has_function_privilege('service_role', 'public.claim_invites_sweep_revoke(uuid[])', 'execute')), true, 'the service role may');

-- ============ begin ============
create temp table t151_out (n int, j jsonb);
insert into t151_out select 1, public.claim_invites_sweep_begin(50);
select is(jsonb_array_length((select j -> 'items' from t151_out where n = 1)), 1,
          'one registration is swept: not the first-timer, not the open organiser link, not the unticked, not the just-published event');
select is((select (j -> 'items' -> 0 ->> 'email') from t151_out where n = 1), 'p1@t151.test', 'it is the registrant who has an ID');
select is((select (j -> 'items' -> 0 ->> 'token') ~ '^[A-Za-z0-9_-]{43}$' from t151_out where n = 1), true, 'a one-time link token comes back');
select is((select count(*)::int from app.seduh_claim_links l
            where l.identity_id = t151.u(15151) and l.issued_by is null and l.event_link_id is null and l.used_at is null
              and l.token_hash = app.seduh_claim_token_hash((select j -> 'items' -> 0 ->> 'token' from t151_out where n = 1))
              and l.expires_at > now() + interval '71 hours' and l.expires_at <= now() + interval '72 hours'), 1,
          'a 72 hour personal link with no issuer exists, stored as a hash');
select is((select count(*)::int from app.seduh_claim_audit where action = 'claim_link.invite_mint' and identity_id = t151.u(15151)), 1, 'it is audited');
select is((select claim_invite_sent_at is null from event_registrations where id = t151.u(15181)), true, 'begin does not mark anything sent');
select is(jsonb_array_length(public.claim_invites_sweep_begin(50) -> 'items'), 0, 'a second run mints nothing: the open link is respected');

-- ============ revoke, done ============
select lives_ok(format($$ select public.claim_invites_sweep_revoke(array[%L::uuid]) $$, (select j -> 'items' -> 0 ->> 'link_id' from t151_out where n = 1)),
                'a failed send revokes the link it just minted');
select is(jsonb_array_length(public.claim_invites_sweep_begin(50) -> 'items'), 1, 'and the next run mints again');
select lives_ok($$ select public.claim_invites_sweep_revoke(array[(select id from app.seduh_claim_links where issued_by = t151.u(15101))]) $$,
                'revoke is called with an organiser-issued link');
select is((select revoked_at is null from app.seduh_claim_links where issued_by = t151.u(15101)), true, 'it never touches an organiser''s link');
select lives_ok($$ select public.claim_invites_sweep_done(array[t151.u(15181)]) $$, 'done marks the registration sent');
select is((select claim_invite_sent_at is not null from event_registrations where id = t151.u(15181)), true, 'sent is stamped');

-- ============ a first-timer once their ID exists ============
select set_config('app.seduh_link_write', 'on', true);
update people set global_person_id = t151.u(15152) where id = t151.u(15132);
select set_config('app.seduh_link_write', '', true);
update event_registrations set registered_at = now() - interval '1 day' where id = t151.u(15183);
select is((select j -> 'items' -> 0 ->> 'email' from (select public.claim_invites_sweep_begin(1) as j) q), 'p2@t151.test',
          'the first-timer is picked up as soon as their ID exists, even with limit 1 and an older skipped row ahead of them (the limit counts only eligible people)');

select * from finish();
rollback;
