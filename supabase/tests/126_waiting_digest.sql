-- The daily notification's database door (migration 20270105100000): public.waiting_digest().
--   * only anon can execute it (the Worker uses the public key); authenticated and service_role cannot
--   * it answers ONLY with the right key in the header x-seduh-waiting-key, and only while the owner has switched it on;
--     a missing, empty and wrong key and a switched-off digest all give the same refusal (42501, waiting_key_required)
--   * the answer is exactly seven keys of whole numbers, with nothing else (no id, name, date, organisation)
--   * access requests are counted, and an expired one is not (the other five counts are the same queries the admin screens use)
--   * the settings table has no policy and no grant for any API role
begin;
select plan(17);

create schema t126;
grant usage on schema t126 to anon, authenticated, service_role;
-- the SQLSTATE and hint of a statement run as `kind` with this header key (null = no header), or 'ok'
create function t126.try(kind text, hdr text, stmt text) returns text language plpgsql as $$
declare res text; h text;
begin
  perform set_config('role', kind, true);
  perform set_config('request.headers', case when hdr is null then '' else jsonb_build_object('x-seduh-waiting-key', hdr)::text end, true);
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
create function t126.get(hdr text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform set_config('role', 'anon', true);
  perform set_config('request.headers', jsonb_build_object('x-seduh-waiting-key', hdr)::text, true);
  r := public.waiting_digest();
  perform set_config('role', 'none', true);
  return r;
end $$;
grant execute on function t126.try(text, text, text), t126.get(text) to anon, authenticated, service_role;

-- ============ grants ============
select is((select string_agg(r.rolname, ', ' order by r.rolname) from pg_roles r
            where r.rolname in ('anon', 'authenticated', 'service_role')
              and has_function_privilege(r.rolname, 'public.waiting_digest()', 'execute')),
  'anon', 'only anon can execute waiting_digest');
select is((select prosecdef::text || '|' || provolatile::text || '|' || coalesce(array_to_string(proconfig, ','), '')
             from pg_proc where oid = 'public.waiting_digest()'::regprocedure),
  'true|s|search_path=""', 'it is SECURITY DEFINER, STABLE, with a pinned search_path');
select is((select count(*)::int from pg_roles r
            where r.rolname in ('anon', 'authenticated', 'service_role')
              and (has_table_privilege(r.rolname, 'app.waiting_digest_settings', 'select')
                or has_table_privilege(r.rolname, 'app.waiting_digest_settings', 'insert')
                or has_table_privilege(r.rolname, 'app.waiting_digest_settings', 'update'))), 0,
  'no API role has any right on the settings table');
select is((select count(*)::int from pg_policies where schemaname = 'app' and tablename = 'waiting_digest_settings'), 0,
  'the settings table has no policy');

-- ============ the key ============
-- owner sets the key and switches it on
update app.waiting_digest_settings set key_hash = encode(sha256(convert_to('right-key-right-key-right-key-12345', 'UTF8')), 'hex');
select is(t126.try('anon', 'right-key-right-key-right-key-12345', 'select public.waiting_digest()'), '42501|waiting_key_required',
  'the right key is refused while the digest is switched off');
update app.waiting_digest_settings set enabled = true;
select is(t126.try('anon', null, 'select public.waiting_digest()'), '42501|waiting_key_required', 'no header is refused');
select is(t126.try('anon', '', 'select public.waiting_digest()'), '42501|waiting_key_required', 'an empty key is refused');
select is(t126.try('anon', 'wrong-key', 'select public.waiting_digest()'), '42501|waiting_key_required', 'a wrong key is refused');
select is(t126.try('anon', 'right-key-right-key-right-key-12345', 'select public.waiting_digest()'), 'ok', 'the right key is answered');
select is(t126.try('authenticated', 'right-key-right-key-right-key-12345', 'select public.waiting_digest()'), '42501|',
  'a signed-in role, even with the key, has no execute right');
update app.waiting_digest_settings set key_hash = null;
select is(t126.try('anon', 'anything', 'select public.waiting_digest()'), '42501|waiting_key_required', 'no key set means refused');
update app.waiting_digest_settings set key_hash = encode(sha256(convert_to('right-key-right-key-right-key-12345', 'UTF8')), 'hex');

update app.waiting_digest_settings set key_hash = encode(sha256(convert_to('PASTE-THE-KEY', 'UTF8')), 'hex');
select is(t126.try('anon', 'PASTE-THE-KEY', 'select public.waiting_digest()'), '42501|waiting_key_required',
  'a key shorter than 32 characters is refused even when its hash is stored (the runbook placeholder)');
update app.waiting_digest_settings set key_hash = encode(sha256(convert_to('right-key-right-key-right-key-12345', 'UTF8')), 'hex');

-- ============ the answer ============
select is((select array(select jsonb_object_keys(t126.get('right-key-right-key-right-key-12345')) order by 1)),
  array['access_requests', 'claims', 'disputes', 'duplicates', 'feed_queue', 'privacy_requests', 'results_reviews'],
  'exactly seven keys');
select is((select bool_and(jsonb_typeof(v) = 'number' and v::text ~ '^[0-9]+$')
             from jsonb_each(t126.get('right-key-right-key-right-key-12345')) e(k, v)), true, 'every value is a whole number');

create temp table before_counts on commit drop as select t126.get('right-key-right-key-right-key-12345') as c;
insert into app.org_signup_requests (status, org_name, display_name, slug_wanted, contact_name, contact_email, country, format_interest,
                                     plan_interest, events_per_year, size_band, expires_at)
select 'pending', 'T126 Org ' || n, 'T126 Org ' || n, 't126-org-' || n, 'T126 Person', 't126-' || n || '@test.seduh-next', 'bn',
       array['btc'], 'per_event', 1, 'small', now() + interval '1 day'
  from generate_series(1, 2) n;
insert into app.org_signup_requests (status, org_name, display_name, slug_wanted, contact_name, contact_email, country, format_interest,
                                     plan_interest, events_per_year, size_band, expires_at)
values ('pending', 'T126 Old', 'T126 Old', 't126-old', 'T126 Person', 't126-old@test.seduh-next', 'bn', array['btc'], 'per_event', 1, 'small',
        now() - interval '1 day');
select is(((t126.get('right-key-right-key-right-key-12345') ->> 'access_requests')::int
          - ((select c from before_counts) ->> 'access_requests')::int), 2,
  'two pending access requests are counted, an expired one is not');
select is((select (t126.get('right-key-right-key-right-key-12345')::text ~* '(T126|@|[0-9a-f]{8}-[0-9a-f]{4})')::text), 'false',
  'no name, email or id in the answer');

-- a waiting claim is counted (foreign keys are off for this one fixture row)
set local session_replication_role = replica;
insert into app.seduh_claim_requests (link_id, identity_id, org_id, user_id, handle, reason)
values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 't126-handle', 'no_roster_email');
insert into app.seduh_claim_requests (link_id, identity_id, org_id, user_id, handle, reason, status, decided_at)
values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 't126-done', 'no_roster_email', 'rejected', now());
set local session_replication_role = origin;
select is(((t126.get('right-key-right-key-right-key-12345') ->> 'claims')::int
          - ((select c from before_counts) ->> 'claims')::int), 1, 'a pending claim is counted, a decided one is not');

select * from finish();
rollback;
