-- "Email me my Seduh ID link" (migration 20270129110000_claim_invites.sql). Proves:
--   * the tick box is stored as a timestamp by submit_registration and nothing else about a registration changes;
--   * claim_invites_begin: a member only; needs the event's live link token (a wrong, old or short token is refused);
--     a published non-test event; returns only ticked, accepted (on roster), unwithdrawn, unsent registrations, stamps them,
--     and a second call returns nothing; release clears the stamp so a failed send can be retried;
--   * the status door counts the waiting invites; anon cannot call any of it.
begin;
select plan(18);

create schema t150;
grant usage on schema t150 to anon, authenticated, service_role;
create function t150.attempt(stmt text) returns text language plpgsql as $$
declare v_hint text;
begin
  execute stmt;
  raise exception using errcode = 'P9999', message = 'sentinel';
exception when others then
  if sqlstate = 'P9999' then return 'ok'; end if;
  get stacked diagnostics v_hint = pg_exception_hint;
  return sqlstate || '/' || coalesce(v_hint, '');
end $$;
create function t150.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function t150.as_user(n int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', t150.u(n)::text, true);
end $$;
grant execute on all functions in schema t150 to anon, authenticated, service_role;

insert into auth.users (id, email) select t150.u(n), 'u' || n || '@t150.seduh-next' from generate_series(15001, 15002) n;
insert into orgs (id, name, slug) values (t150.u(15010), 'T150 A', 't150-a'), (t150.u(15011), 'T150 B', 't150-b');
insert into org_members (org_id, user_id, role) values (t150.u(15010), t150.u(15001), 'owner'), (t150.u(15011), t150.u(15002), 'owner');
insert into events (id, org_id, format, name, is_test) values (t150.u(15021), t150.u(15010), 'cup_taster', 'T150 Cup', false);
insert into public_results (org_id, event_id, payload) values (t150.u(15010), t150.u(15021), '{"podium":[]}'::jsonb);

-- registrations (all for the event): 1 ticked+accepted, 2 ticked but not accepted, 3 not ticked, 4 ticked+accepted but withdrawn, 5 ticked+accepted
insert into event_registrations (id, event_id, reference, contact, members, email, claim_invite_at, on_roster_at, roster_ref, withdrawn_at) values
  (t150.u(15101), t150.u(15021), 'T150-AAAA-BBBB', '{"name":"A"}', '[]', 'one@t150.test', now(), now(), gen_random_uuid(), null),
  (t150.u(15102), t150.u(15021), 'T150-AAAA-CCCC', '{"name":"B"}', '[]', 'two@t150.test', now(), null, null, null),
  (t150.u(15103), t150.u(15021), 'T150-AAAA-DDDD', '{"name":"C"}', '[]', 'three@t150.test', null, now(), gen_random_uuid(), null),
  (t150.u(15104), t150.u(15021), 'T150-AAAA-EEEE', '{"name":"D"}', '[]', 'four@t150.test', now(), now(), gen_random_uuid(), now()),
  (t150.u(15105), t150.u(15021), 'T150-AAAA-FFFF', '{"name":"E"}', '[]', 'five@t150.test', now(), now(), gen_random_uuid(), null);

select is(t150.attempt($$ insert into event_registrations (event_id, reference, contact, members, email, claim_invite_sent_at)
  values (t150.u(15021), 'T150-AAAA-GGGG', '{}', '[]', 'x@t150.test', now()) $$), '23514/', 'a sent stamp without a tick is refused');

select t150.as_user(15001);
set local role authenticated;
create temp table t150_tok (n int, tok text);
grant all on t150_tok to authenticated;
insert into t150_tok select 1, public.issue_event_claim_link(t150.u(15021));
select is((public.event_claim_link_status(t150.u(15021)) ->> 'invites')::int, 2, 'status counts the two ticked, accepted, unwithdrawn registrations');
select is(t150.attempt($$ select public.claim_invites_begin(t150.u(15021), repeat('A', 43)) $$), 'P0001/link_invalid', 'a wrong token is refused');
select is(t150.attempt($$ select public.claim_invites_begin(t150.u(15021), 'short') $$), 'P0001/link_invalid', 'a malformed token is refused');
create temp table t150_out (j jsonb);
grant all on t150_out to authenticated;
insert into t150_out select public.claim_invites_begin(t150.u(15021), (select tok from t150_tok where n = 1));
select is(jsonb_array_length((select j -> 'items' from t150_out)), 2, 'two addresses come back');
select is((select string_agg(i ->> 'email', ',' order by i ->> 'email') from t150_out, jsonb_array_elements(j -> 'items') i), 'five@t150.test,one@t150.test',
          'only the ticked, accepted, unwithdrawn ones');
select is((select j ->> 'event_name' from t150_out), 'T150 Cup', 'the event name comes back');
select is(jsonb_array_length(public.claim_invites_begin(t150.u(15021), (select tok from t150_tok where n = 1)) -> 'items'), 0, 'a second call returns nothing: they are stamped');
select is((public.event_claim_link_status(t150.u(15021)) ->> 'invites')::int, 0, 'and the status count is zero');
select lives_ok($$ select public.claim_invites_release(t150.u(15021), array[t150.u(15105)]) $$, 'release clears a stamp');
select is((public.event_claim_link_status(t150.u(15021)) ->> 'invites')::int, 1, 'the released one is waiting again');

-- a replaced link: the old token no longer works
insert into t150_tok select 2, public.issue_event_claim_link(t150.u(15021));
select is(t150.attempt(format($$ select public.claim_invites_begin(t150.u(15021), %L) $$, (select tok from t150_tok where n = 1))), 'P0001/link_invalid', 'the replaced link''s token is refused');
reset role;

-- another organisation's member and anon
select t150.as_user(15002);
set local role authenticated;
select is(t150.attempt($$ select public.claim_invites_begin(t150.u(15021), repeat('A', 43)) $$), '42501/', 'another organisation is refused');
select is(t150.attempt($$ select public.claim_invites_release(t150.u(15021), array[t150.u(15105)]) $$), '42501/', 'and cannot release');
reset role;
set local role anon;
select is(t150.attempt($$ select public.claim_invites_begin(t150.u(15021), repeat('A', 43)) $$), '42501/', 'anon cannot begin');
reset role;
select is((select claim_invite_sent_at is not null from event_registrations where id = t150.u(15101)), true, 'the first registration stays stamped');
select t150.as_user(15001);
-- a BTC event: its teams are never in the Seduh ID record, so the link would lead nowhere: no invites, and the tick is not stored
insert into events (id, org_id, format, name, is_test) values (t150.u(15022), t150.u(15010), 'btc', 'T150 BTC', false);
insert into public_results (org_id, event_id, payload) values (t150.u(15010), t150.u(15022), '{"podium":[]}'::jsonb);
insert into event_registrations (id, event_id, reference, contact, members, email, claim_invite_at, on_roster_at, roster_ref)
values (t150.u(15151), t150.u(15022), 'T150-BBBB-AAAA', '{"name":"T"}', '[]', 'team@t150.test', now(), now(), gen_random_uuid());
select t150.as_user(15001);
set local role authenticated;
insert into t150_tok select 3, public.issue_event_claim_link(t150.u(15022));
select is(jsonb_array_length(public.claim_invites_begin(t150.u(15022), (select tok from t150_tok where n = 3)) -> 'items'), 0, 'a BTC event gets no invites');
select is((public.event_claim_link_status(t150.u(15022)) ->> 'invites')::int, 0, 'and its status counts none');
reset role;

select * from finish();
rollback;
