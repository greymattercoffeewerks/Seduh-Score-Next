-- Results-only hosting, phase 1 (migration 20261230100000). Proves the contract of docs/specs/RESULTS-ONLY-HOSTING-BRIEF.md:
--   * the table is written by nobody directly (no API role holds a write privilege) and read only by the organisation's members,
--     without the reviewer's or submitter's id;
--   * submit_results_only: one refusal for a stranger, every hint code (consent_required, placings_invalid, placings_too_many,
--     name_required, event_invalid), the rebuilt placings (sorted, ties and gaps kept, country upper-cased, invisible text-direction
--     controls stripped, no extra key survives), 64 rows accepted and 65 refused, the event created concluded and never a test event;
--   * nothing publishes before a platform admin has approved the organisation's first submission; afterwards the organisation's
--     later submissions publish at once, an organisation with no approval still waits;
--   * the guard: a member cannot publish or rewrite a results-only event's public row (publish_event_results, a raw insert, a raw
--     update), but can still unpublish it; the service role and the owner are not blocked;
--   * admin_review_results_only: only a platform admin with a fresh second factor, decisions audited, a decided submission is final,
--     a rejection stays private and can be resubmitted;
--   * the published payload has exactly the keys of the brief (plus the two the stamp trigger adds) and queues nothing for Seduh ID;
--   * the plan key results_only_hosting exists, is free and unenforced.
begin;
select plan(117);

create schema t120;
grant usage on schema t120 to anon, authenticated, service_role;
create function t120.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000120' || lpad(n::text, 4, '0'))::uuid
$$;
create function t120.claims(uid uuid, aal text, totp_age int default null) returns void language plpgsql as $$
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
-- kind: anon | a (organiser of org A) | b (organiser of org B) | c (nobody) | admin | admin_aal1 | admin_stale | nonadmin
create function t120.as_kind(kind text) returns void language plpgsql as $$
begin
  if kind = 'anon' then
    perform set_config('role', 'anon', true);
    perform t120.claims(null, null);
  elsif kind = 'service' then
    perform set_config('role', 'service_role', true);
    perform t120.claims(null, null);
  else
    perform set_config('role', 'authenticated', true);
    if kind = 'a' then perform t120.claims(t120.u(1), 'aal1');
    elsif kind = 'b' then perform t120.claims(t120.u(2), 'aal1');
    elsif kind = 'c' then perform t120.claims(t120.u(3), 'aal1');
    elsif kind = 'admin' then perform t120.claims(t120.u(4), 'aal2', 10);
    elsif kind = 'admin_aal1' then perform t120.claims(t120.u(4), 'aal1');
    elsif kind = 'admin_stale' then perform t120.claims(t120.u(4), 'aal2', 7200);
    elsif kind = 'nonadmin' then perform t120.claims(t120.u(5), 'aal2', 10);
    else raise exception 'unknown caller kind %', kind;
    end if;
  end if;
end $$;
-- the SQLSTATE and hint a statement was refused with, or 'ok'
create function t120.run_as(kind text, stmt text) returns text language plpgsql as $$
declare res text; h text;
begin
  perform t120.as_kind(kind);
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
-- one value of a statement as text (the first column of the first row), run as `kind`
create function t120.at(id uuid) returns timestamptz language sql stable security definer as $$
  select submitted_at from public.results_only_submissions where results_only_submissions.id = $1 $$;
grant execute on function t120.at(uuid) to anon, authenticated, service_role;
create function t120.val(kind text, stmt text) returns text language plpgsql as $$
declare r text;
begin
  perform t120.as_kind(kind);
  execute stmt into r;
  perform set_config('role', 'none', true);
  return r;
end $$;
-- a submit_results_only call as `kind` for org A or B with a compact argument list; returns the jsonb answer as text
create function t120.submit(kind text, org uuid, ev uuid, event_json text, placings_json text, consent boolean default true)
returns text language plpgsql as $$
declare r text;
begin
  perform t120.as_kind(kind);
  r := public.submit_results_only(org, ev, event_json::jsonb, placings_json::jsonb, consent)::text;
  perform set_config('role', 'none', true);
  return r;
exception when others then
  perform set_config('role', 'none', true);
  raise;
end $$;
grant execute on function t120.claims(uuid, text, int), t120.as_kind(text), t120.run_as(text, text), t120.val(text, text),
  t120.submit(text, uuid, uuid, text, text, boolean) to anon, authenticated, service_role;

