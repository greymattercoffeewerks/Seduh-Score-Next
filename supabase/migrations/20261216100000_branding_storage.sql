-- 20261216100000_branding_storage.sql
-- Organiser branding BR-B2: where logos and banners live (BRANDING-SPEC 4.2).
--
--   branding-incoming (PRIVATE): a member of an entitled organisation uploads to {org_id}/{uuid}. Insert only: no read,
--     list, overwrite or delete for anyone but the service role.
--   branding (PUBLIC read by exact path): NO policy at all, so only the service role (the BR-C1 promote function) writes
--     it, as {org_id}/{content-hash}.{png|jpg|webp}, the shape org_branding and event_branding accept.
--
-- The bucket allow-list checks only the DECLARED type: the promote function must still check the bytes (spec 8.1).
-- The sweep: public.branding_orphans() lists what nothing refers to any more (a replaced or cleared image, a deleted
-- event or organisation, an abandoned upload). The caller (BR-C1) removes them through the Storage API, which deletes the
-- bytes; a SQL delete would only drop the row. For BR-C1: promote with upsert, so re-using an image refreshes updated_at
-- and the sweep's 24 hour grace covers the gap before the path is saved.
--
-- rollback:
--   drop trigger if exists trg_branding_incoming_limit on storage.objects;
--   drop function if exists app.branding_incoming_limit();
--   drop policy if exists branding_incoming_insert on storage.objects;
--   drop function if exists public.branding_orphans(integer);
--   drop function if exists app.branding_upload_allowed(text);
--   -- the buckets: empty them through the Storage API first, then
--   --   select set_config('storage.allow_delete_query', 'true', true);
--   --   delete from storage.buckets where id in ('branding', 'branding-incoming');

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('branding', 'branding', true, 614400, array['image/png', 'image/jpeg', 'image/webp']),
  ('branding-incoming', 'branding-incoming', false, 614400, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- May the caller put another file in this organisation's incoming folder? Member (any role: organisers set banners),
-- the plan includes branding (for the organisation or any one of its events, as org_set_branding asks), and fewer than
-- 10 files waiting (an early refusal only: the limit itself is the trigger below). The policy runs as the caller, hence
-- the grant.
create function app.branding_upload_allowed(p_folder text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  if p_folder is null or p_folder !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  v_org := p_folder::uuid;
  if not coalesce(app.is_org_member(v_org), false) then
    return false;
  end if;
  if not (app.has_entitlement(v_org, 'audience_branding')
          or exists (select 1 from public.events e
                      where e.org_id = v_org and app.has_entitlement(v_org, 'audience_branding', e.id))) then
    return false;
  end if;
  return (select count(*) < 10 from storage.objects o
           where o.bucket_id = 'branding-incoming' and (storage.foldername(o.name))[1] = p_folder);
end;
$$;
revoke all on function app.branding_upload_allowed(text) from public, anon, authenticated, service_role;
grant execute on function app.branding_upload_allowed(text) to authenticated;

create policy branding_incoming_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'branding-incoming'
    and name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    and app.branding_upload_allowed((storage.foldername(name))[1]));

-- The 10-file limit, held on the row itself. The policy above is not enough: the Storage API only TESTS it (and rolls the
-- test back), then writes the real row as a superuser, so many signed upload URLs or parallel uploads would all pass.
-- A trigger fires for that write too. The lock makes concurrent uploads of one organisation count one after another.
create function app.branding_incoming_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_folder text := split_part(new.name, '/', 1);
begin
  perform pg_advisory_xact_lock(hashtextextended('branding-incoming/' || v_folder, 0));
  if (select count(*) >= 10 from storage.objects o
       where o.bucket_id = 'branding-incoming' and (storage.foldername(o.name))[1] = v_folder and o.name <> new.name) then
    raise exception 'branding-incoming: too many files waiting' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function app.branding_incoming_limit() from public, anon, authenticated, service_role;

create trigger trg_branding_incoming_limit
  before insert on storage.objects
  for each row when (new.bucket_id = 'branding-incoming')
  execute function app.branding_incoming_limit();

-- What the sweep may delete: uploads over an hour old, and public images over a day old that no row names.
create function public.branding_orphans(p_limit integer default 100)
returns table (bucket_id text, name text)
language sql
stable
security definer
set search_path = ''
as $$
  select o.bucket_id, o.name
    from storage.objects o
   where (o.bucket_id = 'branding-incoming' and o.created_at < now() - interval '1 hour')
      or (o.bucket_id = 'branding'
          and coalesce(o.updated_at, o.created_at) < now() - interval '24 hours'
          and not exists (select 1 from public.org_branding k where k.logo_path = o.name)
          and not exists (select 1 from public.event_branding b
                           where b.banner_landscape_path = o.name or b.banner_portrait_path = o.name))
   order by o.created_at
   limit least(greatest(coalesce(p_limit, 100), 1), 1000)
$$;
revoke all on function public.branding_orphans(integer) from public, anon, authenticated, service_role;
grant execute on function public.branding_orphans(integer) to service_role;
