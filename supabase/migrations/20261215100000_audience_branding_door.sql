-- Organiser branding, task BR-B1 (BRANDING-SPEC 4.1, 4.3, 4.7): the two branding tables, the four writer functions and
-- the public door the audience screens already ask (`public_event_branding`, core/brandDoor.js, BR-E1).
--
--   public.org_branding    one row per organisation: display name, accent colour, logo (path + alt text). OWNERS write.
--   public.event_branding  one row per event: the two banners (path + alt text). Any MEMBER writes.
--
-- Both are tenant tables: members read their own rows, NOBODY writes through the table API, parents are frozen, and the
-- event table carries the same restrictive Per-event window lock as every other event table.
--
-- The `audience_branding` entitlement key already exists (20261023100000). This migration does NOT switch it on: while
-- it is unenforced every tier may brand; once an operator enforces it, the writers refuse (`branding_not_allowed`) and
-- the door answers nothing for an organisation or event whose tier does not include it.
--
-- Not here, on purpose (BR-B2/BR-C1): the Storage buckets, their policies, the upload function and the deletion sweep.
-- A stored path is only a name inside the future public `branding` bucket, bound to the owning organisation's folder;
-- the door returns it as a RELATIVE address (`/storage/v1/object/public/branding/...`), which today's client drops, so
-- no logo or banner can show before the bucket (and the client's resolving of that address) exists.
--
-- The door answers ONE jsonb object (or null), not a table row, so later roles (Branding+: federation, host, sponsors)
-- can be added as new keys without dropping the function that running screens call. A later task that adds a column to
-- either table must also change the two setters and clearers: today an emptied row is DELETED, which would take the new
-- value with it (and the door answers null when neither row exists).
--
-- rollback:
--   drop function if exists public.public_event_branding(uuid, uuid);
--   drop function if exists public.event_clear_banner(uuid);
--   drop function if exists public.event_set_banner(uuid, text, text, text);
--   drop function if exists public.org_clear_branding(uuid);
--   drop function if exists public.org_set_branding(uuid, text, text, text, text);
--   drop function if exists app.event_banner_guard(text, uuid);
--   drop table if exists public.event_branding;
--   drop table if exists public.org_branding;

-- ============ tables ============

create table public.org_branding (
  org_id       uuid primary key references public.orgs (id) on delete cascade,
  display_name text constraint org_branding_display_name check (
                 char_length(display_name) between 1 and 60 and display_name !~ '[[:cntrl:]]'),
  accent_hex   text constraint org_branding_accent_hex check (accent_hex ~ '^#[0-9a-f]{6}$'),
  -- an object path in the public bucket, never a URL, and only inside this organisation's own folder
  logo_path    text constraint org_branding_logo_path check (
                 logo_path ~ ('^' || org_id::text || '/[0-9a-f]{64}\.(png|jpg|webp)$')),
  logo_alt     text constraint org_branding_logo_alt check (
                 char_length(logo_alt) between 1 and 120 and logo_alt !~ '[[:cntrl:]]'),
  updated_at   timestamptz not null default now(),
  updated_by   uuid                       -- deliberately no FK: the record outlives a login
);

create table public.event_branding (
  event_id              uuid primary key,
  org_id                uuid not null,
  banner_landscape_path text constraint event_branding_landscape_path check (
                          banner_landscape_path ~ ('^' || org_id::text || '/[0-9a-f]{64}\.(png|jpg|webp)$')),
  banner_portrait_path  text constraint event_branding_portrait_path check (
                          banner_portrait_path ~ ('^' || org_id::text || '/[0-9a-f]{64}\.(png|jpg|webp)$')),
  banner_alt            text constraint event_branding_banner_alt check (
                          char_length(banner_alt) between 1 and 120 and banner_alt !~ '[[:cntrl:]]'),
  updated_at            timestamptz not null default now(),
  updated_by            uuid,
  -- the pair, not the event alone: a row can never name another organisation's event
  constraint event_branding_event_same_org
    foreign key (event_id, org_id) references public.events (id, org_id) on delete cascade
);

create index event_branding_org_idx on public.event_branding (org_id);

alter table public.org_branding enable row level security;
alter table public.event_branding enable row level security;

create policy org_branding_read on public.org_branding
  for select using (app.is_org_member(org_id));
create policy event_branding_read on public.event_branding
  for select using (app.is_org_member(org_id));
-- (no write policy on purpose: only the functions below write, as the table owner)

-- the Per-event window lock (20261023140000, test 056): a closed workspace is closed here too, as on every event table
create policy event_branding_window_lock on public.event_branding as restrictive for all to authenticated
  using (not (select app.window_lock_on()) or not coalesce((event_id) in (select app.window_locked_events()), false))
  with check (not (select app.window_lock_on()) or not coalesce((event_id) in (select app.window_locked_events()), false));

create trigger trg_org_branding_parent_immutable
  before update on public.org_branding
  for each row execute function app.forbid_parent_change('org_id');
create trigger trg_event_branding_parent_immutable
  before update on public.event_branding
  for each row execute function app.forbid_parent_change('event_id', 'org_id');

-- Members read; nothing else. Revoke first: a database built by a newer CLI grants every API role everything.
revoke all on public.org_branding, public.event_branding from public, anon, authenticated, service_role;
grant select (org_id, display_name, accent_hex, logo_path, logo_alt, updated_at)
  on public.org_branding to authenticated;
grant select (event_id, org_id, banner_landscape_path, banner_portrait_path, banner_alt, updated_at)
  on public.event_branding to authenticated;

-- ============ the organisation's brand kit: owners (D-BR2) ============

-- Replaces the whole kit: a null (or blank) field is cleared. All four empty removes the row.
create function public.org_set_branding(
  p_org_id uuid,
  p_display_name text,
  p_accent_hex text,
  p_logo_path text,
  p_logo_alt text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_name   text := nullif(btrim(p_display_name), '');
  v_accent text := nullif(lower(btrim(p_accent_hex)), '');
  v_logo   text := nullif(btrim(p_logo_path), '');
  v_alt    text := nullif(btrim(p_logo_alt), '');
begin
  -- a name made only of characters that draw nothing is no name (the screens would clean it away and show no brand)
  if btrim(translate(v_name, chr(173) || chr(8203) || chr(8204) || chr(8205) || chr(8206) || chr(8207) || chr(8288) || chr(65279), '')) = '' then
    v_name := null;
  end if;
  -- one answer for a stranger, another organisation and a missing one: it says nothing about which
  if not app.is_org_owner(p_org_id) then
    raise exception 'org_set_branding: only an owner of this organisation can change its branding'
      using errcode = '42501';
  end if;
  -- The kit belongs to the organisation, and a Per-event buyer's tier is granted on an EVENT, so a grant on any of
  -- the organisation's events is enough to set it. Where it shows is decided per event by the door.
  if not (app.has_entitlement(p_org_id, 'audience_branding')
          or exists (select 1 from public.events e
                      where e.org_id = p_org_id and app.has_entitlement(p_org_id, 'audience_branding', e.id))) then
    raise exception 'org_set_branding: this plan does not include audience branding'
      using errcode = 'P0001', hint = 'branding_not_allowed';
  end if;
  if char_length(v_name) > 60 or v_name ~ '[[:cntrl:]]'
     or v_accent !~ '^#[0-9a-f]{6}$'
     or v_logo !~ ('^' || p_org_id::text || '/[0-9a-f]{64}\.(png|jpg|webp)$')
     or char_length(v_alt) > 120 or v_alt ~ '[[:cntrl:]]' then
    raise exception 'org_set_branding: a value is not valid' using errcode = 'P0001', hint = 'branding_invalid';
  end if;
  if v_logo is null then
    v_alt := null;
  end if;
  if v_name is null and v_accent is null and v_logo is null then
    delete from public.org_branding where org_id = p_org_id;
    return;
  end if;
  insert into public.org_branding (org_id, display_name, accent_hex, logo_path, logo_alt, updated_at, updated_by)
  values (p_org_id, v_name, v_accent, v_logo, v_alt, now(), auth.uid())
  on conflict (org_id) do update
    set display_name = excluded.display_name, accent_hex = excluded.accent_hex, logo_path = excluded.logo_path,
        logo_alt = excluded.logo_alt, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
end;
$$;

-- Clearing never needs the entitlement: an organiser whose plan lapsed can still take their brand down.
create function public.org_clear_branding(p_org_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not app.is_org_owner(p_org_id) then
    raise exception 'org_clear_branding: only an owner of this organisation can change its branding'
      using errcode = '42501';
  end if;
  delete from public.org_branding where org_id = p_org_id;
end;
$$;

-- ============ an event's banners: any member (D-BR2) ============

-- The membership and window check both event writers open with. Returns the event's organisation.
create function app.event_banner_guard(p_function text, p_event_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org uuid := app.org_id_for_event_internal(p_event_id);
begin
  if v_org is null or not app.is_org_member(v_org) then
    raise exception '%: event not found', p_function using errcode = '42501';
  end if;
  if app.event_window_locked(p_event_id) then
    raise exception '%: this event is closed', p_function using errcode = 'P0001', hint = 'event_closed';
  end if;
  return v_org;
end;
$$;
revoke all on function app.event_banner_guard(text, uuid) from public, anon, authenticated, service_role;

create function public.event_set_banner(
  p_event_id uuid,
  p_landscape_path text,
  p_portrait_path text,
  p_alt text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_org       uuid := app.event_banner_guard('event_set_banner', p_event_id);
  v_pattern   text;
  v_landscape text := nullif(btrim(p_landscape_path), '');
  v_portrait  text := nullif(btrim(p_portrait_path), '');
  v_alt       text := nullif(btrim(p_alt), '');
begin
  if not app.has_entitlement(v_org, 'audience_branding', p_event_id) then
    raise exception 'event_set_banner: this plan does not include audience branding'
      using errcode = 'P0001', hint = 'branding_not_allowed';
  end if;
  v_pattern := '^' || v_org::text || '/[0-9a-f]{64}\.(png|jpg|webp)$';
  if v_landscape !~ v_pattern or v_portrait !~ v_pattern
     or char_length(v_alt) > 120 or v_alt ~ '[[:cntrl:]]' then
    raise exception 'event_set_banner: a value is not valid' using errcode = 'P0001', hint = 'branding_invalid';
  end if;
  if v_landscape is null and v_portrait is null then
    delete from public.event_branding where event_id = p_event_id;
    return;
  end if;
  insert into public.event_branding
    (event_id, org_id, banner_landscape_path, banner_portrait_path, banner_alt, updated_at, updated_by)
  values (p_event_id, v_org, v_landscape, v_portrait, v_alt, now(), auth.uid())
  on conflict (event_id) do update
    set banner_landscape_path = excluded.banner_landscape_path,
        banner_portrait_path = excluded.banner_portrait_path, banner_alt = excluded.banner_alt,
        updated_at = excluded.updated_at, updated_by = excluded.updated_by;
end;
$$;

create function public.event_clear_banner(p_event_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform app.event_banner_guard('event_clear_banner', p_event_id);
  delete from public.event_branding where event_id = p_event_id;
end;
$$;

revoke all on function public.org_set_branding(uuid, text, text, text, text),
  public.org_clear_branding(uuid),
  public.event_set_banner(uuid, text, text, text),
  public.event_clear_banner(uuid) from public, anon, authenticated, service_role;
grant execute on function public.org_set_branding(uuid, text, text, text, text),
  public.org_clear_branding(uuid),
  public.event_set_banner(uuid, text, text, text),
  public.event_clear_banner(uuid) to authenticated;

-- ============ the public door ============

-- What an audience screen may know, and nothing else. Null when there is nothing to show: nothing set, the tier does
-- not include branding (asked at read time, from the event's frozen snapshot when it has one), the event is not this
-- organisation's, or the event's window has closed. With no event it answers for the organisation alone.
create function public.public_event_branding(p_org_id uuid, p_event_id uuid default null)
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
  select * into v_kit from public.org_branding k where k.org_id = p_org_id;
  if v_kit.org_id is null and v_banner.event_id is null then
    return null;
  end if;
  return jsonb_build_object(
    -- the organisation's name stands in only when there is a KIT without a name: banners alone (set by any member)
    -- do not change the identity on screen, which is the owner's (D-BR2)
    'display_name', case when v_kit.org_id is not null then coalesce(v_kit.display_name, left(v_org_name, 60)) end,
    'accent_hex', v_kit.accent_hex,
    'logo_url', v_base || v_kit.logo_path,
    'logo_alt', v_kit.logo_alt,
    'banner_landscape_url', v_base || v_banner.banner_landscape_path,
    'banner_portrait_url', v_base || v_banner.banner_portrait_path,
    'banner_alt', v_banner.banner_alt);
end;
$$;
revoke all on function public.public_event_branding(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.public_event_branding(uuid, uuid) to anon, authenticated;