insert into auth.users (id, email) values
  (t120.u(1), 't120-a@test.seduh-next'), (t120.u(2), 't120-b@test.seduh-next'), (t120.u(3), 't120-c@test.seduh-next'),
  (t120.u(4), 't120-admin@test.seduh-next'), (t120.u(5), 't120-nonadmin@test.seduh-next');
insert into app.platform_admins (user_id, note) values (t120.u(4), 't120 admin');
insert into auth.sessions (id, user_id, aal) values (t120.u(4), t120.u(4), 'aal2'), (t120.u(5), t120.u(5), 'aal2');
insert into orgs (id, name, slug) values (t120.u(10), 'T120 Alpha', 't120-alpha'), (t120.u(11), 'T120 Beta', 't120-beta');
insert into org_members (org_id, user_id, role) values
  (t120.u(10), t120.u(1), 'organiser'), (t120.u(11), t120.u(2), 'organiser');
-- an ordinary Cup Taster event of org A (a results-only call must never touch it)
insert into events (id, org_id, format, name) values (t120.u(20), t120.u(10), 'cup_taster', 'T120 Cup Taster');

-- ============ the key ============
select is((select kind || '|' || coalesce(min_tier, 'none') || '|' || enforced::text from app.entitlement_keys where key = 'results_only_hosting'),
  'flag|none|false', 'the plan key results_only_hosting exists: a flag, free on Community, not enforced');
select is((select app.has_entitlement(t120.u(10), 'results_only_hosting')), true, 'and every organisation has it today');

-- ============ the table: nobody writes it directly, members read it without the reviewer ============
select is((select relrowsecurity from pg_class where oid = 'public.results_only_submissions'::regclass), true,
  'results_only_submissions has row-level security on');
select is(
  (select coalesce(string_agg(r.rolname || ':' || p.priv, ', ' order by r.rolname, p.priv), 'none')
     from pg_roles r cross join (values ('insert'), ('update'), ('delete'), ('truncate')) p(priv)
    where r.rolname in ('anon', 'authenticated', 'service_role')
      and has_table_privilege(r.rolname, 'public.results_only_submissions', p.priv)),
  'none', 'no API role can write the table (only the functions do)');
select is(
  (select coalesce(string_agg(r.rolname, ', '), 'none') from pg_roles r
    where r.rolname = 'anon' and (has_table_privilege(r.rolname, 'public.results_only_submissions', 'select')
       or has_any_column_privilege(r.rolname, 'public.results_only_submissions', 'select'))),
  'none', 'anon reads nothing of it');
select is(
  (select coalesce(string_agg(c.column_name, ', ' order by c.column_name), 'none')
     from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = 'results_only_submissions'
      and c.column_name in ('reviewed_by', 'consent_by', 'submitted_by')
      and has_column_privilege('authenticated', 'public.results_only_submissions', c.column_name, 'select')),
  'none', 'a member cannot read who reviewed, consented or submitted');
select is((select count(*)::int from pg_trigger t where t.tgrelid = 'public.results_only_submissions'::regclass
            and t.tgname = 'trg_results_only_submissions_parent_immutable' and not t.tgisinternal), 1,
  'the parent columns of a submission are frozen by a trigger');

-- ============ who may call what ============
select is(t120.run_as('anon', $$select public.submit_results_only(null, null, '{}'::jsonb, '[]'::jsonb, true)$$), '42501|',
  'anon cannot execute submit_results_only');
select is(t120.run_as('anon', $$select * from public.my_results_only_submissions(null)$$), '42501|', 'nor my_results_only_submissions');
select is(t120.run_as('a', $$select public.admin_review_results_only(gen_random_uuid(), 'approve', null, now())$$), '42501|admin_required',
  'an organiser is refused by the admin gate (admin_required), not by a missing grant');
select is(t120.run_as('c', format($$select public.submit_results_only(%L, null, '{"name":"x"}'::jsonb, '[{"place":1,"name":"y"}]'::jsonb, true)$$, t120.u(10))),
  '42501|', 'a signed-in stranger is refused: one refusal for "not a member"');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, '{"name":"x"}'::jsonb, '[{"place":1,"name":"y"}]'::jsonb, true)$$, t120.u(11))),
  '42501|', 'a member of A naming organisation B is refused the same way');
select is(t120.run_as('c', format($$select * from public.my_results_only_submissions(%L)$$, t120.u(10))), '42501|',
  'a stranger cannot list an organisation''s submissions');

