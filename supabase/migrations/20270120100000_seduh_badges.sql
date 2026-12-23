-- Seduh Score Next · Seduh ID achievement badges, phase 1: the database and the public door.
--
-- WHAT THIS ADDS. A person's badges are decided HERE, by one function, so the page, the share card and (later) the rarity numbers
-- cannot disagree. The browser only draws what the door returns.
--   * app.seduh_badge_defs     the catalogue (key, tier, kind, order, whether it can be awarded yet). Seeded below; no API grant.
--   * app.seduh_badge_grants   the owner's hand-picked badges (kind 'manual'). Owner SQL only: no policy, no API grant.
--   * app.seduh_badge_state    one internal function: earned badges, derived badges and progress, for one account + identity.
--   * public.public_seduh_badges(handle)   the anonymous door. A NEW door, so the profile door (which the Liga profile change
--     also rewrites) is not touched.
--
-- THE RULES (owner decisions, 23 Dec 2026; the design is in the project's shared folder):
--   * EARNED badges count only RECORDED results (provenance seduh_score): the rows of app.seduh_recorded_rows, which already
--     exclude test events, unpublished events, ambiguous names and any result the person disputed ("This isn't mine").
--     Organiser-archive and self-reported entries never earn a badge.
--   * Visibility: nothing is returned unless the name is public (vis_identity = 'public'). Badges that come from results also
--     need vis_recorded_results = 'public', else the badge would reveal a hidden record.
--   * Founder: Seduh ID #0001 to #0025 (founding_number <= 25). Class of 2026: claimed before 2027-01-01 00:00 Brunei time.
--     Both are derived from the account row, nothing is recorded.
--   * Judge's Chair, Behind the Bar, Perfect Palate, Second Life, Passport Stamped and All-Rounder (the recorded feed has only
--     Cup Taster and Throwdown, so three formats cannot happen yet) are DEFINED but not awardable yet
--     (awardable = false): the recorded feed carries no judging or organising entries, no per-set correctness flag, no
--     redemption flag and no event country. They show as locked and are never awarded; do not guess.
--   * No rarity here (phase 4). The door returns band = null.
--
-- NEVER RETURNED: phone, email, user_id, any uuid or internal id, org_id, an event name or a score.
--
-- ROLLBACK (data only in two new tables; safe at any time):
-- rollback:
--   drop function if exists public.public_seduh_badges(text);
--   drop function if exists app.seduh_badge_state(uuid, uuid, boolean);
--   drop table if exists app.seduh_badge_grants;
--   drop function if exists app.seduh_badge_grants_manual_only();
--   drop table if exists app.seduh_badge_defs;

create table app.seduh_badge_defs (
  badge_key   text primary key,
  tier        text not null,
  kind        text not null,
  sort_order  integer not null,
  awardable   boolean not null default true,
  constraint seduh_badge_defs_tier_vocab check (tier in ('bronze', 'silver', 'gold', 'teal')),
  constraint seduh_badge_defs_kind_vocab check (kind in ('earned', 'derived', 'manual')),
  constraint seduh_badge_defs_key_shape check (badge_key ~ '^[a-z][a-z0-9_]{2,40}$')
);
alter table app.seduh_badge_defs enable row level security;
revoke all on app.seduh_badge_defs from public, anon, authenticated, service_role;

insert into app.seduh_badge_defs (badge_key, tier, kind, sort_order, awardable) values
  ('first_pour',      'bronze', 'earned',  10, true),
  ('podium',          'silver', 'earned',  20, true),
  ('champion',        'gold',   'earned',  30, true),
  ('hat_trick',       'gold',   'earned',  40, true),
  ('regular',         'bronze', 'earned',  50, true),
  ('all_rounder',     'silver', 'earned',  60, false),
  ('launch_season',   'silver', 'earned',  70, true),
  ('judges_chair',    'silver', 'earned',  80, false),
  ('behind_the_bar',  'bronze', 'earned',  90, false),
  ('perfect_palate',  'gold',   'earned', 100, false),
  ('second_life',     'silver', 'earned', 110, false),
  ('passport_stamped','silver', 'earned', 120, false),
  ('founder',         'teal',   'derived', 210, true),
  ('class_of_2026',   'teal',   'derived', 220, true),
  ('the_architect',   'teal',   'manual',  310, true),
  ('first_light',     'teal',   'manual',  320, true),
  ('cup_zero',        'teal',   'manual',  330, true),
  ('home_turf',       'teal',   'manual',  340, true);

