-- 20261220100000_event_sponsors.sql
-- Organiser branding BR-F2: an event's sponsors (Branding+, BRANDING-SPEC "Out of scope" item, owner decisions 2026-12-10 and
-- 2026-12-12). A sponsor is a name and a logo, belongs to ONE event (no carry-over; the screen offers "copy from previous
-- event", which is the same save with the same already-published logo paths), and is shown only when the organiser ticked, for
-- THAT logo, that they have the sponsor's permission. Every listed sponsor's logo is shown (no cap beyond 12 sponsors).
--   * public.event_sponsors: members read; only the two functions below write (as the table owner).
--   * public.event_set_sponsors(event, jsonb list) replaces the whole list; public.event_clear_sponsors(event) empties it.
--     Any member of the organisation, like banners (D-BR2). Needs the new key audience_branding_plus (Annual) on the event;
--     clearing never does. The permission tick is a column set by the database: who ticked and when is kept per logo and a
--     later save by someone else keeps it for a logo that did not change.
--   * app.entitlement_keys gains audience_branding_plus (flag, Annual, window-bound, UNENFORCED like every key: flipped by hand).
--   * public_event_branding gains `sponsors` (a list of { name, logo_url }), only while the event's plan includes the key.
--   * branding_can_promote gains the kind 'sponsor_logo' (a member, the event is open, the plan includes the key).
--   * branding_orphans keeps a sponsor's logo from the sweep while the sponsor row points at it.
--
-- rollback:
--   create or replace function public.branding_orphans(p_limit integer default 100) ... as 20261216100000 (no sponsor clause);
--   create or replace function public.public_event_branding(uuid, uuid) ... as 20261215100000 (no sponsors);
--   create or replace function public.branding_can_promote(uuid, text, uuid) ... as 20261219100000 (no sponsor_logo);
--   drop function if exists public.event_clear_sponsors(uuid);
--   drop function if exists public.event_set_sponsors(uuid, jsonb);
--   drop table if exists public.event_sponsors;
--   -- first delete any row that references the key (an override or grant of it), or the next line fails on its foreign key
--   delete from app.entitlement_keys where key = 'audience_branding_plus';

-- ============ the entitlement key ============
do $seed$
declare
  v_add jsonb := $catalog_add$
{
  "keys": [
    {
      "key": "audience_branding_plus",
      "kind": "flag",
      "min_tier": "annual",
      "window_bound": true,
      "note": "Sponsor logos on audience screens and the printed results sheet (Branding+). Annual only; complimentary grants allowed."
    }
  ]
}
$catalog_add$::jsonb;
  k jsonb;
begin
  for k in select * from jsonb_array_elements(v_add -> 'keys') loop
    insert into app.entitlement_keys (key, kind, min_tier, enforced, window_bound, note)
    values (k ->> 'key', k ->> 'kind', k ->> 'min_tier', false, coalesce((k ->> 'window_bound')::boolean, true), k ->> 'note');
  end loop;
end
$seed$;

-- ============ the table ============
create table public.event_sponsors (
  id            uuid primary key default gen_random_uuid(),
  event_id      uuid not null,
  org_id        uuid not null,
  position      integer not null constraint event_sponsors_position check (position between 1 and 12),
  name          text not null constraint event_sponsors_name check (
                  char_length(name) between 1 and 60 and name !~ '[[:cntrl:]]'),
  -- an object path in the public bucket, never a URL, and only inside this organisation's own folder
  logo_path     text not null constraint event_sponsors_logo_path check (
                  logo_path ~ ('^' || org_id::text || '/[0-9a-f]{64}\.(png|jpg|webp)$')),
  -- the tick: the organiser has this sponsor's permission to show this logo. Set by the function, never by a caller.
  permission_at timestamptz not null default now(),
  permission_by uuid,                     -- deliberately no FK: the record outlives a login
  updated_at    timestamptz not null default now(),
  constraint event_sponsors_event_position unique (event_id, position),
  -- the pair, not the event alone: a row can never name another organisation's event
  constraint event_sponsors_event_same_org
    foreign key (event_id, org_id) references public.events (id, org_id) on delete cascade
);
create index event_sponsors_org_idx on public.event_sponsors (org_id);

alter table public.event_sponsors enable row level security;
create policy event_sponsors_read on public.event_sponsors
  for select using (app.is_org_member(org_id));
-- (no write policy on purpose: only the functions below write, as the table owner)

-- the Per-event window lock (20261023140000, test 056): a closed workspace is closed here too
create policy event_sponsors_window_lock on public.event_sponsors as restrictive for all to authenticated
  using (not (select app.window_lock_on()) or not coalesce((event_id) in (select app.window_locked_events()), false))
  with check (not (select app.window_lock_on()) or not coalesce((event_id) in (select app.window_locked_events()), false));

create trigger trg_event_sponsors_parent_immutable
  before update on public.event_sponsors
  for each row execute function app.forbid_parent_change('event_id', 'org_id');

revoke all on public.event_sponsors from public, anon, authenticated, service_role;
grant select (id, event_id, org_id, position, name, logo_path, permission_at, updated_at)
  on public.event_sponsors to authenticated;

-- ============ the writers ============

-- Replaces the event's whole list. p_sponsors is a json array in show order: [{ name, logo_path, permission: true }].
-- Every entry must carry permission = true (the tick); an empty list clears. At most 12.
create function public.event_set_sponsors(p_event_id uuid, p_sponsors jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_org     uuid := app.event_banner_guard('event_set_sponsors', p_event_id);
  v_pattern text;
  v_item    jsonb;
  v_name    text;
  v_path    text;
  v_old     jsonb;
  v_pos     integer := 0;
begin
  -- two saves of one event run one after the other (both would otherwise delete first and insert the same positions)
  perform pg_advisory_xact_lock(hashtextextended('event_sponsors/' || p_event_id::text, 0));
  if not app.has_entitlement(v_org, 'audience_branding_plus', p_event_id) then
    raise exception 'event_set_sponsors: this plan does not include sponsor logos'
      using errcode = 'P0001', hint = 'branding_not_allowed';
  end if;
  if p_sponsors is null or jsonb_typeof(p_sponsors) <> 'array' or jsonb_array_length(p_sponsors) > 12 then
    raise exception 'event_set_sponsors: the list is not valid' using errcode = 'P0001', hint = 'branding_invalid';
  end if;
  v_pattern := '^' || v_org::text || '/[0-9a-f]{64}\.(png|jpg|webp)$';
  -- the earlier ticks, kept for a logo that is still there (a later save by someone else does not re-sign it)
  select coalesce(jsonb_object_agg(s.logo_path, jsonb_build_object('at', s.permission_at, 'by', s.permission_by)), '{}'::jsonb)
    into v_old from public.event_sponsors s where s.event_id = p_event_id;
  -- validate everything before the first write
  for v_item in select * from jsonb_array_elements(p_sponsors) loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'event_set_sponsors: the list is not valid' using errcode = 'P0001', hint = 'branding_invalid';
    end if;
    v_name := nullif(btrim(v_item ->> 'name'), '');
    v_path := nullif(btrim(v_item ->> 'logo_path'), '');
    if v_name is null or char_length(v_name) > 60 or v_name ~ '[[:cntrl:]]'
       or v_path is null or v_path !~ v_pattern then
      raise exception 'event_set_sponsors: a value is not valid' using errcode = 'P0001', hint = 'branding_invalid';
    end if;
    if (v_item -> 'permission') is distinct from 'true'::jsonb and not (v_old ? v_path) then
      raise exception 'event_set_sponsors: permission is needed for each logo' using errcode = 'P0001', hint = 'sponsor_permission';
    end if;
  end loop;
  delete from public.event_sponsors where event_id = p_event_id;
  for v_item in select * from jsonb_array_elements(p_sponsors) loop
    v_pos := v_pos + 1;
    v_path := btrim(v_item ->> 'logo_path');
    insert into public.event_sponsors (event_id, org_id, position, name, logo_path, permission_at, permission_by, updated_at)
    values (p_event_id, v_org, v_pos, btrim(v_item ->> 'name'), v_path,
            coalesce((v_old -> v_path ->> 'at')::timestamptz, now()),
            case when v_old ? v_path then (v_old -> v_path ->> 'by')::uuid else auth.uid() end,
            now());
  end loop;
end;
$$;

-- Clearing never needs the entitlement: an organiser whose plan lapsed can still take sponsors down.
create function public.event_clear_sponsors(p_event_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform app.event_banner_guard('event_clear_sponsors', p_event_id);
  delete from public.event_sponsors where event_id = p_event_id;
end;
$$;

revoke all on function public.event_set_sponsors(uuid, jsonb), public.event_clear_sponsors(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.event_set_sponsors(uuid, jsonb), public.event_clear_sponsors(uuid) to authenticated;

-- ============ the public door gains the sponsors ============
create or replace function public.public_event_branding(p_org_id uuid, p_event_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org_name text;
  v_kit      public.org_branding;
  v_banner   public.event_branding;
  v_sponsors jsonb := '[]'::jsonb;
  v_base     constant text := '/storage/v1/object/public/branding/';
begin
  select o.name into v_org_name from public.orgs o where o.id = p_org_id;
  if not found then
    return null;
  end if;
  if p_event_id is not null then
    if p_org_id is null or p_org_id is distinct from app.org_id_for_event_internal(p_event_id)
       or app.event_window_locked(p_event_id) then
      return null;
    end if;
    select * into v_banner from public.event_branding b where b.event_id = p_event_id;
  end if;
  if not app.has_entitlement(p_org_id, 'audience_branding', p_event_id) then
    return null;
  end if;
  if p_event_id is not null and app.has_entitlement(p_org_id, 'audience_branding_plus', p_event_id) then
    select coalesce(jsonb_agg(jsonb_build_object('name', s.name, 'logo_url', v_base || s.logo_path) order by s.position), '[]'::jsonb)
      into v_sponsors from public.event_sponsors s where s.event_id = p_event_id;
  end if;
  select * into v_kit from public.org_branding k where k.org_id = p_org_id;
  if v_kit.org_id is null and v_banner.event_id is null and jsonb_array_length(v_sponsors) = 0 then
    return null;
  end if;
  return jsonb_build_object(
    -- the organisation's name stands in only when there is a KIT without a name: banners and sponsors alone (set by any
    -- member) do not change the identity on screen, which is the owner's (D-BR2)
    'display_name', case when v_kit.org_id is not null then coalesce(v_kit.display_name, left(v_org_name, 60)) end,
    'accent_hex', v_kit.accent_hex,
    'logo_url', v_base || v_kit.logo_path,
    'logo_alt', v_kit.logo_alt,
    'banner_landscape_url', v_base || v_banner.banner_landscape_path,
    'banner_portrait_url', v_base || v_banner.banner_portrait_path,
    'banner_alt', v_banner.banner_alt,
    'sponsors', v_sponsors);
end;
$$;

-- ============ the promote question gains the sponsor logo ============
create or replace function public.branding_can_promote(p_org_id uuid, p_kind text, p_event_id uuid default null)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_kind = 'logo' then
    if not coalesce(app.is_org_owner(p_org_id), false) then
      return false;
    end if;
    return app.has_entitlement(p_org_id, 'audience_branding')
        or exists (select 1 from public.events e
                    where e.org_id = p_org_id and app.has_entitlement(p_org_id, 'audience_branding', e.id));
  end if;
  if p_kind is distinct from 'banner_landscape' and p_kind is distinct from 'banner_portrait'
     and p_kind is distinct from 'sponsor_logo' then
    return false;
  end if;
  if not coalesce(app.is_org_member(p_org_id), false) then
    return false;
  end if;
  if p_event_id is null or p_org_id is distinct from app.org_id_for_event_internal(p_event_id)
     or app.event_window_locked(p_event_id) then
    return false;
  end if;
  if p_kind = 'sponsor_logo' then
    return app.has_entitlement(p_org_id, 'audience_branding_plus', p_event_id);
  end if;
  return app.has_entitlement(p_org_id, 'audience_branding', p_event_id);
end;
$$;

-- ============ the sweep keeps a sponsor's logo ============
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
          and not exists (select 1 from public.event_sponsors s where s.logo_path = o.name))
   order by o.created_at
   limit least(greatest(coalesce(p_limit, 100), 1), 1000)
$$;