-- ============ the refusals, each with its hint code ============
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, '{"name":"Final"}'::jsonb, '[{"place":1,"name":"Ana"}]'::jsonb, false)$$, t120.u(10))),
  '22023|consent_required', 'consent not ticked');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, '{"name":"Final"}'::jsonb, '[{"place":1,"name":"Ana"}]'::jsonb, null)$$, t120.u(10))),
  '22023|consent_required', 'consent null counts as not ticked');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, '{"name":"  "}'::jsonb, '[{"place":1,"name":"Ana"}]'::jsonb, true)$$, t120.u(10))),
  '22023|name_required', 'a blank event name');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, '{}'::jsonb, '[{"place":1,"name":"Ana"}]'::jsonb, true)$$, t120.u(10))),
  '22023|name_required', 'no event name');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, '{"name":"Final"}'::jsonb, '[{"place":1,"name":" "}]'::jsonb, true)$$, t120.u(10))),
  '22023|name_required', 'a blank competitor name');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, '{"name":"Final"}'::jsonb, '[]'::jsonb, true)$$, t120.u(10))),
  '22023|placings_invalid', 'no placings');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, '{"name":"Final"}'::jsonb, '{"place":1}'::jsonb, true)$$, t120.u(10))),
  '22023|placings_invalid', 'placings that are not a list');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, '{"name":"Final"}'::jsonb, '[{"place":0,"name":"A"}]'::jsonb, true)$$, t120.u(10))),
  '22023|placings_invalid', 'place 0');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, '{"name":"Final"}'::jsonb, '[{"place":1000,"name":"A"}]'::jsonb, true)$$, t120.u(10))),
  '22023|placings_invalid', 'place 1000');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, '{"name":"Final"}'::jsonb, '[{"place":1.5,"name":"A"}]'::jsonb, true)$$, t120.u(10))),
  '22023|placings_invalid', 'place 1.5');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, '{"name":"Final"}'::jsonb, '[{"place":"1","name":"A"}]'::jsonb, true)$$, t120.u(10))),
  '22023|placings_invalid', 'a place sent as text');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, '{"name":"Final"}'::jsonb, '[{"place":1,"name":"A","country":"BRN1"}]'::jsonb, true)$$, t120.u(10))),
  '22023|placings_invalid', 'a country that is not two letters');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, '{"name":"Final"}'::jsonb, '[{"place":1,"name":"A","team":5}]'::jsonb, true)$$, t120.u(10))),
  '22023|placings_invalid', 'a team that is not text');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, '{"name":"Final"}'::jsonb, jsonb_build_array(jsonb_build_object('place', 1, 'name', repeat('x', 121))), true)$$, t120.u(10))),
  '22023|placings_invalid', 'a competitor name of 121 characters');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, '{"name":"Final"}'::jsonb, jsonb_build_array(jsonb_build_object('place', 1, 'name', 'A' || chr(10) || 'B')), true)$$, t120.u(10))),
  '22023|placings_invalid', 'a competitor name with a line break');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, jsonb_build_object('name', repeat('x', 121)), '[{"place":1,"name":"A"}]'::jsonb, true)$$, t120.u(10))),
  '22023|event_invalid', 'an event name of 121 characters');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, '{"name":"Final","event_date":"2026-02-31"}'::jsonb, '[{"place":1,"name":"A"}]'::jsonb, true)$$, t120.u(10))),
  '22023|event_invalid', 'a date that does not exist');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, '{"name":"Final","venue":7}'::jsonb, '[{"place":1,"name":"A"}]'::jsonb, true)$$, t120.u(10))),
  '22023|event_invalid', 'a venue that is not text');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, '{"name":"Final"}'::jsonb, (select jsonb_agg(jsonb_build_object('place', g, 'name', 'N' || g)) from generate_series(1, 65) g), true)$$, t120.u(10))),
  '22023|placings_too_many', '65 placings');
select is((select count(*)::int from public.events where org_id = t120.u(10) and format = 'results_only'), 0,
  'none of the refused calls created an event');

-- ============ a first submission: created concluded, never a test event, waiting for review ============
create temp table t120_first on commit drop as
  select t120.submit('a', t120.u(10), null,
    '{"name":"  Brunei Leg Final ","event_date":"2027-01-17","venue":"The Hall","city":"Bandar","competition_name":"World Coffee Blending Competition"}',
    '[{"place":3,"name":"Cara","team":"Team C","country":"id"},
      {"place":1,"name":"Ana\u200f","team":null,"country":"BN","phone":"+6731234567"},
      {"place":2,"name":"Bo","country":" my "},
      {"place":2,"name":"Bea"},
      {"place":5,"name":"Eli","team":"","country":""}]')::jsonb as r;