create table app.seduh_badge_grants (
  identity_id uuid not null references app.seduh_identities (id) on delete restrict,
  badge_key   text not null references app.seduh_badge_defs (badge_key) on delete restrict,
  granted_at  timestamptz not null default now(),
  granted_by  text not null default 'owner',
  note        text,
  primary key (identity_id, badge_key),
  constraint seduh_badge_grants_note_length check (note is null or char_length(note) <= 300)
);
alter table app.seduh_badge_grants enable row level security;
revoke all on app.seduh_badge_grants from public, anon, authenticated, service_role;

-- A grant may only name a 'manual' badge: derived and earned ones are computed, never written.
create function app.seduh_badge_grants_manual_only() returns trigger
-- (SECURITY INVOKER on purpose: only the owner can write the table, and a definer trigger needs a membership gate, test 045)
language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from app.seduh_badge_defs d where d.badge_key = new.badge_key and d.kind = 'manual') then
    raise exception 'only a manual badge can be granted' using errcode = '23514', hint = 'badge_not_manual';
  end if;
  return new;
end $$;
revoke all on function app.seduh_badge_grants_manual_only() from public, anon, authenticated, service_role;
create trigger trg_seduh_badge_grants_manual_only before insert or update on app.seduh_badge_grants
  for each row execute function app.seduh_badge_grants_manual_only();
-- The identity is frozen once granted (same rule as every parent column).
create trigger trg_seduh_badge_grants_freeze before update on app.seduh_badge_grants
  for each row execute function app.forbid_parent_change('identity_id');

