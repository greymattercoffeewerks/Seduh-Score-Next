-- pgTAP 108: the profile photo limit (5 objects per folder) holds for a write that skips the policy (superuser, like the
-- Storage API's signed upload URLs), not only for the INSERT policy. Migration 20261217100000.
begin;
select plan(6);

select is((select count(*)::int from pg_trigger where tgname = 'trg_seduh_avatars_limit' and tgrelid = 'storage.objects'::regclass and tgenabled = 'O'), 1,
  'the limit trigger exists and is enabled');
select is((select string_agg(r, ',') from unnest(array['anon', 'authenticated', 'service_role']) r
            where has_function_privilege(r, 'app.seduh_avatars_limit()', 'execute')), null,
  'no API role can execute the trigger function');

insert into storage.objects (bucket_id, name) select 'seduh-avatars', 'zed-t108/' || repeat(n::text, 32) || '.webp' from generate_series(1, 5) n;
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('seduh-avatars', 'zed-t108/' || repeat('a', 32) || '.webp') $$,
  '42501', 'seduh-avatars: too many files in this folder', 'a 6th object is refused for a write that skips the policy');
select lives_ok($$ insert into storage.objects (bucket_id, name) values ('seduh-avatars', 'zed-t108/' || repeat('1', 32) || '.webp') on conflict do nothing $$,
  'a rewrite of an existing name is not a 6th');
select lives_ok($$ insert into storage.objects (bucket_id, name) values ('seduh-avatars', 'yan-t108/' || repeat('a', 32) || '.webp') $$,
  'the limit is per folder');

-- rollback block of the migration, copied
drop trigger if exists trg_seduh_avatars_limit on storage.objects;
drop function if exists app.seduh_avatars_limit();
select is((select count(*)::int from pg_trigger where tgname = 'trg_seduh_avatars_limit'), 0, 'the rollback removes the trigger');

select * from finish();
rollback;