select is((select r ->> 'status' from t120_first), 'submitted', 'the first submission of an organisation waits: status submitted');
select is((select r ->> 'published' from t120_first), 'false', '...and is not published');
select is((select e.format || '|' || e.status || '|' || e.is_test::text || '|' || (e.ended_via = 'concluded')::text || '|' || e.name
             from public.events e where e.id = (select (r ->> 'event_id')::uuid from t120_first)),
  'results_only|concluded|false|true|Brunei Leg Final', 'the event is results_only, concluded, ended, not a test, with the cleaned name');
select is((select count(*)::int from public.public_results where event_id = (select (r ->> 'event_id')::uuid from t120_first)), 0,
  'nothing is in public_results yet');
select is(
  (select s.placings from public.results_only_submissions s where s.event_id = (select (r ->> 'event_id')::uuid from t120_first)),
  '[{"name":"Ana","place":1,"team":null,"country":"BN"},
    {"name":"Bo","place":2,"team":null,"country":"MY"},
    {"name":"Bea","place":2,"team":null,"country":null},
    {"name":"Cara","place":3,"team":"Team C","country":"ID"},
    {"name":"Eli","place":5,"team":null,"country":null}]'::jsonb,
  'the placings are rebuilt: sorted by place then input order (a tie and a gap kept), the country upper-cased, the invisible direction mark and the extra key (phone) gone');

-- ============ members read their own organisation's rows; nobody writes directly ============
select is(t120.val('a', format($$select count(*)::text from public.my_results_only_submissions(%L)$$, t120.u(10))), '1',
  'my_results_only_submissions lists the organisation''s submission');
select is(t120.val('a', format($$select status || '|' || coalesce(review_note, 'none') from public.my_results_only_submissions(%L)$$, t120.u(10))),
  'submitted|none', '...with its status and no review note yet');
select is(t120.val('b', format($$select count(*)::text from public.results_only_submissions where org_id = %L$$, t120.u(10))), '0',
  'a member of B reads none of A''s rows from the table');
select is(t120.val('a', format($$select count(*)::text from public.results_only_submissions where org_id = %L$$, t120.u(10))), '1',
  'a member of A reads their own');
select is(t120.run_as('a', format($$update public.results_only_submissions set status = 'approved' where org_id = %L$$, t120.u(10))), '42501|',
  'a member cannot approve their own submission by writing the table');
select is(t120.run_as('a', format($$delete from public.results_only_submissions where org_id = %L$$, t120.u(10))), '42501|',
  'nor delete it');
select is(t120.run_as('a', format($$insert into public.results_only_submissions (org_id, event_id, placings, consent_at, consent_by, submitted_by)
  values (%L, %L, '[{"place":1}]'::jsonb, now(), %L, %L)$$, t120.u(10), t120.u(20), t120.u(1), t120.u(1))), '42501|',
  'nor insert one');

-- ============ the guard on public_results (before any review) ============
create temp table t120_ids on commit drop as
  select (r ->> 'event_id')::uuid as ev_a, (select id from public.results_only_submissions where event_id = (r ->> 'event_id')::uuid) as sub_a
    from t120_first;
select is(t120.run_as('a', format($$select public.publish_event_results(%L, %L, '{"podium":[]}'::jsonb)$$, t120.u(10), (select ev_a from t120_ids))),
  '42501|results_only_door_required', 'a member cannot skip the review with publish_event_results');
select is(t120.run_as('a', format($$insert into public.public_results (org_id, event_id, payload) values (%L, %L, '{}'::jsonb)$$, t120.u(10), (select ev_a from t120_ids))),
  '42501|results_only_door_required', 'nor with a raw insert');
select is(t120.run_as('a', format($$select public.publish_event_results(%L, %L, '{"podium":[]}'::jsonb)$$, t120.u(10), t120.u(20))), 'ok',
  'the guard leaves an ordinary Cup Taster event alone: it still publishes');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, %L, '{"name":"x"}'::jsonb, '[{"place":1,"name":"y"}]'::jsonb, true)$$, t120.u(10), t120.u(20))),
  'P0001|not_results_only', 'submit_results_only refuses an event that is not a results-only event (it is the organisation''s own, so past the organisation check)');
