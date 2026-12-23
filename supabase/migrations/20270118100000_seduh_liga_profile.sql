-- Seduh Score Next · T-ID2.LG: Liga Seduh on the Seduh ID profile
-- (Liga results publishing, PR 770, puts a Liga event in the public archive; this lets a claimed person's profile show it.
-- Owner answer 2026-12-23: "yes show their Seduh ID".)
--
-- WHAT CHANGES. app.seduh_recorded_rows and app.seduh_published_matches accept format 'liga_seduh' beside 'cup_taster' and
-- 'throwdown'. Nothing else about either function changes: every other line is a copy of 20261127120000_seduh_throwdown_profile.sql.
--   * A Liga payload's `podium` (rank, name, cafe) and `standings` (place, name, cafe, points) have the keys these functions read
--     (rank/place, name, cafe); `round`, `correct`, `total` and `timeSecs` are absent, so stage, score and time come back null and
--     the profile shows the PLACING only (League points are not carried to the profile: a deliberate, owner-visible limit).
--   * The same rule decides who a row belongs to (exactly one roster entry with that name and cafe, linked to the identity,
--     exactly one payload row with that name and cafe), the same "This isn't mine" dispute hides it, and the same test-event
--     rule excludes it. A brewer who withdrew is simply absent from the standings the publisher builds (unless on the podium).
--   * The results-page profile links and the discovery search also cover Liga, through the same two functions.
-- NO new door, table, grant or policy: both functions are `create or replace`, so their (revoked) grants are kept.
-- NEVER RETURNED: phone, email, user_id, any uuid or internal id, org_id, or a vote count (Liga's payload carries none).
--
-- ROLLBACK (nothing stored: functions only; safe at any time). Run the two statements below (uncommented) to put the
-- previous definitions back: both are the exact bodies of 20261127120000_seduh_throwdown_profile.sql, whose format list is
-- `('cup_taster', 'throwdown')`; no Liga row then reaches a profile. `create or replace` keeps the existing grants.
-- rollback:
--   create or replace function app.seduh_recorded_rows(p_account uuid, p_identity uuid)
--   returns table (event_id uuid, result_key text, dispute_id bigint, dispute_status text, dispute_at timestamptz, pos bigint, j jsonb)
--   language sql
--   stable
--   security definer
--   set search_path = ''
--   as $$
--     select c.event_id, k.key, d.id, d.status, d.created_at,
--            row_number() over (order by c.event_date desc nulls last, c.published_at desc, c.ord),
--            jsonb_build_object(
--              'event_name',     coalesce(nullif(left(btrim(c.payload ->> 'eventName'), 120), ''), c.event_name),
--              'format',         c.format,
--              'organiser_name', c.org_name,
--              'event_date',     c.event_date,
--              'placing',        case when c.place_txt ~ '^[0-9]{1,4}$' then c.place_txt::integer end,
--              'stage',          nullif(left(btrim(c.stage_txt), 60), ''),
--              -- the page shows a score only when BOTH figures are there
--              'correct',        case when c.correct_txt ~ '^[0-9]{1,4}$' and c.total_txt ~ '^[0-9]{1,4}$' then c.correct_txt::integer end,
--              'total',          case when c.correct_txt ~ '^[0-9]{1,4}$' and c.total_txt ~ '^[0-9]{1,4}$' then c.total_txt::integer end,
--              'time_secs',      case when c.time_txt ~ '^[0-9]{1,6}$' then c.time_txt::integer end,
--              'provenance',     'seduh_score')
--       from (
--         select e.id as event_id, pr.published_at, pr.payload, e.format, e.name as event_name, e.event_date, o.name as org_name,
--                x.ord, x.nm, x.cf,
--                -- only the keys the results page itself reads: a podium row has rank, correct and total (no round, no
--                -- time); a standings row has place, round, correct, total and timeSecs
--                case when x.is_standings then x.elem ->> 'place' else x.elem ->> 'rank' end as place_txt,
--                case when x.is_standings then x.elem ->> 'round' end as stage_txt,
--                x.elem ->> 'correct' as correct_txt, x.elem ->> 'total' as total_txt,
--                case when x.is_standings then x.elem ->> 'timeSecs' end as time_txt,
--                -- the same name and cafe twice in one publication names nobody
--                count(*) over (partition by pr.id, x.nm, x.cf) as same_rows,
--                -- the feed's rule: exactly one roster entry of the event carries that name and cafe
--                (select count(*) from public.event_entries en2
--                  where en2.event_id = e.id and btrim(en2.display_name) = x.nm
--                    and coalesce(btrim(en2.cafe), '') = x.cf) as same_entries
--           from public.people pe
--           join public.event_entries en on en.person_id = pe.id
--           join public.events e on e.id = en.event_id and e.org_id = pe.org_id
--           join public.orgs o on o.id = e.org_id
--           join public.public_results pr on pr.event_id = e.id
--           cross join lateral (
--             select s.elem, s.ord, btrim(s.elem ->> 'name') as nm, coalesce(btrim(s.elem ->> 'cafe'), '') as cf,
--                    (jsonb_typeof(pr.payload -> 'standings') = 'array' and jsonb_array_length(pr.payload -> 'standings') > 0) as is_standings
--               from jsonb_array_elements(
--                      case when jsonb_typeof(pr.payload -> 'standings') = 'array'
--                                and jsonb_array_length(pr.payload -> 'standings') > 0
--                           then pr.payload -> 'standings'
--                           when jsonb_typeof(pr.payload -> 'podium') = 'array' then pr.payload -> 'podium'
--                           else '[]'::jsonb end) with ordinality as s(elem, ord)
--              where jsonb_typeof(s.elem) = 'object' and nullif(btrim(s.elem ->> 'name'), '') is not null
--           ) x
--          where pe.global_person_id = p_identity
--            and e.is_test is not true
--            -- SEAM is_shadow: when MARCH-2027-BOARD-PLAN P1 adds events.is_shadow, add `and e.is_shadow is not true`
--            -- here AND in app.seduh_published_matches. A shadow-run result must never reach a profile.
--            and e.format in ('cup_taster', 'throwdown')   -- both formats publish `podium` and `standings` of the same shape (Throwdown: T-ID2.TD)
--            and x.nm = btrim(en.display_name)
--            and x.cf = coalesce(btrim(en.cafe), '')
--       ) c
--       cross join lateral (select app.seduh_result_key(c.event_id, c.nm, c.cf) as key) k
--       left join app.seduh_result_disputes d on d.account_id = p_account and d.event_id = c.event_id and d.result_key = k.key
--      where c.same_rows = 1 and c.same_entries = 1
--   $$;
--
--   create or replace function app.seduh_published_matches(p_event uuid, p_identity uuid)
--   returns table (event_id uuid, nm text, cf text, identity_id uuid)
--   language sql
--   stable
--   security definer
--   set search_path = ''
--   as $$
--     select c.event_id, c.nm, c.cf, c.gid
--       from (
--         select e.id as event_id, x.nm, x.cf, pe.global_person_id as gid,
--                count(*) over (partition by pr.id, x.nm, x.cf) as same_rows,
--                (select count(*) from public.event_entries en2
--                  where en2.event_id = e.id and btrim(en2.display_name) = x.nm
--                    and coalesce(btrim(en2.cafe), '') = x.cf) as same_entries
--           from public.people pe
--           join public.event_entries en on en.person_id = pe.id
--           join public.events e on e.id = en.event_id and e.org_id = pe.org_id
--           join public.public_results pr on pr.event_id = e.id
--           cross join lateral (
--             select btrim(s.elem ->> 'name') as nm, coalesce(btrim(s.elem ->> 'cafe'), '') as cf
--               from jsonb_array_elements(
--                      case when jsonb_typeof(pr.payload -> 'standings') = 'array'
--                                and jsonb_array_length(pr.payload -> 'standings') > 0
--                           then pr.payload -> 'standings'
--                           when jsonb_typeof(pr.payload -> 'podium') = 'array' then pr.payload -> 'podium'
--                           else '[]'::jsonb end) as s(elem)
--              where jsonb_typeof(s.elem) = 'object' and nullif(btrim(s.elem ->> 'name'), '') is not null
--           ) x
--          where pe.global_person_id is not null
--            and (p_identity is null or pe.global_person_id = p_identity)
--            and (p_event is null or e.id = p_event)
--            and e.is_test is not true
--            -- SEAM is_shadow: add `and e.is_shadow is not true` where the profile query does (MARCH-2027-BOARD-PLAN P1).
--            and e.format in ('cup_taster', 'throwdown')
--            and x.nm = btrim(en.display_name)
--            and x.cf = coalesce(btrim(en.cafe), '')
--       ) c
--      where c.same_rows = 1 and c.same_entries = 1
--        -- T-ID2.NM: a result the person said is not theirs is not theirs for search and results-page links either
--        and not app.seduh_result_hidden(c.gid, c.event_id, app.seduh_result_key(c.event_id, c.nm, c.cf))
--   $$;

create or replace function app.seduh_recorded_rows(p_account uuid, p_identity uuid)
returns table (event_id uuid, result_key text, dispute_id bigint, dispute_status text, dispute_at timestamptz, pos bigint, j jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select c.event_id, k.key, d.id, d.status, d.created_at,
         row_number() over (order by c.event_date desc nulls last, c.published_at desc, c.ord),
         jsonb_build_object(
           'event_name',     coalesce(nullif(left(btrim(c.payload ->> 'eventName'), 120), ''), c.event_name),
           'format',         c.format,
           'organiser_name', c.org_name,
           'event_date',     c.event_date,
           'placing',        case when c.place_txt ~ '^[0-9]{1,4}$' then c.place_txt::integer end,
           'stage',          nullif(left(btrim(c.stage_txt), 60), ''),
           -- the page shows a score only when BOTH figures are there
           'correct',        case when c.correct_txt ~ '^[0-9]{1,4}$' and c.total_txt ~ '^[0-9]{1,4}$' then c.correct_txt::integer end,
           'total',          case when c.correct_txt ~ '^[0-9]{1,4}$' and c.total_txt ~ '^[0-9]{1,4}$' then c.total_txt::integer end,
           'time_secs',      case when c.time_txt ~ '^[0-9]{1,6}$' then c.time_txt::integer end,
           'provenance',     'seduh_score')
    from (
      select e.id as event_id, pr.published_at, pr.payload, e.format, e.name as event_name, e.event_date, o.name as org_name,
             x.ord, x.nm, x.cf,
             -- only the keys the results page itself reads: a podium row has rank, correct and total (no round, no
             -- time); a standings row has place, round, correct, total and timeSecs
             case when x.is_standings then x.elem ->> 'place' else x.elem ->> 'rank' end as place_txt,
             case when x.is_standings then x.elem ->> 'round' end as stage_txt,
             x.elem ->> 'correct' as correct_txt, x.elem ->> 'total' as total_txt,
             case when x.is_standings then x.elem ->> 'timeSecs' end as time_txt,
             -- the same name and cafe twice in one publication names nobody
             count(*) over (partition by pr.id, x.nm, x.cf) as same_rows,
             -- the feed's rule: exactly one roster entry of the event carries that name and cafe
             (select count(*) from public.event_entries en2
               where en2.event_id = e.id and btrim(en2.display_name) = x.nm
                 and coalesce(btrim(en2.cafe), '') = x.cf) as same_entries
        from public.people pe
        join public.event_entries en on en.person_id = pe.id
        join public.events e on e.id = en.event_id and e.org_id = pe.org_id
        join public.orgs o on o.id = e.org_id
        join public.public_results pr on pr.event_id = e.id
        cross join lateral (
          select s.elem, s.ord, btrim(s.elem ->> 'name') as nm, coalesce(btrim(s.elem ->> 'cafe'), '') as cf,
                 (jsonb_typeof(pr.payload -> 'standings') = 'array' and jsonb_array_length(pr.payload -> 'standings') > 0) as is_standings
            from jsonb_array_elements(
                   case when jsonb_typeof(pr.payload -> 'standings') = 'array'
                             and jsonb_array_length(pr.payload -> 'standings') > 0
                        then pr.payload -> 'standings'
                        when jsonb_typeof(pr.payload -> 'podium') = 'array' then pr.payload -> 'podium'
                        else '[]'::jsonb end) with ordinality as s(elem, ord)
           where jsonb_typeof(s.elem) = 'object' and nullif(btrim(s.elem ->> 'name'), '') is not null
        ) x
       where pe.global_person_id = p_identity
         and e.is_test is not true
         -- SEAM is_shadow: when MARCH-2027-BOARD-PLAN P1 adds events.is_shadow, add `and e.is_shadow is not true`
         -- here AND in app.seduh_published_matches. A shadow-run result must never reach a profile.
         and e.format in ('cup_taster', 'throwdown', 'liga_seduh')   -- all three publish `podium` and `standings` of the same keys (Liga: T-ID2.LG; it has no correct, total or time)
         and x.nm = btrim(en.display_name)
         and x.cf = coalesce(btrim(en.cafe), '')
    ) c
    cross join lateral (select app.seduh_result_key(c.event_id, c.nm, c.cf) as key) k
    left join app.seduh_result_disputes d on d.account_id = p_account and d.event_id = c.event_id and d.result_key = k.key
   where c.same_rows = 1 and c.same_entries = 1
$$;

create or replace function app.seduh_published_matches(p_event uuid, p_identity uuid)
returns table (event_id uuid, nm text, cf text, identity_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select c.event_id, c.nm, c.cf, c.gid
    from (
      select e.id as event_id, x.nm, x.cf, pe.global_person_id as gid,
             count(*) over (partition by pr.id, x.nm, x.cf) as same_rows,
             (select count(*) from public.event_entries en2
               where en2.event_id = e.id and btrim(en2.display_name) = x.nm
                 and coalesce(btrim(en2.cafe), '') = x.cf) as same_entries
        from public.people pe
        join public.event_entries en on en.person_id = pe.id
        join public.events e on e.id = en.event_id and e.org_id = pe.org_id
        join public.public_results pr on pr.event_id = e.id
        cross join lateral (
          select btrim(s.elem ->> 'name') as nm, coalesce(btrim(s.elem ->> 'cafe'), '') as cf
            from jsonb_array_elements(
                   case when jsonb_typeof(pr.payload -> 'standings') = 'array'
                             and jsonb_array_length(pr.payload -> 'standings') > 0
                        then pr.payload -> 'standings'
                        when jsonb_typeof(pr.payload -> 'podium') = 'array' then pr.payload -> 'podium'
                        else '[]'::jsonb end) as s(elem)
           where jsonb_typeof(s.elem) = 'object' and nullif(btrim(s.elem ->> 'name'), '') is not null
        ) x
       where pe.global_person_id is not null
         and (p_identity is null or pe.global_person_id = p_identity)
         and (p_event is null or e.id = p_event)
         and e.is_test is not true
         -- SEAM is_shadow: add `and e.is_shadow is not true` where the profile query does (MARCH-2027-BOARD-PLAN P1).
         and e.format in ('cup_taster', 'throwdown', 'liga_seduh')
         and x.nm = btrim(en.display_name)
         and x.cf = coalesce(btrim(en.cafe), '')
    ) c
   where c.same_rows = 1 and c.same_entries = 1
     -- T-ID2.NM: a result the person said is not theirs is not theirs for search and results-page links either
     and not app.seduh_result_hidden(c.gid, c.event_id, app.seduh_result_key(c.event_id, c.nm, c.cf))
$$;
