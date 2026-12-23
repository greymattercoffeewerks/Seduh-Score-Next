-- Seduh Score Next · Seduh ID badges, phase 4: rarity ("Top 5% of competitors"; a badge under 10% is Rare).
--
-- WHAT THIS ADDS.
--   * app.seduh_badge_rarity            one row per earned-kind badge: holders, population, band, computed_at. No API grant.
--   * app.seduh_badge_rarity_refresh()  recomputes the table from every identity (owner SQL only: every API role, the service role too, is revoked). NOT scheduled by
--     this migration: the owner schedules it nightly (pg_cron or the platform's scheduler) once reviewed, like the feed's
--     auto_run. Until it has run, every band is null and the page shows no rarity.
--   * public.public_seduh_badges        replaced (copy of 20270120100000 plus the band lookup). Same shape, band now filled.
--
-- THE RULES (owner decisions 2026-12-23).
--   * POPULATION = active Seduh IDs with at least one recorded result (their results are already public), claimed or not, so
--     claiming never changes anyone's rarity. HOLDERS = those of them who hold the badge by app.seduh_badge_state (the same rule
--     as the page; a person's own disputes are ignored here, which can only move a band by a rounding step).
--   * NO RARITY UNTIL POPULATION >= 50: below that a percentage means nothing and could point at one person. Every band is null.
--   * BAND = the smallest of 1, 5, 10, 25 that the holders' share (percent of population) is within; a share above 25 is common
--     (null). Rare = band <= 10. Only rounded bands are stored or shown, never a count or exact percentage.
--   * Only earned-kind badges have a rarity (founder, class of 2026 and the hand-picked ones are not results).
--
-- ROLLBACK (nothing else depends on it; safe at any time):
-- rollback:
--   -- restore the previous door body (from 20270120100000_seduh_badges.sql):
--   create or replace function public.public_seduh_badges(p_handle text)
--   returns jsonb
--   language plpgsql
--   stable
--   security definer
--   set search_path = ''
--   as $$
--   declare
--     v_handle   text := lower(btrim(coalesce(p_handle, '')));
--     v_acc      uuid;
--     v_identity uuid;
--     v_vis_id   text;
--     v_vis_rec  text;
--     v_found    boolean := false;
--     v_state    jsonb;
--     v_defs     jsonb;
--   begin
--     if v_handle ~ '^[a-z0-9](-?[a-z0-9])*$' and char_length(v_handle) between 3 and 30 then
--       select a.id, a.identity_id, coalesce(s.vis_identity, 'hidden'), coalesce(s.vis_recorded_results, 'hidden')
--         into v_acc, v_identity, v_vis_id, v_vis_rec
--         from app.seduh_accounts a
--         join app.seduh_identities i on i.id = a.identity_id
--         left join app.seduh_profile_settings s on s.account_id = a.id
--        where a.handle = v_handle and a.closed_at is null and a.adult_attested_at is not null and i.status = 'active';
--       v_found := found;
--     end if;
--   
--     -- A hidden name means no badges at all (the page has no identity to hang them on).
--     if not v_found or v_vis_id <> 'public' then
--       return jsonb_build_object('has_badges', false, 'earned', '[]'::jsonb, 'granted', '[]'::jsonb,
--                                 'locked', '[]'::jsonb, 'progress', '{}'::jsonb, 'earned_total', 0);
--     end if;
--   
--     v_state := app.seduh_badge_state(v_acc, v_identity, v_vis_rec = 'public');
--   
--     -- The catalogue the page needs to draw (tier, kind, order) and the earned-kind keys not held yet (the locked shelf).
--     select coalesce(jsonb_agg(jsonb_build_object('key', d.badge_key, 'tier', d.tier, 'awardable', d.awardable) order by d.sort_order), '[]'::jsonb)
--       into v_defs
--       from app.seduh_badge_defs d
--      where d.kind = 'earned' and v_vis_rec = 'public'
--        and not exists (select 1 from jsonb_array_elements(v_state -> 'earned') e where e ->> 'key' = d.badge_key);
--     -- (defs of kind earned only; derived and manual badges are never shown locked)
--   
--     return jsonb_build_object(
--       'has_badges', true,
--       'earned',   (select coalesce(jsonb_agg(e || jsonb_build_object('tier', d.tier, 'band', null) order by d.sort_order), '[]'::jsonb)
--                      from jsonb_array_elements(v_state -> 'earned') e join app.seduh_badge_defs d on d.badge_key = e ->> 'key'
--                     where d.kind = 'earned'),
--       -- "Granted by Seduh": the account-derived ones (founder, class of 2026) and the owner's hand-picked rows
--       'granted',  (select coalesce(jsonb_agg(g.j || jsonb_build_object('tier', g.tier) order by g.sort_order), '[]'::jsonb)
--                      from (select e as j, d.tier, d.sort_order from jsonb_array_elements(v_state -> 'earned') e
--                              join app.seduh_badge_defs d on d.badge_key = e ->> 'key' where d.kind = 'derived'
--                            union all
--                            select x, d.tier, d.sort_order from jsonb_array_elements(v_state -> 'granted') x
--                              join app.seduh_badge_defs d on d.badge_key = x ->> 'key') g),
--       'locked',   v_defs,
--       'progress', v_state -> 'progress',
--       'earned_total', case when v_vis_rec = 'public' then (select count(*)::integer from app.seduh_badge_defs d where d.kind = 'earned') else 0 end);
--   end;
--   $$;
--   revoke all on function public.public_seduh_badges(text) from public, anon, authenticated, service_role;
--   grant execute on function public.public_seduh_badges(text) to anon, authenticated;
--   drop function if exists app.seduh_badge_rarity_refresh();
--   drop table if exists app.seduh_badge_rarity;

create table app.seduh_badge_rarity (
  badge_key   text primary key references app.seduh_badge_defs (badge_key) on delete cascade,
  holders     integer not null default 0,
  population  integer not null default 0,
  band        integer,
  computed_at timestamptz not null default now(),
  constraint seduh_badge_rarity_band_vocab check (band is null or band in (1, 5, 10, 25)),
  constraint seduh_badge_rarity_counts check (holders >= 0 and population >= 0 and holders <= population)
);
alter table app.seduh_badge_rarity enable row level security;
revoke all on app.seduh_badge_rarity from public, anon, authenticated, service_role;

create function app.seduh_badge_rarity_refresh()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pop    integer := 0;
  v_ident  uuid;
  v_state  jsonb;
  v_counts jsonb := '{}'::jsonb;
  v_key    text;
  v_n      integer;
  v_pct    numeric;
  v_band   integer;
  d        record;
begin
  -- Population and holders in one pass over the identities that have at least one recorded result.
  for v_ident in
    select distinct pe.global_person_id
      from public.people pe
      join app.seduh_identities i on i.id = pe.global_person_id and i.status = 'active'
     where pe.global_person_id is not null
  loop
    if not exists (select 1 from app.seduh_recorded_rows(null, v_ident) r where r.dispute_id is null) then
      continue;
    end if;
    v_pop := v_pop + 1;
    v_state := app.seduh_badge_state(null, v_ident, true);
    for v_key in select e ->> 'key' from jsonb_array_elements(v_state -> 'earned') e loop
      v_counts := jsonb_set(v_counts, array[v_key], to_jsonb(coalesce((v_counts ->> v_key)::integer, 0) + 1));
    end loop;
  end loop;

  for d in select badge_key from app.seduh_badge_defs where kind = 'earned' loop
    v_n := coalesce((v_counts ->> d.badge_key)::integer, 0);
    v_band := null;
    if v_pop >= 50 and v_n > 0 then
      v_pct := 100.0 * v_n / v_pop;
      v_band := case when v_pct <= 1 then 1 when v_pct <= 5 then 5 when v_pct <= 10 then 10 when v_pct <= 25 then 25 end;
    end if;
    insert into app.seduh_badge_rarity (badge_key, holders, population, band, computed_at)
      values (d.badge_key, least(v_n, v_pop), v_pop, v_band, now())
      on conflict (badge_key) do update
        set holders = excluded.holders, population = excluded.population, band = excluded.band, computed_at = excluded.computed_at;
  end loop;
  return v_pop;
end;
$$;
revoke all on function app.seduh_badge_rarity_refresh() from public, anon, authenticated, service_role;
-- Owner SQL (or a scheduler running as the owner) calls it: select app.seduh_badge_rarity_refresh();

create or replace function public.public_seduh_badges(p_handle text)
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
    -- band: the rounded "top N percent" the nightly job stored, or null (common, or too few people for a rarity to mean anything)
    'earned',   (select coalesce(jsonb_agg(e || jsonb_build_object('tier', d.tier, 'band', r.band) order by d.sort_order), '[]'::jsonb)
                   from jsonb_array_elements(v_state -> 'earned') e join app.seduh_badge_defs d on d.badge_key = e ->> 'key'
                   left join app.seduh_badge_rarity r on r.badge_key = d.badge_key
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