select is(t120.run_as('b', format($$select public.submit_results_only(%L, %L, '{"name":"x"}'::jsonb, '[{"place":1,"name":"y"}]'::jsonb, true)$$, t120.u(11), (select ev_a from t120_ids))),
  '42501|', 'a member of B cannot resubmit A''s event even naming their own organisation');

-- ============ the owner's review: the gate ============
select is(t120.run_as('nonadmin', format($$select public.admin_review_results_only(%1$L, 'approve', null, t120.at(%1$L))$$, (select sub_a from t120_ids))),
  '42501|admin_required', 'a signed-in person who is not a platform admin is refused');
select is(t120.run_as('admin_aal1', format($$select public.admin_review_results_only(%1$L, 'approve', null, t120.at(%1$L))$$, (select sub_a from t120_ids))),
  '42501|admin_mfa_required', 'an admin without the second factor is refused');
select is(t120.run_as('admin_stale', format($$select public.admin_review_results_only(%1$L, 'approve', null, t120.at(%1$L))$$, (select sub_a from t120_ids))),
  '42501|admin_mfa_required', 'an admin whose second factor is older than an hour is refused');
select is(t120.run_as('anon', format($$select public.admin_review_results_only(%1$L, 'approve', null, t120.at(%1$L))$$, (select sub_a from t120_ids))),
  '42501|', 'anon cannot execute it');
select is(t120.run_as('admin', format($$select public.admin_review_results_only(%1$L, 'maybe', null, t120.at(%1$L))$$, (select sub_a from t120_ids))),
  '22023|decision_invalid', 'a decision other than approve or reject');
select is(t120.run_as('admin', $$select public.admin_review_results_only(gen_random_uuid(), 'approve', null, now())$$),
  '22023|submission_not_found', 'a submission that does not exist');
select is((select status from public.results_only_submissions where id = (select sub_a from t120_ids)), 'submitted',
  'none of those refusals changed the submission');

-- ============ approve: published once, exact payload, audited, nothing queued for Seduh ID ============
-- a member edits the event row after submitting: what the owner approves, and what goes public, is the submitted copy
select lives_ok(format($$update public.events set name = 'Tampered after submit', venue = 'Elsewhere' where id = %L$$, (select ev_a from t120_ids)),
  'fixture: the event row is edited after the submission');
create temp table t120_feed on commit drop as select count(*)::int as n from app.seduh_feed_queue;
select is(t120.val('admin', format($$select (public.admin_review_results_only(%1$L, 'approve', 'Checked with the organiser', t120.at(%1$L)))->>'status'$$, (select sub_a from t120_ids))),
  'approved', 'a platform admin approves the first submission');
select is((select status || '|' || (reviewed_by = t120.u(4))::text || '|' || auto_approved::text || '|' || review_note
             from public.results_only_submissions where id = (select sub_a from t120_ids)),
  'approved|true|false|Checked with the organiser', 'the review names the admin and keeps the note');
select is((select count(*)::int from public.public_results where event_id = (select ev_a from t120_ids)), 1,
  'approving published exactly one public_results row');
select is(
  (select string_agg(k, ',' order by k) from public.public_results pr, jsonb_object_keys(pr.payload) k
    where pr.event_id = (select ev_a from t120_ids)),
  'city,competition_name,consent,event_date,event_name,format,org_name,org_slug,placings,source,venue',
  'the payload has exactly the keys of the brief (plus org_name and org_slug stamped by the existing trigger) and no phone, email or id');
select is(
  (select (payload - 'consent' - 'placings')::text from public.public_results where event_id = (select ev_a from t120_ids)),
  '{"city": "Bandar", "venue": "The Hall", "format": "results_only", "source": "organiser_reported", "org_name": "T120 Alpha", "org_slug": "t120-alpha", "event_date": "2027-01-17", "event_name": "Brunei Leg Final", "competition_name": "World Coffee Blending Competition"}',
  'its values: format, source organiser_reported, the event fields and the organisation''s own name');
select is(
  (select (payload -> 'consent' ->> 'by_role') || '|' || (jsonb_typeof(payload -> 'consent' -> 'at'))
     from public.public_results where event_id = (select ev_a from t120_ids)),
  'organiser|string', 'the consent record names the role and the time');