-- ============ the one rule: who holds what ============
-- p_account may be null (then no dispute can apply, used by the later rarity job). Returns
--   {earned:  [{key, earned_on}],        results-based and derived badges
--    granted: [{key, granted_on}],       hand-picked
--    progress: {hat_trick:{have,need}, regular:{have,need}, all_rounder:{have,need}}}
-- p_results = may results-based badges be shown (vis_recorded_results is public).
create function app.seduh_badge_state(p_account uuid, p_identity uuid, p_results boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_earned   jsonb := '[]'::jsonb;
  v_granted  jsonb := '[]'::jsonb;
  v_progress jsonb := '{}'::jsonb;
  v_founding integer;
  v_claimed  timestamptz;
  v_n        integer;
  v_podiums  integer := 0;
  v_events   integer := 0;
  v_formats  integer := 0;
  v_d        date;
  v_rows     jsonb := '[]'::jsonb;
begin
  select a.founding_number, a.claimed_at into v_founding, v_claimed
    from app.seduh_accounts a where a.identity_id = p_identity and a.closed_at is null;

  if v_founding is not null and v_founding <= 25 then
    v_earned := v_earned || jsonb_build_array(jsonb_build_object('key', 'founder', 'earned_on', (v_claimed at time zone 'Asia/Brunei')::date));
  end if;
  if v_claimed is not null and v_claimed < timestamptz '2027-01-01 00:00:00+08' then
    v_earned := v_earned || jsonb_build_array(jsonb_build_object('key', 'class_of_2026', 'earned_on', (v_claimed at time zone 'Asia/Brunei')::date));
  end if;

  if p_results then
    -- one pass over the recorded rows (disputed results already dropped), then plain queries over that snapshot
    select coalesce(jsonb_agg(jsonb_build_object('event_id', r.event_id, 'format', r.j ->> 'format',
                                                 'event_date', r.j ->> 'event_date', 'plc', r.j ->> 'placing')), '[]'::jsonb)
      into v_rows
      from app.seduh_recorded_rows(p_account, p_identity) r
     where r.dispute_id is null;

    select count(*) into v_n from jsonb_to_recordset(v_rows) as t(event_id uuid, format text, event_date date, plc text);
    if v_n >= 1 then
      select min(event_date) into v_d from jsonb_to_recordset(v_rows) as t(event_id uuid, format text, event_date date, plc text);
      v_earned := v_earned || jsonb_build_array(jsonb_build_object('key', 'first_pour', 'earned_on', v_d));
    end if;

    select count(*) into v_podiums
      from jsonb_to_recordset(v_rows) as t(event_id uuid, format text, event_date date, plc text)
     where plc ~ '^[0-9]+$' and plc::integer between 1 and 3;
    if v_podiums >= 1 then
      select min(event_date) into v_d
        from jsonb_to_recordset(v_rows) as t(event_id uuid, format text, event_date date, plc text)
       where plc ~ '^[0-9]+$' and plc::integer between 1 and 3;
      v_earned := v_earned || jsonb_build_array(jsonb_build_object('key', 'podium', 'earned_on', v_d));
    end if;
    if exists (select 1 from jsonb_to_recordset(v_rows) as t(event_id uuid, format text, event_date date, plc text) where plc = '1') then
      select min(event_date) into v_d
        from jsonb_to_recordset(v_rows) as t(event_id uuid, format text, event_date date, plc text) where plc = '1';
      v_earned := v_earned || jsonb_build_array(jsonb_build_object('key', 'champion', 'earned_on', v_d));
    end if;
    if v_podiums >= 3 then
      select d into v_d from (
        select event_date as d from jsonb_to_recordset(v_rows) as t(event_id uuid, format text, event_date date, plc text)
         where plc ~ '^[0-9]+$' and plc::integer between 1 and 3
         order by event_date nulls last offset 2 limit 1) q;
      v_earned := v_earned || jsonb_build_array(jsonb_build_object('key', 'hat_trick', 'earned_on', v_d));
    end if;
    v_progress := v_progress || jsonb_build_object('hat_trick', jsonb_build_object('have', least(v_podiums, 3), 'need', 3));

    select count(distinct event_id) into v_events from jsonb_to_recordset(v_rows) as t(event_id uuid, format text, event_date date, plc text);
    if v_events >= 5 then
      select d into v_d from (
        select min(event_date) as d from jsonb_to_recordset(v_rows) as t(event_id uuid, format text, event_date date, plc text)
         group by event_id order by 1 nulls last offset 4 limit 1) q;
      v_earned := v_earned || jsonb_build_array(jsonb_build_object('key', 'regular', 'earned_on', v_d));
    end if;
    v_progress := v_progress || jsonb_build_object('regular', jsonb_build_object('have', least(v_events, 5), 'need', 5));

    select count(distinct format) into v_formats
      from jsonb_to_recordset(v_rows) as t(event_id uuid, format text, event_date date, plc text) where format is not null;
    if v_formats >= 3 then
      select d into v_d from (
        select min(event_date) as d from jsonb_to_recordset(v_rows) as t(event_id uuid, format text, event_date date, plc text)
         where format is not null group by format order by 1 nulls last offset 2 limit 1) q;
      v_earned := v_earned || jsonb_build_array(jsonb_build_object('key', 'all_rounder', 'earned_on', v_d));
    end if;
    v_progress := v_progress || jsonb_build_object('all_rounder', jsonb_build_object('have', least(v_formats, 3), 'need', 3));

    select min(event_date) into v_d
      from jsonb_to_recordset(v_rows) as t(event_id uuid, format text, event_date date, plc text)
     where event_date >= date '2026-01-01' and event_date < date '2027-01-01';
    if v_d is not null then
      v_earned := v_earned || jsonb_build_array(jsonb_build_object('key', 'launch_season', 'earned_on', v_d));
    end if;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('key', g.badge_key, 'granted_on', (g.granted_at at time zone 'Asia/Brunei')::date)
                            order by d.sort_order), '[]'::jsonb)
    into v_granted
    from app.seduh_badge_grants g join app.seduh_badge_defs d on d.badge_key = g.badge_key
   where g.identity_id = p_identity;

  return jsonb_build_object('earned', v_earned, 'granted', v_granted, 'progress', v_progress);
