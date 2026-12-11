-- Organiser branding BR-B2 (20261216100000): the two buckets, who may upload where, and what the sweep lists.
begin;
select plan(24);

create schema b107;
grant usage on schema b107 to anon, authenticated, service_role;
create function b107.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-b107-' || lpad(n::text, 12, '0'))::uuid
$$;
-- an incoming object name in an organisation's folder
create function b107.inc(org int, n int) returns text language sql immutable as $$
  select b107.u(org)::text || '/' || b107.u(1000 + n)::text
$$;
create function b107.pub(org int, c text) returns text language sql immutable as $$
  select b107.u(org)::text || '/' || repeat(c, 64) || '.png'
$$;
-- run a statement as a signed-in user (0 = anon): 'ok' or the SQLSTATE
create function b107.as_try(n int, stmt text) returns text language plpgsql as $$
declare r text := 'ok';
begin
  if n = 0 then set local role anon; else perform set_config('request.jwt.claim.sub', b107.u(n)::text, true); set local role authenticated; end if;
  begin
    execute stmt;
  exception when others then r := sqlstate;
  end;
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
  return r;
end $$;
create function b107.upload(n int, nm text, bucket text default 'branding-incoming') returns text language sql as $$
  select b107.as_try(n, format('insert into storage.objects (bucket_id, name) values (%L, %L)', bucket, nm))
$$;
create function b107.rows(n int, q text) returns bigint language plpgsql as $$
declare c bigint;
begin
  if n = 0 then set local role anon; else perform set_config('request.jwt.claim.sub', b107.u(n)::text, true); set local role authenticated; end if;
  execute q;
  get diagnostics c = row_count;
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
  return c;
end $$;
grant execute on all functions in schema b107 to anon, authenticated, service_role;

insert into auth.users (id, email) values
  (b107.u(1), 'owner@b107.test'), (b107.u(2), 'organiser@b107.test'), (b107.u(3), 'stranger@b107.test');
insert into orgs (id, name, slug) values (b107.u(100), 'Alpha Coffee', 'b107-alpha'), (b107.u(200), 'Beta Coffee', 'b107-beta');
insert into org_members (org_id, user_id, role) values
  (b107.u(100), b107.u(1), 'owner'), (b107.u(100), b107.u(2), 'organiser'), (b107.u(200), b107.u(3), 'owner');

-- ============ the buckets and the functions ============

select is((select string_agg(row(id, public, file_size_limit, allowed_mime_types)::text, ' ' order by id)
             from storage.buckets where id like 'branding%'),
  '(branding,t,614400,"{image/png,image/jpeg,image/webp}") (branding-incoming,f,614400,"{image/png,image/jpeg,image/webp}")',
  'a public and a private bucket, 600 KB, png jpeg webp only (no SVG)');
select is((select string_agg(policyname || ':' || cmd || ':' || roles::text, ', ' order by policyname) from pg_policies
            where schemaname = 'storage' and tablename = 'objects' and (qual || ' ' || coalesce(with_check, '') like '%branding%'
              or coalesce(with_check, '') like '%branding%')),
  'branding_incoming_insert:INSERT:{authenticated}', 'one Storage policy: insert into incoming; none for the public bucket');
select is((select coalesce(string_agg(r, ', ' order by r), 'none') from unnest(array['anon', 'authenticated', 'service_role', 'public']) r
            where has_function_privilege(r, 'public.branding_orphans(integer)', 'execute')), 'service_role',
  'the sweep list is for the service role only');
select is((select coalesce(string_agg(r, ', ' order by r), 'none') from unnest(array['anon', 'authenticated', 'service_role', 'public']) r
            where has_function_privilege(r, 'app.branding_upload_allowed(text)', 'execute')), 'authenticated',
  'the upload check is callable only by signed-in callers (the policy runs as them)');

-- ============ uploads ============