select is(
  (select payload -> 'placings' = s.placings from public.public_results pr
     join public.results_only_submissions s on s.event_id = pr.event_id where pr.event_id = (select ev_a from t120_ids)),
  true, 'the published placings are the reviewed ones');
select is((select published_by from public.public_results where event_id = (select ev_a from t120_ids)), t120.u(4),
  'published_by is the approving admin');
select is(t120.val('anon', format($$select payload ->> 'source' from public.public_results where event_id = %L$$, (select ev_a from t120_ids))),
  'organiser_reported', 'the public archive (anon) reads it, labelled organiser_reported');
select is((select count(*)::int from app.admin_audit_log
             where action = 'results_only.approve' and target_org_id = t120.u(10) and actor_id = t120.u(4)
               and detail ->> 'submission_id' = (select sub_a::text from t120_ids) and detail ->> 'note' = 'Checked with the organiser'), 1,
  'the approval is in the audit log (action, organisation, admin, submission, note)');
select is((select count(*)::int from app.seduh_feed_queue), (select n from t120_feed),
  'a results-only row queues nothing for the Seduh ID feed (it reads podium and standings, never placings)');
select is(t120.run_as('admin', format($$select public.admin_review_results_only(%1$L, 'reject', 'changed my mind', t120.at(%1$L))$$, (select sub_a from t120_ids))),
  'P0001|already_reviewed', 'a decided submission is final: it cannot be reviewed again');

-- ============ the guard after publishing ============
select is(t120.run_as('a', format($$update public.public_results set payload = '{"podium":[]}'::jsonb where event_id = %L$$, (select ev_a from t120_ids))),
  '42501|results_only_door_required', 'a member cannot rewrite a published results-only row');
select is((select payload ->> 'event_name' from public.public_results where event_id = (select ev_a from t120_ids)), 'Brunei Leg Final',
  '...and it is unchanged');
select lives_ok(format($$update public.public_results set published_at = now() where event_id = %L$$, (select ev_a from t120_ids)),
  'owner SQL (the table owner, a trusted role) is not blocked by the guard');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, %L, '{"name":"Again"}'::jsonb, '[{"place":1,"name":"y"}]'::jsonb, true)$$, t120.u(10), (select ev_a from t120_ids))),
  'P0001|submission_locked', 'an approved submission cannot be resubmitted');
select throws_ok(format($$update public.results_only_submissions set org_id = %L where id = %L$$, t120.u(11), (select sub_a from t120_ids)),
  '23001', null, 'a submission cannot be moved to another organisation (parent frozen)');

-- ============ afterwards the organisation's later submissions publish at once ============
create temp table t120_second on commit drop as
  select t120.submit('a', t120.u(10), null, '{"name":"Second Final"}', '[{"place":1,"name":"Dee"},{"place":2,"name":"Eve"}]')::jsonb as r;
select is((select r ->> 'status' || '|' || (r ->> 'published') from t120_second), 'approved|true',
  'an organisation with an approved submission publishes the next one at once');
select is((select s.auto_approved::text || '|' || (s.reviewed_by is null)::text || '|' || (s.reviewed_at is not null)::text
             from public.results_only_submissions s where s.event_id = (select (r ->> 'event_id')::uuid from t120_second)),
  'true|true|true', 'and records that the database approved it, not a person');
select is((select count(*)::int from public.public_results where event_id = (select (r ->> 'event_id')::uuid from t120_second)), 1,
  'it is in public_results');
select is((select count(*)::int from app.admin_audit_log where action like 'results_only.%' and target_org_id = t120.u(10)), 1,
  'an automatic approval writes no admin audit row (no admin acted)');

-- ============ an organisation nobody has approved still waits; a rejection stays private and can be resubmitted ============
create temp table t120_b on commit drop as
  select t120.submit('b', t120.u(11), null, '{"name":"Beta Final","venue":"Beta Hall"}', '[{"place":1,"name":"Fay"}]')::jsonb as r;
select is((select r ->> 'status' || '|' || (r ->> 'published') from t120_b), 'submitted|false',
  'organisation B, with no approved submission, waits even though A is trusted');
select is(t120.val('admin', format($$select (public.admin_review_results_only(%1$L, 'reject', 'Please add the date', t120.at(%1$L)))->>'status'$$,
    (select id from public.results_only_submissions where event_id = (select (r ->> 'event_id')::uuid from t120_b)))),
  'rejected', 'the admin rejects B''s submission with a note');
select is((select count(*)::int from public.public_results where event_id = (select (r ->> 'event_id')::uuid from t120_b)), 0,
  'a rejected submission stays private');
