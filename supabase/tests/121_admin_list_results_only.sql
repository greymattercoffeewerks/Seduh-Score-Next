-- Results-only hosting: public.admin_list_results_only(p_status), the review list for the admin console.
--   * only a platform admin with a fresh second factor reads it (anon, a non-admin, aal1 and a stale TOTP are all refused)
--   * a bad status is refused with status_invalid; the default is 'submitted'
--   * a submitted row comes back with names and places only, none of consent_by, submitted_by, reviewed_by
--   * the submitted_at text handed back to admin_review_results_only unchanged approves it; a stale one gives submission_changed
--   * oldest first, filtered by status, 200 rows at most
begin;
select plan(22);

create schema t121;
grant usage on schema t121 to anon, authenticated, service_role;
create function t121.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000121' || lpad(n::text, 4, '0'))::uuid
$$;
create function t121.claims(uid uuid, aal text, totp_age int default null) returns void language plpgsql as $$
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
create function t121.as_kind(kind text) returns void language plpgsql as $$
begin
  if kind = 'anon' then
    perform set_config('role', 'anon', true);
    perform t121.claims(null, null);
  elsif kind = 'service' then
    perform set_config('role', 'service_role', true);
    perform t121.claims(null, null);
  else
    perform set_config('role', 'authenticated', true);
    if kind = 'a' then perform t121.claims(t121.u(1), 'aal1');
    elsif kind = 'b' then perform t121.claims(t121.u(2), 'aal1');
    elsif kind = 'c' then perform t121.claims(t121.u(3), 'aal1');
    elsif kind = 'admin' then perform t121.claims(t121.u(4), 'aal2', 10);
    elsif kind = 'admin_aal1' then perform t121.claims(t121.u(4), 'aal1');
    elsif kind = 'admin_stale' then perform t121.claims(t121.u(4), 'aal2', 7200);
    elsif kind = 'nonadmin' then perform t121.claims(t121.u(5), 'aal2', 10);
    else raise exception 'unknown caller kind %', kind;
    end if;
  end if;
end $$;
-- the SQLSTATE and hint a statement was refused with, or 'ok'
create function t121.run_as(kind text, stmt text) returns text language plpgsql as $$
declare res text; h text;
begin
  perform t121.as_kind(kind);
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
create function t121.at(id uuid) returns timestamptz language sql stable security definer as $$
  select submitted_at from public.results_only_submissions where results_only_submissions.id = $1 $$;
grant execute on function t121.at(uuid) to anon, authenticated, service_role;
create function t121.val(kind text, stmt text) returns text language plpgsql as $$
declare r text;
begin
  perform t121.as_kind(kind);
  execute stmt into r;
  perform set_config('role', 'none', true);
  return r;
end $$;
-- a submit_results_only call as `kind` for org A or B with a compact argument list; returns the jsonb answer as text
create function t121.submit(kind text, org uuid, ev uuid, event_json text, placings_json text, consent boolean default true)
returns text language plpgsql as $$
declare r text;
begin
  perform t121.as_kind(kind);
  r := public.submit_results_only(org, ev, event_json::jsonb, placings_json::jsonb, consent)::text;
  perform set_config('role', 'none', true);
  return r;
exception when others then
  perform set_config('role', 'none', true);
  raise;
end $$;
grant execute on function t121.claims(uuid, text, int), t121.as_kind(text), t121.run_as(text, text), t121.val(text, text),
  t121.submit(text, uuid, uuid, text, text, boolean) to anon, authenticated, service_role;

insert into auth.users (id, email) values
  (t121.u(1), 't121-a@test.seduh-next'), (t121.u(2), 't121-b@test.seduh-next'), (t121.u(3), 't121-c@test.seduh-next'),
  (t121.u(4), 't121-admin@test.seduh-next'), (t121.u(5), 't121-nonadmin@test.seduh-next');
insert into app.platform_admins (user_id, note) values (t121.u(4), 't121 admin');
insert into auth.sessions (id, user_id, aal) values (t121.u(4), t121.u(4), 'aal2'), (t121.u(5), t121.u(5), 'aal2');
insert into orgs (id, name, slug) values (t121.u(10), 'T121 Alpha', 't121-alpha'), (t121.u(11), 'T121 Beta', 't121-beta');
insert into org_members (org_id, user_id, role) values
  (t121.u(10), t121.u(1), 'organiser'), (t121.u(11), t121.u(2), 'organiser');

-- ============ the door: who may call it ============
select is((select string_agg(r.rolname, ', ' order by r.rolname) from pg_roles r
            where r.rolname in ('anon', 'authenticated', 'service_role')
              and has_function_privilege(r.rolname, 'public.admin_list_results_only(text)', 'execute')),
  'authenticated', 'only authenticated can execute admin_list_results_only');
select is((select prosecdef::text || '|' || coalesce(array_to_string(proconfig, ','), '') from pg_proc where oid = 'public.admin_list_results_only(text)'::regprocedure),
  'true|search_path=""', 'it is SECURITY DEFINER with a pinned search_path');
