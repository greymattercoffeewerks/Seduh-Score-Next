-- Seduh Score Next · Seduh ID badges: Founder is the owner alone; the rest of the first 25 are Pioneers (owner decision, 23 Dec 2026).
--
-- WHAT CHANGES. app.seduh_badge_state (the one rule for who holds which badge):
--   * Founder: Seduh ID #0001 only (founding_number = 1, the number only the owner can be given).
--   * Pioneer (new badge, derived, teal): Seduh IDs #0002 to #0025. It shows on the "Granted by Seduh" shelf like Founder and
--     Class of 2026 (the public door lists every derived badge, so the door is untouched).
-- Nothing is stored per person: who holds a badge is derived from the account row, so this takes effect for everyone at once.
-- The previous rule (Founder = #0001 to #0025) was live from the 5.18.0 release; anyone numbered #0002 to #0025 who showed
-- Founder now shows Pioneer instead.
--
-- ROLLBACK: restore the previous function body (pasted below) and remove the new catalogue row. No grant can name a derived badge,
-- so the delete cannot meet a foreign key.
-- rollback:
--   delete from app.seduh_badge_defs where badge_key = 'pioneer';
--   create or replace function app.seduh_badge_state(p_account uuid, p_identity uuid, p_results boolean)
--   returns jsonb
--   language plpgsql
--   stable
--   security definer
--   set search_path = ''
--   as $$
--   declare
--     v_earned   jsonb := '[]'::jsonb;
--     v_granted  jsonb := '[]'::jsonb;
--     v_progress jsonb := '{}'::jsonb;
--     v_founding integer;
--     v_claimed  timestamptz;
--     v_n        integer;
--     v_podiums  integer := 0;
--     v_events   integer := 0;
--     v_formats  integer := 0;
--     v_d        date;
--     v_rows     jsonb := '[]'::jsonb;
--   begin
--     select a.founding_number, a.claimed_at into v_founding, v_claimed
--       from app.seduh_accounts a where a.identity_id = p_identity and a.closed_at is null;
--   
--     if v_founding is not null and v_founding <= 25 then
--       v_earned := v_earned || jsonb_build_array(jsonb_build_object('key', 'founder', 'earned_on', (v_claimed at time zone 'Asia/Brunei')::date));
--     end if;
--     if v_claimed is not null and v_claimed < timestamptz '2027-01-01 00:00:00+08' then
--       v_earned := v_earned || jsonb_build_array(jsonb_build_object('key', 'class_of_2026', 'earned_on', (v_claimed at time zone 'Asia/Brunei')::date));
--     end if;
--   
--     if p_results then
--       -- one pass over the recorded rows (disputed results already dropped), then plain queries over that snapshot
--       select coalesce(jsonb_agg(jsonb_build_object('event_id', r.event_id, 'format', r.j ->> 'format',
--                                                    'event_date', r.j ->> 'event_date', 'plc', r.j ->> 'placing')), '[]'::jsonb)
--         into v_rows
--         from app.seduh_recorded_rows(p_account, p_identity) r
--        where r.dispute_id is null;
--   
--       select count(*) into v_n from jsonb_to_recordset(v_rows) as t(event_id uuid, format text, event_date date, plc text);
--       if v_n >= 1 then
--         select min(event_date) into v_d from jsonb_to_recordset(v_rows) as t(event_id uuid, format text, event_date date, plc text);
--         v_earned := v_earned || jsonb_build_array(jsonb_build_object('key', 'first_pour', 'earned_on', v_d));
--       end if;
--   
--       select count(*) into v_podiums
--         from jsonb_to_recordset(v_rows) as t(event_id uuid, format text, event_date date, plc text)
--        where plc ~ '^[0-9]+$' and plc::integer between 1 and 3;
--       if v_podiums >= 1 then
--         select min(event_date) into v_d
--           from jsonb_to_recordset(v_rows) as t(event_id uuid, format text, event_date date, plc text)
--          where plc ~ '^[0-9]+$' and plc::integer between 1 and 3;
--         v_earned := v_earned || jsonb_build_array(jsonb_build_object('key', 'podium', 'earned_on', v_d));
--       end if;
--       if exists (select 1 from jsonb_to_recordset(v_rows) as t(event_id uuid, format text, event_date date, plc text) where plc = '1') then
--         select min(event_date) into v_d
--           from jsonb_to_recordset(v_rows) as t(event_id uuid, format text, event_date date, plc text) where plc = '1';
--         v_earned := v_earned || jsonb_build_array(jsonb_build_object('key', 'champion', 'earned_on', v_d));
--       end if;
--       if v_podiums >= 3 then
--         select d into v_d from (
--           select event_date as d from jsonb_to_recordset(v_rows) as t(event_id uuid, format text, event_date date, plc text)
--            where plc ~ '^[0-9]+$' and plc::integer between 1 and 3
--            order by event_date nulls last offset 2 limit 1) q;
--         v_earned := v_earned || jsonb_build_array(jsonb_build_object('key', 'hat_trick', 'earned_on', v_d));
--       end if;
--       v_progress := v_progress || jsonb_build_object('hat_trick', jsonb_build_object('have', least(v_podiums, 3), 'need', 3));
--   
--       select count(distinct event_id) into v_events from jsonb_to_recordset(v_rows) as t(event_id uuid, format text, event_date date, plc text);
--       if v_events >= 5 then
--         select d into v_d from (
--           select min(event_date) as d from jsonb_to_recordset(v_rows) as t(event_id uuid, format text, event_date date, plc text)
--            group by event_id order by 1 nulls last offset 4 limit 1) q;
--         v_earned := v_earned || jsonb_build_array(jsonb_build_object('key', 'regular', 'earned_on', v_d));
--       end if;
--       v_progress := v_progress || jsonb_build_object('regular', jsonb_build_object('have', least(v_events, 5), 'need', 5));
--   
--       select count(distinct format) into v_formats
--         from jsonb_to_recordset(v_rows) as t(event_id uuid, format text, event_date date, plc text) where format is not null;
--       if v_formats >= 3 then
--         select d into v_d from (
--           select min(event_date) as d from jsonb_to_recordset(v_rows) as t(event_id uuid, format text, event_date date, plc text)
--            where format is not null group by format order by 1 nulls last offset 2 limit 1) q;
--         v_earned := v_earned || jsonb_build_array(jsonb_build_object('key', 'all_rounder', 'earned_on', v_d));
--       end if;
--       v_progress := v_progress || jsonb_build_object('all_rounder', jsonb_build_object('have', least(v_formats, 3), 'need', 3));
--   
--       select min(event_date) into v_d
--         from jsonb_to_recordset(v_rows) as t(event_id uuid, format text, event_date date, plc text)
--        where event_date >= date '2026-01-01' and event_date < date '2027-01-01';
--       if v_d is not null then
--         v_earned := v_earned || jsonb_build_array(jsonb_build_object('key', 'launch_season', 'earned_on', v_d));
--       end if;
--     end if;
--   
--     select coalesce(jsonb_agg(jsonb_build_object('key', g.badge_key, 'granted_on', (g.granted_at at time zone 'Asia/Brunei')::date)
--                               order by d.sort_order), '[]'::jsonb)
--       into v_granted
--       from app.seduh_badge_grants g join app.seduh_badge_defs d on d.badge_key = g.badge_key
--      where g.identity_id = p_identity;
--   
--     return jsonb_build_object('earned', v_earned, 'granted', v_granted, 'progress', v_progress);
--   end;
--   $$;
--   revoke all on function app.seduh_badge_state(uuid, uuid, boolean) from public, anon, authenticated, service_role;

insert into app.seduh_badge_defs (badge_key, tier, kind, sort_order, awardable) values
  ('pioneer', 'teal', 'derived', 215, true);

create or replace function app.seduh_badge_state(p_account uuid, p_identity uuid, p_results boolean)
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

  -- Founder is Seduh ID #0001 alone (the owner's). The rest of the first 25 are Pioneers.
  if v_founding = 1 then
    v_earned := v_earned || jsonb_build_array(jsonb_build_object('key', 'founder', 'earned_on', (v_claimed at time zone 'Asia/Brunei')::date));
  elsif v_founding between 2 and 25 then
    v_earned := v_earned || jsonb_build_array(jsonb_build_object('key', 'pioneer', 'earned_on', (v_claimed at time zone 'Asia/Brunei')::date));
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