select is(t120.val('b', format($$select status || '|' || review_note from public.my_results_only_submissions(%L)$$, t120.u(11))),
  'rejected|Please add the date', 'B sees the rejection and the reason');
select is((select count(*)::int from app.admin_audit_log where action = 'results_only.reject' and target_org_id = t120.u(11)
             and detail ->> 'note' = 'Please add the date'), 1, 'the rejection is audited');
create temp table t120_b2 on commit drop as
  select t120.submit('b', t120.u(11), (select (r ->> 'event_id')::uuid from t120_b), '{"name":"Beta Final","event_date":"2027-01-16","venue":"Beta Hall"}',
    '[{"place":1,"name":"Fay"},{"place":2,"name":"Gus"}]')::jsonb as r;
select is((select r ->> 'event_id' = (select r ->> 'event_id' from t120_b) from t120_b2), true, 'a rejected submission is resubmitted on the same event');
select is(t120.val('b', format($$select status || '|' || coalesce(review_note, 'none') from public.my_results_only_submissions(%L)$$, t120.u(11))),
  'submitted|none', '...back to submitted, the old review note cleared');
select is((select e.event_date::text || '|' || jsonb_array_length(s.placings)::text from public.events e
             join public.results_only_submissions s on s.event_id = e.id where e.id = (select (r ->> 'event_id')::uuid from t120_b)),
  '2027-01-16|2', '...and the corrected date and placings are stored');
select is((select count(*)::int from public.public_results where event_id = (select (r ->> 'event_id')::uuid from t120_b)), 0,
  'an untrusted organisation''s resubmission is still not published');
select is((select count(*)::int from public.events where org_id = t120.u(11) and format = 'results_only'), 1,
  'a resubmission did not create a second event');

-- ============ the cap, and unpublishing ============
select is((select jsonb_array_length((select s.placings from public.results_only_submissions s where s.id = x.id))
             from (select id from public.results_only_submissions where org_id = t120.u(11) limit 1) x), 2, 'fixture check');
create temp table t120_64 on commit drop as
  select t120.submit('b', t120.u(11), null, '{"name":"Big field"}',
    (select jsonb_agg(jsonb_build_object('place', g, 'name', 'Competitor ' || g))::text from generate_series(1, 64) g))::jsonb as r;
select is((select jsonb_array_length(s.placings) from public.results_only_submissions s where s.event_id = (select (r ->> 'event_id')::uuid from t120_64)), 64,
  '64 placings are accepted');
select is(t120.run_as('a', format($$select public.unpublish_event_results(%L, %L)$$, t120.u(10), (select ev_a from t120_ids))), 'ok',
  'a member can still unpublish a results-only result');
select is((select count(*)::int from public.public_results where event_id = (select ev_a from t120_ids)), 0, '...and it is gone from the archive');
select is((select status from public.results_only_submissions where id = (select sub_a from t120_ids)), 'approved',
  'the submission keeps its approved status (the organiser took the page down; the record stays)');
select is(t120.run_as('a', format($$select public.publish_event_results(%L, %L, '{"podium":[]}'::jsonb)$$, t120.u(10), (select ev_a from t120_ids))),
  '42501|results_only_door_required', 'after unpublishing, a member still cannot put it back around the review');

select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, '{"name":"Final"}'::jsonb, '[{"name":"Ana"}]'::jsonb, true)$$, t120.u(10))),
  '22023|placings_invalid', 'a placing with no place at all is refused (not stored as null)');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, '{"name":"Final"}'::jsonb, '[{"place":null,"name":"Ana"}]'::jsonb, true)$$, t120.u(10))),
  '22023|placings_invalid', '...nor a null place');
select is(app.results_only_clean('A' || chr(x'061C'::int) || 'B' || chr(x'2028'::int) || 'C'), 'ABC',
  'the Arabic letter mark and the line separator are stripped like the other invisible direction controls');
-- the archive tick must never stub a results-only event
insert into app.archive_events (event_id, org_id, due_at)
  select (r ->> 'event_id')::uuid, t120.u(11), now() - interval '1 hour' from t120_b;
select is(app.archive_process_one((select (r ->> 'event_id')::uuid from t120_b)), 'skipped',
  'the archive tick skips a results-only event');
select is((select count(*)::int from public.public_results where event_id = (select (r ->> 'event_id')::uuid from t120_b)), 0,
  '...and publishes no stub around the review');
