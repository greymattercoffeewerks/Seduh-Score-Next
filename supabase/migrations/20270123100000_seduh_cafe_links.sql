-- Seduh Score Next · T-ID2.CF1: a person's own café link (Phase 2 of "Connect Seduh ID to teams and cafés")
-- (plan: SEDUH-ID-TEAMS-CAFES-PLAN.md in the project files; design: the before/after mockup.)
--
-- WHAT THIS ADDS
--   * app.seduh_cafe_links: a person's own list of cafés they say they work with (a café NAME, a role). Owner-only table (RLS on,
--     no policy, no API grant), like every Seduh ID table. A link is `self_reported`; the column `status` also allows
--     `confirmed` for Phase 3 (the café side), but NOTHING writes it yet.
--   * app.seduh_cafe_pilot: the OWNER-ONLY ALLOW-LIST. Until the café can accept a link, only an account listed here can add,
--     list or show one. It is enforced in the database (`app.seduh_cafe_pilot_account`), not in the screen: every door below
--     refuses anyone else with 42501 `not_available`, and `public_seduh_profile` returns no café link for anyone else, whatever their
--     privacy setting says or whatever a row says (a row could not be added for them, but the read is gated as well).
--     Add an account by owner SQL (see the runbook line below); remove the row to switch a person off at once.
--   * public.seduh_my_cafes(), public.seduh_add_cafe(name, role), public.seduh_remove_cafe(id): the person's own doors. Each opens
--     with app.seduh_my_account() (an OPEN, attested account on an active identity, else 42501 `no_account`), takes no uuid, and
--     writes `where account_id = <the caller's account>`. A link that is not the caller's answers exactly like one that does not exist.
--   * public.public_seduh_profile redefined: `cafe_affiliations` is now filled (it was a [] seam). Every other line is a copy of
--     20261127120000_seduh_throwdown_profile.sql. It follows the EXISTING setting vis_cafe_affiliations (public / hidden).
--
-- DESIGN CHOICES
--   1. The café is a NAME only (no café table, no page, no login): the person's own words, trimmed, 1-80 characters, no control or
--      direction-override characters (app.seduh_clean_text). Two links to the same name (case-insensitive) are refused.
--   2. Roles: barista, head_barista, owner, manager. Caps: 10 café links per account, enforced under the account lock.
--   3. Nothing is audited: a person's own add and remove, in a table nobody else can reach (as for entries and courses).
--   4. seduh_my_record is NOT changed: the café screen has its own door, so the pinned shape of the record stays as it is.
--
-- RUNBOOK (owner SQL; the cloud only after the owner's OK):
--   switch a person on:  insert into app.seduh_cafe_pilot (account_id) select id from app.seduh_accounts where handle = '<handle>';
--   switch off:          delete from app.seduh_cafe_pilot where account_id = (select id from app.seduh_accounts where handle = '<handle>');
--
-- ROLLBACK (loses the people's café links; do not roll back a populated table):
-- rollback:
--   -- first put public.public_seduh_profile back: re-run it from 20261127120000_seduh_throwdown_profile.sql (create or replace), then:
--   drop function if exists public.seduh_remove_cafe(bigint);
--   drop function if exists public.seduh_add_cafe(text, text);
--   drop function if exists public.seduh_my_cafes();
--   drop function if exists app.seduh_cafe_link_json(app.seduh_cafe_links);
--   drop function if exists app.seduh_cafe_pilot_account(uuid);
--   drop table if exists app.seduh_cafe_pilot;
--   drop table if exists app.seduh_cafe_links;

-- ============ the tables ============

create table app.seduh_cafe_pilot (
  account_id uuid primary key references app.seduh_accounts (id) on delete cascade,
  added_at   timestamptz not null default now()
);
alter table app.seduh_cafe_pilot enable row level security;
revoke all on app.seduh_cafe_pilot from public, anon, authenticated, service_role;

create table app.seduh_cafe_links (
  id           bigint generated always as identity primary key,
  account_id   uuid not null references app.seduh_accounts (id) on delete restrict,
  cafe_name    text not null,
  role         text not null,
  status       text not null default 'self_reported',
  -- SEAM (Phase 3): the café confirming a link (nothing writes these yet)
  confirmed_by text,
  confirmed_at timestamptz,
  created_at   timestamptz not null default now(),
  constraint seduh_cafe_links_name_length check (char_length(cafe_name) between 1 and 80 and app.seduh_text_ok(cafe_name)),
  constraint seduh_cafe_links_role_vocab check (role in ('barista', 'head_barista', 'owner', 'manager')),
  constraint seduh_cafe_links_status_vocab check (status in ('self_reported', 'confirmed')),
  constraint seduh_cafe_links_confirmation_shape check (
    (status = 'self_reported' and confirmed_by is null and confirmed_at is null)
    or (status = 'confirmed' and confirmed_at is not null and char_length(confirmed_by) between 1 and 120
        and app.seduh_text_ok(confirmed_by)))
);
create unique index seduh_cafe_links_name_idx on app.seduh_cafe_links (account_id, lower(cafe_name));

create trigger trg_seduh_cafe_links_parent_immutable
  before update of id, account_id on app.seduh_cafe_links
  for each row execute function app.forbid_parent_change('id', 'account_id');

alter table app.seduh_cafe_links enable row level security;
revoke all on app.seduh_cafe_links from public, anon, authenticated, service_role;
revoke all on sequence app.seduh_cafe_links_id_seq from public, anon, authenticated, service_role;

-- ============ helpers (owner-only: no API role) ============

create function app.seduh_cafe_pilot_account(p_account uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from app.seduh_cafe_pilot p where p.account_id = p_account);
$$;
revoke all on function app.seduh_cafe_pilot_account(uuid) from public, anon, authenticated, service_role;

create function app.seduh_cafe_link_json(c app.seduh_cafe_links)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object('id', c.id, 'cafe_name', c.cafe_name, 'role', c.role, 'status', c.status,
                            'provenance', 'self_reported', 'created_on', (c.created_at at time zone 'UTC')::date);
$$;
revoke all on function app.seduh_cafe_link_json(app.seduh_cafe_links) from public, anon, authenticated, service_role;

-- ============ the person's own doors (authenticated only) ============

-- Never an error for "not in the pilot": the screen asks this first and simply hides the tab.
create function public.seduh_my_cafes()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_acct uuid := app.seduh_my_account();
begin
  if not app.seduh_cafe_pilot_account(v_acct) then
    return jsonb_build_object('available', false, 'links', '[]'::jsonb, 'limit', 10);
  end if;
  return jsonb_build_object(
    'available', true,
    'links', coalesce((select jsonb_agg(app.seduh_cafe_link_json(c) order by c.created_at, c.id)
                         from app.seduh_cafe_links c where c.account_id = v_acct), '[]'::jsonb),
    'limit', 10);
end;
$$;

create function public.seduh_add_cafe(p_cafe_name text, p_role text default 'barista')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_acct uuid := app.seduh_my_account(true);
  v_name text;
  r      app.seduh_cafe_links;
begin
  if not app.seduh_cafe_pilot_account(v_acct) then
    raise exception 'This is not available for your account yet.' using errcode = '42501', hint = 'not_available';
  end if;
  v_name := app.seduh_clean_text(p_cafe_name, 80, true, 'bad_cafe_name');
  if p_role is null or p_role not in ('barista', 'head_barista', 'owner', 'manager') then
    raise exception 'That role is not allowed.' using errcode = 'P0001', hint = 'bad_role';
  end if;
  if (select count(*) from app.seduh_cafe_links where account_id = v_acct) >= 10 then
    raise exception 'You have reached the limit of 10 cafés.' using errcode = 'P0001', hint = 'too_many_cafes';
  end if;
  if exists (select 1 from app.seduh_cafe_links where account_id = v_acct and lower(cafe_name) = lower(v_name)) then
    raise exception 'That café is already on your page.' using errcode = 'P0001', hint = 'already_linked';
  end if;
  insert into app.seduh_cafe_links (account_id, cafe_name, role) values (v_acct, v_name, p_role) returning * into r;
  return app.seduh_cafe_link_json(r);
end;
$$;

create function public.seduh_remove_cafe(p_link_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_acct uuid := app.seduh_my_account(true);
begin
  -- removing is allowed even after the pilot row is gone: a person can always take their own words down
  delete from app.seduh_cafe_links where id = p_link_id and account_id = v_acct;
  if not found then
    raise exception 'That café link was not found.' using errcode = 'P0001', hint = 'not_found';
  end if;
end;
$$;

revoke all on function public.seduh_my_cafes() from public, anon, authenticated, service_role;
revoke all on function public.seduh_add_cafe(text, text) from public, anon, authenticated, service_role;
revoke all on function public.seduh_remove_cafe(bigint) from public, anon, authenticated, service_role;
grant execute on function public.seduh_my_cafes() to authenticated;
grant execute on function public.seduh_add_cafe(text, text) to authenticated;
grant execute on function public.seduh_remove_cafe(bigint) to authenticated;

-- ============ the public page's door: cafe_affiliations is filled (pilot accounts only) ============

create or replace function public.public_seduh_profile(p_handle text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_handle    text := lower(btrim(coalesce(p_handle, '')));
  v_acc_id    uuid;
  v_identity  uuid;
  v_found     boolean := false;
  v_name      text;
  v_country   text;
  v_founding  integer;
  v_claimed   date;
  v_vis_id    text;
  v_vis_rec   text;
  v_vis_ko    text;
  v_vis_org   text;
  v_vis_self  text;
  v_vis_crs   text;
  v_vis_caf   text;
  v_photo     text;
  v_orgrec    jsonb := '[]'::jsonb;
  v_self      jsonb := '[]'::jsonb;
  v_courses   jsonb := '[]'::jsonb;
  v_cafes     jsonb := '[]'::jsonb;
  v_ident     jsonb;
  v_results   jsonb := '[]'::jsonb;
  v_won       integer := 0;
  v_lost      integer := 0;
  v_opps      jsonb := '[]'::jsonb;
  v_ko        jsonb;
begin
  -- Input: the same SHAPE rule as the account table. The watch list is NOT consulted here (20261121100000): a handle is permanent, a
  -- term added later must never unpublish an existing profile, and a blocked handle cannot have an account anyway. Anything else gets the empty shape below.
  if v_handle ~ '^[a-z0-9](-?[a-z0-9])*$'
     and char_length(v_handle) between 3 and 30 then
    select a.id, a.identity_id, i.display_name, i.country_code, a.founding_number,
           (a.claimed_at at time zone 'UTC')::date,
           -- a missing settings row (the account trigger makes one) fails closed
           coalesce(s.vis_identity, 'hidden'), coalesce(s.vis_recorded_results, 'hidden'),
           coalesce(s.vis_knockout_record, 'hidden'),
           coalesce(s.vis_organiser_results, 'hidden'), coalesce(s.vis_self_reported_results, 'hidden'),
           coalesce(s.vis_courses, 'hidden'), coalesce(s.vis_cafe_affiliations, 'hidden'),
           ph.photo_path
      into v_acc_id, v_identity, v_name, v_country, v_founding, v_claimed, v_vis_id, v_vis_rec, v_vis_ko, v_vis_org, v_vis_self,
           v_vis_crs, v_vis_caf, v_photo
      from app.seduh_accounts a
      join app.seduh_identities i on i.id = a.identity_id
      left join app.seduh_profile_settings s on s.account_id = a.id
      left join app.seduh_account_photos ph on ph.account_id = a.id
     where a.handle = v_handle
       and a.closed_at is null
       and a.adult_attested_at is not null
       and i.status = 'active';
    v_found := found;
  end if;

  if not v_found then
    return jsonb_build_object(
      'has_profile', false,
      'handle', null,
      'identity', jsonb_build_object('display_name', null, 'country_code', null, 'founding_number', null,
                                     'claimed_on', null, 'photo_url', null),
      'recorded_results', '[]'::jsonb,
      'knockout_record', jsonb_build_object('won', 0, 'lost', 0, 'opponents', '[]'::jsonb),
      'organiser_records', '[]'::jsonb,
      'self_reported', '[]'::jsonb,
      'courses', '[]'::jsonb,
      'judging_roles', '[]'::jsonb,
      'cafe_affiliations', '[]'::jsonb);
  end if;

  -- Identity block: public or hidden. A hidden block has the same keys, all null.
  if v_vis_id = 'public' then
    v_ident := jsonb_build_object('display_name', v_name, 'country_code', v_country, 'founding_number', v_founding,
                                  'claimed_on', v_claimed,
                                  -- C2: a RELATIVE path under the project's public Storage; the page prefixes its own Supabase URL
                                  'photo_url', case when v_photo is not null then app.seduh_photo_url(v_photo) end);
  else
    v_ident := jsonb_build_object('display_name', null, 'country_code', null, 'founding_number', null,
                                  'claimed_on', null, 'photo_url', null);
  end if;

  -- ============ recorded results (Cup Taster and Throwdown, from the published payload) ============
  -- The query is app.seduh_recorded_rows (the rule of the archive feed). A result the person disputed ("This isn't mine", T-ID2.NM)
  -- is dropped here at once, whatever its status; the event's own results page is not affected.
  if v_vis_rec = 'public' then
    v_results := app.seduh_recorded_results(v_acc_id, v_identity, false);
  end if;

  -- ============ knockout record (Throwdown, from the published payload only) ============
  -- app.seduh_knockout_record reads the `matches` of a published Throwdown payload (never td_matches), so the profile shows no more
  -- than the public results already hold. A hidden setting (anything but 'public') keeps the zeros.
  if v_vis_ko = 'public' then
    v_ko := app.seduh_knockout_record(v_acc_id, v_identity);
    v_won := (v_ko ->> 'won')::integer;
    v_lost := (v_ko ->> 'lost')::integer;
    v_opps := v_ko -> 'opponents';
  end if;

  -- ============ organiser records: the person's TEAM LINKS (20261122100000) ============
  -- The team result is the organiser's ("organiser_archive"); the membership is the person's own claim until the owner confirms
  -- it ('self_reported' or 'confirmed'). Only a LISTED team result shows (an unlisted row is a complete removal). 'organisers'
  -- is hidden to an anonymous caller. No id, no internal key.
  if v_vis_org = 'public' then
    select coalesce(jsonb_agg(
             jsonb_build_object(
               'competition', h.competition, 'competition_name', h.competition_name, 'edition_year', h.edition_year,
               'team_name', h.team_name, 'country_code', h.country_code, 'stage_reached', h.stage_reached,
               'placement', h.placement, 'role', m.role, 'membership', m.status, 'provenance', 'organiser_archive')
             order by h.edition_year desc, h.competition, h.team_name), '[]'::jsonb)
      into v_orgrec
      from app.seduh_team_memberships m
      join app.historical_results h on h.id = m.result_id
     where m.account_id = v_acc_id and h.listed;
  end if;

  -- ============ self-reported entries (20261122100000): never "recorded", always labelled ============
  if v_vis_self = 'public' then
    select coalesce(jsonb_agg(
             jsonb_build_object(
               'year', e.year, 'competition_name', e.competition_name, 'location', e.location, 'kind', e.kind,
               'role', e.role, 'result_text', e.result_text, 'placement', e.placement, 'note', e.note,
               'provenance', 'self_reported')
             order by e.year desc, e.created_at desc, e.id desc), '[]'::jsonb)
      into v_self
      from app.seduh_self_reported_entries e
     where e.account_id = v_acc_id;
  end if;

  -- ============ courses (this migration): only while vis_courses = 'public'; no id; `current` is decided here, in SQL ============
  if v_vis_crs = 'public' then
    select coalesce(jsonb_agg(
             jsonb_build_object(
               'title', c.title, 'provider', c.provider, 'completed_year', c.completed_year,
               'valid_until_year', c.valid_until_year, 'level', c.level, 'note', c.note,
               'current', app.seduh_course_current(c.valid_until_year),
               -- the card's certificate: only one, only while current (the page draws the "Certified" line from this flag)
               'on_card', c.on_card and app.seduh_course_current(c.valid_until_year),
               'status', c.status, 'confirmed_by', c.confirmed_by, 'provenance', 'self_reported')
             order by c.completed_year desc, c.created_at desc, c.id desc), '[]'::jsonb)
      into v_courses
      from app.seduh_courses c
     where c.account_id = v_acc_id;
  end if;

  -- CAFE LINKS (T-ID2.CF1): shown only while the account is in the café pilot AND vis_cafe_affiliations is public. A café name is
  -- the person's own words; `status` says whether the café has confirmed it (nothing writes 'confirmed' yet).
  if v_vis_caf = 'public' and app.seduh_cafe_pilot_account(v_acc_id) then
    select coalesce(jsonb_agg(jsonb_build_object('name', c.cafe_name, 'role', c.role, 'status', c.status)
                              order by c.created_at, c.id), '[]'::jsonb)
      into v_cafes
      from app.seduh_cafe_links c
     where c.account_id = v_acc_id;
  end if;

  return jsonb_build_object(
    'has_profile', true,
    'handle', v_handle,
    'identity', v_ident,
    'recorded_results', v_results,
    'knockout_record', jsonb_build_object('won', coalesce(v_won, 0), 'lost', coalesce(v_lost, 0), 'opponents', v_opps),
    'organiser_records', v_orgrec,
    'self_reported', v_self,
    'courses', v_courses,
    'judging_roles', '[]'::jsonb,       -- SEAM: needs a judge-to-identity link (BTC judges have no people row)
    'cafe_affiliations', v_cafes);
end;
$$;
