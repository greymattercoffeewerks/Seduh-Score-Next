-- Seduh Score Next · close the profile photo limit gap (follow-up to T-ID2.C2 and BR-B2's branding_incoming_limit)
--
-- The "at most 5 objects in a person's folder" rule of `seduh-avatars` lived only in the INSERT policy (app.seduh_photo_room).
-- A policy count has two holes, the same ones BR-B2 closed for `branding-incoming`:
--   1. it is checked per statement against a snapshot, so several uploads sent in parallel each see "4 so far" and all pass;
--   2. the Storage API writes some rows (signed upload URLs) as a superuser, which skips the policy altogether.
-- Fix: a BEFORE INSERT trigger on storage.objects for this bucket only, which takes a per-folder advisory lock and counts under
-- it. The policy stays (a refusal at the door, clear error); the trigger is the backstop nothing can skip.
--
-- Covers INSERT only (no UPDATE policy exists for this bucket, so a row cannot be moved into a folder by a person).
-- Impact if left open was storage abuse only (a person's own folder; 200 KB per file; nobody else's data).
-- A rewrite of an existing name (`on conflict do update`) is not an extra object, so it is not counted against itself.
--
-- rollback:
--   drop trigger if exists trg_seduh_avatars_limit on storage.objects;
--   drop function if exists app.seduh_avatars_limit();

create function app.seduh_avatars_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_folder text := split_part(new.name, '/', 1);
begin
  -- a name the policy would refuse anyway takes no lock (a person cannot hold another handle's lock while the policy rejects them)
  if new.name !~ '^[a-z0-9](-?[a-z0-9])*/[0-9a-f]{32}\.(webp|jpg)$' then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('seduh-avatars/' || v_folder, 0));
  if (select count(*) >= 5 from storage.objects o
       where o.bucket_id = 'seduh-avatars' and (storage.foldername(o.name))[1] = v_folder and o.name <> new.name) then
    raise exception 'seduh-avatars: too many files in this folder' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function app.seduh_avatars_limit() from public, anon, authenticated, service_role;

create trigger trg_seduh_avatars_limit
  before insert on storage.objects
  for each row when (new.bucket_id = 'seduh-avatars')
  execute function app.seduh_avatars_limit();