select is(t121.run_as('anon', $$select * from public.admin_list_results_only()$$), '42501|', 'anon is refused');
select is(t121.run_as('nonadmin', $$select * from public.admin_list_results_only()$$), '42501|admin_required', 'a signed-in non-admin is refused');
select is(t121.run_as('admin_aal1', $$select * from public.admin_list_results_only()$$), '42501|admin_mfa_required', 'an admin without a second factor is refused');
select is(t121.run_as('admin_stale', $$select * from public.admin_list_results_only()$$), '42501|admin_mfa_required', 'an admin with a stale TOTP is refused');
select is(t121.run_as('a', $$select * from public.admin_list_results_only()$$), '42501|admin_required', 'an organiser is refused');
select is(t121.run_as('admin', $$select * from public.admin_list_results_only('maybe')$$), '22023|status_invalid', 'an unknown status is refused (status_invalid)');
select is(t121.run_as('admin', $$select * from public.admin_list_results_only(null)$$), '22023|status_invalid', 'a null status is refused too');
select is(t121.run_as('admin', $$select * from public.admin_list_results_only('submitted')$$), 'ok', 'an admin reads the submitted list');

-- ============ two submissions, oldest first ============
create temp table t121_ids as select 1 as n;
select t121.submit('a', t121.u(10), null, '{"name":"Sabah Latte Art","event_date":"2026-11-21","venue":"Hall 3","city":"Kota Kinabalu","competition_name":"Borneo Cup"}',
  '[{"place":2,"name":"Bee","team":"TAMPD","country":"my"},{"place":1,"name":"Ana","team":"BCC","country":"MY"}]');
select t121.submit('b', t121.u(11), null, '{"name":"Beta Final"}', '[{"place":1,"name":"Cy"}]');
create function t121.sid(org uuid) returns uuid language sql stable security definer as $$
  select id from public.results_only_submissions where org_id = $1 order by submitted_at limit 1 $$;
grant execute on function t121.sid(uuid) to anon, authenticated, service_role;
-- the second submission was made later: pin the order explicitly
update public.results_only_submissions set submitted_at = now() - interval '2 days' where org_id = t121.u(10);

select is(t121.val('admin', $$select count(*)::text from public.admin_list_results_only()$$), '2', 'the default list is the submitted ones');
select is(t121.val('admin', $$select string_agg(org_name, ',' order by submitted_at) from public.admin_list_results_only('submitted')$$), 'T121 Alpha,T121 Beta', 'oldest first');
select is(t121.val('admin', $$select string_agg(org_name, ',') from public.admin_list_results_only('approved')$$), null, 'nothing approved yet');
select is(t121.val('admin', $$select (array_agg(placings))[1]::text from public.admin_list_results_only('submitted') where org_name = 'T121 Alpha'$$),
  '[{"name": "Ana", "team": "BCC", "place": 1, "country": "MY"}, {"name": "Bee", "team": "TAMPD", "place": 2, "country": "MY"}]',
  'placings come back as place, name, team, country (sorted by place, country upper-cased)');
select is(t121.val('admin', $$select event_name || '|' || event_date || '|' || venue || '|' || city || '|' || competition_name from public.admin_list_results_only() where org_name = 'T121 Alpha'$$),
  'Sabah Latte Art|2026-11-21|Hall 3|Kota Kinabalu|Borneo Cup', 'the event fields come back');

-- ============ privacy: no person ids in what comes back ============
select is(t121.val('admin', $$select (to_jsonb(l)::text ~* '(consent_by|submitted_by|reviewed_by|email|phone)')::text from public.admin_list_results_only() l limit 1$$),
  'false', 'no consent_by, submitted_by, reviewed_by, email or phone column in a row');
select is(t121.val('admin', $$select (to_jsonb(l)::text like '%' || t121.u(1)::text || '%')::text from public.admin_list_results_only() l where org_name = 'T121 Alpha'$$),
  'false', 'the submitter''s user id is not in the row');

-- ============ the round trip: the text handed back approves, a stale one does not ============
select is(t121.run_as('admin', format($$select public.admin_review_results_only(%L, 'approve', null, (select submitted_at from public.admin_list_results_only() where submission_id = %L)::timestamptz)$$, t121.sid(t121.u(10)), t121.sid(t121.u(10)))),
  'ok', 'the submitted_at text from the list, passed back unchanged, approves the submission');
select is((select status from public.results_only_submissions where id = t121.sid(t121.u(10))), 'approved', '...and it is approved');
select is(t121.val('admin', $$select count(*)::text from public.admin_list_results_only('approved')$$), '1', 'it now appears in the approved list');
select is(t121.run_as('admin', format($$select public.admin_review_results_only(%L, 'approve', null, ((select submitted_at from public.admin_list_results_only() where submission_id = %L)::timestamptz - interval '1 microsecond'))$$, t121.sid(t121.u(11)), t121.sid(t121.u(11)))),
  'P0001|submission_changed', 'a value one microsecond off is refused (submission_changed)');
select is(t121.run_as('admin', format($$select public.admin_review_results_only(%L, 'approve', null, (select submitted_at::timestamptz from public.admin_list_results_only() where submission_id = %L))$$, t121.sid(t121.u(11)), t121.sid(t121.u(11)))),
  'ok', '...and the exact text approves it');

select * from finish();
rollback;