select is((select last_error from app.archive_events where event_id = (select (r ->> 'event_id')::uuid from t120_b)), 'results_only',
  '...recording why');

-- ============ review of what was opened: a changed submission is refused ============
select is(t120.run_as('admin', format($$select public.admin_review_results_only(%L, 'approve', null, now() - interval '1 day')$$,
    (select id from public.results_only_submissions where event_id = (select (r ->> 'event_id')::uuid from t120_b)))),
  'P0001|submission_changed', 'an admin who opened an older version of the submission is refused (submission_changed)');
select is(t120.run_as('admin', format($$select public.admin_review_results_only(%L, 'approve', null, null)$$,
    (select id from public.results_only_submissions where event_id = (select (r ->> 'event_id')::uuid from t120_b)))),
  'P0001|submission_changed', '...and one who names no version at all');
select is((select status from public.results_only_submissions where event_id = (select (r ->> 'event_id')::uuid from t120_b)), 'submitted',
  '...and nothing was decided');

-- ============ the stricter character set ============
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, '{"name":"Final"}'::jsonb, jsonb_build_array(jsonb_build_object('place', 1, 'name', 'A' || chr(173) || 'B')), true)$$, t120.u(10))),
  '22023|placings_invalid', 'a soft hyphen in a competitor name is refused');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, '{"name":"Final"}'::jsonb, jsonb_build_array(jsonb_build_object('place', 1, 'name', 'A' || chr(65039) || 'B')), true)$$, t120.u(10))),
  '22023|placings_invalid', 'a variation selector is refused');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, '{"name":"Final"}'::jsonb, jsonb_build_array(jsonb_build_object('place', 1, 'name', 'A' || chr(917569) || 'B')), true)$$, t120.u(10))),
  '22023|placings_invalid', 'a Unicode tag character is refused');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, '{"name":"Final"}'::jsonb, jsonb_build_array(jsonb_build_object('place', 1, 'name', 'A', 'team', 'T' || chr(133))), true)$$, t120.u(10))),
  '22023|placings_invalid', 'a C1 control in a team is refused');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, jsonb_build_object('name', 'Fi' || chr(173) || 'nal'), '[{"place":1,"name":"A"}]'::jsonb, true)$$, t120.u(10))),
  '22023|event_invalid', 'a soft hyphen in the event name is refused');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, null, jsonb_build_object('name', 'Final', 'venue', 'V' || chr(917569)), '[{"place":1,"name":"A"}]'::jsonb, true)$$, t120.u(10))),
  '22023|event_invalid', 'a tag character in the venue is refused');

-- ============ resubmitting an approved result once the organiser has unpublished it ============
select is(t120.run_as('a', format($$select public.submit_results_only(%L, %L, '{"name":"Brunei Leg Final (corrected)"}'::jsonb, '[{"place":1,"name":"Ana"}]'::jsonb, true)$$, t120.u(10), (select ev_a from t120_ids))),
  'ok', 'an approved submission whose public row is gone can be resubmitted');
select is((select status || '|' || (reviewed_at is null)::text || '|' || (reviewed_by is null)::text from public.results_only_submissions where id = (select sub_a from t120_ids)),
  'submitted|true|true', '...and goes back to submitted, with the old review cleared (the review gate applies again)');
select is((select count(*)::int from public.public_results where event_id = (select ev_a from t120_ids)), 0, '...and is not published until reviewed');
select is(t120.val('admin', format($$select (public.admin_review_results_only(%1$L, 'approve', 'Re-checked', t120.at(%1$L)))->>'status'$$, (select sub_a from t120_ids))),
  'approved', 'the admin approves the new version');
select is((select payload ->> 'event_name' from public.public_results where event_id = (select ev_a from t120_ids)), 'Brunei Leg Final (corrected)',
  '...and the corrected version is published');
select is(t120.run_as('a', format($$select public.submit_results_only(%L, %L, '{"name":"Again"}'::jsonb, '[{"place":1,"name":"y"}]'::jsonb, true)$$, t120.u(10), (select ev_a from t120_ids))),
  'P0001|submission_locked', 'while it is published it is locked again');

-- ============ no notes on results-only rows in the first release ============
select is(t120.run_as('a', format($$select public.set_results_note(%L, %L, 'A note')$$, t120.u(10), (select ev_a from t120_ids))),
  '42501|results_only_door_required', 'set_results_note is refused on a published results-only row');

select * from finish();
rollback;