select is(b107.upload(1, b107.inc(100, 1)), 'ok', 'an owner uploads to their organisation''s folder');
select is(b107.upload(2, b107.inc(100, 2)), 'ok', 'so does an organiser (they set event banners)');
select is(b107.upload(3, b107.inc(100, 3)), '42501', 'another organisation''s member cannot');
select is(b107.upload(0, b107.inc(100, 3)), '42501', 'anon cannot');
select is(b107.upload(1, b107.inc(100, 3), 'branding'), '42501', 'nobody signed in can write the public bucket');
select is(b107.upload(1, b107.u(100)::text || '/logo.png'), '42501', 'a name that is not a uuid is refused');
select is(b107.upload(1, b107.inc(100, 3) || '/x'), '42501', 'a nested path is refused');
select is(b107.upload(1, b107.u(1003)::text), '42501', 'the bucket root is refused');
select is(b107.rows(1, 'select 1 from storage.objects where bucket_id = ''branding-incoming'''), 0::bigint,
  'a member cannot read or list uploads');
select is(b107.rows(1, 'update storage.objects set name = name where bucket_id = ''branding-incoming'''), 0::bigint,
  'nor overwrite one');
insert into storage.objects (bucket_id, name) select 'branding-incoming', b107.inc(100, n) from generate_series(4, 11) n;
select is(b107.upload(1, b107.inc(100, 12)), '42501', 'ten files waiting is the limit');
select is(b107.upload(3, b107.inc(200, 1)), 'ok', '...counted per organisation');
-- the Storage API writes the real row as a superuser (signed upload URLs), past the policy: the trigger still holds
select throws_ok(format($$ insert into storage.objects (bucket_id, name) values ('branding-incoming', %L) $$, b107.inc(100, 13)),
  '42501', 'branding-incoming: too many files waiting', 'the limit holds for a write that skips the policy');
select lives_ok(format($$ insert into storage.objects (bucket_id, name) values ('branding-incoming', %L)
  on conflict do nothing $$, b107.inc(100, 4)), '...but a rewrite of a waiting file is not an 11th');

-- the plan: enforced, an organisation without branding cannot upload; a grant on one event is enough
update app.entitlement_keys set enforced = true where key = 'audience_branding';
select is(b107.upload(3, b107.inc(200, 2)), '42501', 'no branding in the plan, no upload');
insert into events (id, org_id, format, name) values (b107.u(201), b107.u(200), 'cup_taster', 'Beta one');
insert into entitlement_grants (org_id, event_id, tier, source)
  values (b107.u(200), b107.u(201), 'per_event', 'manual');
select is(b107.upload(3, b107.inc(200, 2)), 'ok', 'a Per-event grant allows it');
update app.entitlement_keys set enforced = false where key = 'audience_branding';

-- ============ the sweep ============

insert into storage.objects (bucket_id, name, created_at, updated_at)
  select 'branding', b107.pub(100, c), now() - interval '2 days', now() - interval '2 days' from unnest(array['a', 'b', 'c', 'd']) c;
insert into storage.objects (bucket_id, name) values ('branding', b107.pub(100, 'e'));
insert into storage.objects (bucket_id, name, created_at) values ('branding-incoming', b107.inc(200, 50), now() - interval '2 hours');
insert into events (id, org_id, format, name) values (b107.u(101), b107.u(100), 'cup_taster', 'Alpha one');
insert into org_branding (org_id, logo_path) values (b107.u(100), b107.pub(100, 'a'));
insert into event_branding (event_id, org_id, banner_landscape_path, banner_portrait_path)
  values (b107.u(101), b107.u(100), b107.pub(100, 'b'), b107.pub(100, 'c'));

select set_eq($$ select name from public.branding_orphans() where name like '%b107%' $$,
  array[b107.pub(100, 'd'), b107.inc(200, 50)],
  'lists the unreferenced old image and the old upload; not the logo, the banners or a fresh image');
select is((select count(*)::int from public.branding_orphans(1)), 1, 'honours the limit');
delete from events where id = b107.u(101);
select set_eq($$ select name from public.branding_orphans() where bucket_id = 'branding' and name like '%b107%' $$,
  array[b107.pub(100, 'b'), b107.pub(100, 'c'), b107.pub(100, 'd')], 'a deleted event''s banners become sweepable');
delete from org_branding where org_id = b107.u(100);
select is((select count(*)::int from public.branding_orphans() where name = b107.pub(100, 'a')), 1, 'so does a cleared logo');

select * from finish();
rollback;