end;
$$;
revoke all on function app.seduh_badge_state(uuid, uuid, boolean) from public, anon, authenticated, service_role;

-- ============ the public door ============
create function public.public_seduh_badges(p_handle text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_handle   text := lower(btrim(coalesce(p_handle, '')));
  v_acc      uuid;
  v_identity uuid;
  v_vis_id   text;
  v_vis_rec  text;
  v_found    boolean := false;
  v_state    jsonb;
  v_defs     jsonb;
begin
  if v_handle ~ '^[a-z0-9](-?[a-z0-9])*$' and char_length(v_handle) between 3 and 30 then
    select a.id, a.identity_id, coalesce(s.vis_identity, 'hidden'), coalesce(s.vis_recorded_results, 'hidden')
      into v_acc, v_identity, v_vis_id, v_vis_rec
      from app.seduh_accounts a
      join app.seduh_identities i on i.id = a.identity_id
      left join app.seduh_profile_settings s on s.account_id = a.id
     where a.handle = v_handle and a.closed_at is null and a.adult_attested_at is not null and i.status = 'active';
    v_found := found;
  end if;

  -- A hidden name means no badges at all (the page has no identity to hang them on).
  if not v_found or v_vis_id <> 'public' then
    return jsonb_build_object('has_badges', false, 'earned', '[]'::jsonb, 'granted', '[]'::jsonb,
                              'locked', '[]'::jsonb, 'progress', '{}'::jsonb, 'earned_total', 0);
  end if;

  v_state := app.seduh_badge_state(v_acc, v_identity, v_vis_rec = 'public');

  -- The catalogue the page needs to draw (tier, kind, order) and the earned-kind keys not held yet (the locked shelf).
  select coalesce(jsonb_agg(jsonb_build_object('key', d.badge_key, 'tier', d.tier, 'awardable', d.awardable) order by d.sort_order), '[]'::jsonb)
    into v_defs
    from app.seduh_badge_defs d
   where d.kind = 'earned' and v_vis_rec = 'public'
     and not exists (select 1 from jsonb_array_elements(v_state -> 'earned') e where e ->> 'key' = d.badge_key);
  -- (defs of kind earned only; derived and manual badges are never shown locked)

  return jsonb_build_object(
    'has_badges', true,
    'earned',   (select coalesce(jsonb_agg(e || jsonb_build_object('tier', d.tier, 'band', null) order by d.sort_order), '[]'::jsonb)
                   from jsonb_array_elements(v_state -> 'earned') e join app.seduh_badge_defs d on d.badge_key = e ->> 'key'
                  where d.kind = 'earned'),
    -- "Granted by Seduh": the account-derived ones (founder, class of 2026) and the owner's hand-picked rows
    'granted',  (select coalesce(jsonb_agg(g.j || jsonb_build_object('tier', g.tier) order by g.sort_order), '[]'::jsonb)
                   from (select e as j, d.tier, d.sort_order from jsonb_array_elements(v_state -> 'earned') e
                           join app.seduh_badge_defs d on d.badge_key = e ->> 'key' where d.kind = 'derived'
                         union all
                         select x, d.tier, d.sort_order from jsonb_array_elements(v_state -> 'granted') x
                           join app.seduh_badge_defs d on d.badge_key = x ->> 'key') g),
    'locked',   v_defs,
    'progress', v_state -> 'progress',
    'earned_total', case when v_vis_rec = 'public' then (select count(*)::integer from app.seduh_badge_defs d where d.kind = 'earned') else 0 end);
end;
$$;
revoke all on function public.public_seduh_badges(text) from public, anon, authenticated, service_role;
grant execute on function public.public_seduh_badges(text) to anon, authenticated;
