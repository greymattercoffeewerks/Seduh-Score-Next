-- BR-F3: the organiser's logo and the event's sponsors on the printed results sheet (BRANDING-SPEC D-BR11).
--
-- A published result is a frozen copy, and the audience door answers nothing once an event's window is over, so the
-- sheet cannot ask the door later. Instead the database stamps what the sheet needs into the payload, the same way it
-- already stamps the organiser's name and note (trigger trg_public_results_stamp_org):
--   * org_logo_url  the organiser's logo, only while the organisation has audience_branding for the event
--   * org_logo_alt  its description
--   * org_sponsors  [{ name, logo_url }] in show order, only while the event has audience_branding_plus
-- Addresses are the door's own relative form ('/storage/v1/object/public/branding/<org>/<hash>.<ext>'); the page
-- resolves them and refuses any other shape. All three are dropped from what the publisher sends and put back from the
-- database, so a publisher cannot plant a logo or a sponsor. A republish refreshes them; a row published before this
-- carries none (no logo, no sponsors) until it is republished. They are a copy as of publishing, like org_name.
--
-- The sweep (branding_orphans) now also keeps a logo that a published payload still points at, so an old sheet keeps
-- its picture after the organiser changes their logo or clears the sponsors.
--
-- rollback (in this order):
--   create or replace function public.branding_orphans(p_limit integer default 100) ... as 20261220100000 (no published-payload clause);
--   create or replace function app.stamp_public_results_org() ... as 20261208100000_results_note.sql (no logo and no sponsors).
--   (a payload keeps org_logo_url / org_logo_alt / org_sponsors until its next republish)

create or replace function app.stamp_public_results_org()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name     text;
  v_slug     text;
  v_note     jsonb := '{}'::jsonb;
  v_brand    jsonb := '{}'::jsonb;
  v_logo     text;
  v_logo_alt text;
  v_sponsors jsonb;
  v_base     constant text := '/storage/v1/object/public/branding/';
begin
  if new.payload is null or jsonb_typeof(new.payload) <> 'object' then
    raise exception 'public_results: the payload must be a JSON object'
      using errcode = '22023';
  end if;

  -- Measured WITHOUT the stamp keys, so a payload that fit the first time still fits when the row is
  -- written again (the stored copy already carries the stamp).
  if octet_length((new.payload - 'org_name' - 'org_slug' - 'organiserNote' - 'organiserNoteAt'
                   - 'org_logo_url' - 'org_logo_alt' - 'org_sponsors')::text) > 262144 then
    raise exception 'public_results: the payload is too large (256 KB at most)'
      using errcode = '22023', hint = 'payload_too_large';
  end if;

  -- The organiser's note lives in its own columns; the payload only ever shows a copy of them.
  if tg_op = 'INSERT' or new.organiser_note is distinct from old.organiser_note then
    new.organiser_note := app.clean_results_note(new.organiser_note);
    if new.organiser_note is null then
      new.organiser_note_by := null;
      new.organiser_note_at := null;
    elsif auth.uid() is not null then
      new.organiser_note_by := auth.uid();
      new.organiser_note_at := now();
    elsif tg_op = 'UPDATE' and new.organiser_note_at is not distinct from old.organiser_note_at then
      -- owner SQL / service role changed the text: the old author and date no longer describe it
      new.organiser_note_by := null;
      new.organiser_note_at := now();
    end if;
  elsif auth.uid() is not null then
    -- an API caller cannot rewrite who or when
    new.organiser_note_by := old.organiser_note_by;
    new.organiser_note_at := old.organiser_note_at;
  end if;

  if new.organiser_note is not null then
    v_note := jsonb_build_object('organiserNote', new.organiser_note);
    if new.organiser_note_at is not null then
      v_note := v_note || jsonb_build_object('organiserNoteAt', new.organiser_note_at);
    end if;
  end if;

  select o.name, o.slug into v_name, v_slug from public.orgs o where o.id = new.org_id;

  -- The logo and the sponsors, as of this write, under the same plan rules as the audience door.
  if app.has_entitlement(new.org_id, 'audience_branding', new.event_id) then
    select k.logo_path, k.logo_alt into v_logo, v_logo_alt from public.org_branding k where k.org_id = new.org_id;
    if v_logo is not null then
      v_brand := jsonb_build_object('org_logo_url', v_base || v_logo, 'org_logo_alt', v_logo_alt);
    end if;
    if app.has_entitlement(new.org_id, 'audience_branding_plus', new.event_id) then
      select jsonb_agg(jsonb_build_object('name', s.name, 'logo_url', v_base || s.logo_path) order by s.position)
        into v_sponsors from public.event_sponsors s where s.event_id = new.event_id;
      if v_sponsors is not null then
        v_brand := v_brand || jsonb_build_object('org_sponsors', v_sponsors);
      end if;
    end if;
  end if;

  new.payload := (new.payload - 'org_name' - 'org_slug' - 'organiserNote' - 'organiserNoteAt'
                  - 'org_logo_url' - 'org_logo_alt' - 'org_sponsors')
                 || jsonb_build_object('org_name', v_name, 'org_slug', v_slug)
                 || v_note
                 || v_brand;
  return new;
end;
$$;

revoke all on function app.stamp_public_results_org() from public, anon, authenticated, service_role;

create or replace function public.branding_orphans(p_limit integer default 100)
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
                           where b.banner_landscape_path = o.name or b.banner_portrait_path = o.name)
          and not exists (select 1 from public.event_sponsors s where s.logo_path = o.name)
          -- a published result still shows this logo (the printed sheet is a frozen copy)
          and not exists (select 1 from public.public_results r
                           where r.payload ->> 'org_logo_url' = '/storage/v1/object/public/branding/' || o.name
                              or (jsonb_typeof(r.payload -> 'org_sponsors') = 'array'
                                  and exists (select 1 from jsonb_array_elements(r.payload -> 'org_sponsors') s
                                               where s ->> 'logo_url' = '/storage/v1/object/public/branding/' || o.name))))
   order by o.created_at
   limit least(greatest(coalesce(p_limit, 100), 1), 1000)
$$;
