-- Seduh Score Next · BTC: refuse a finish time that is not a real time (finish-time check, rehearsal 2026-12-28)
--
-- Found in the March 2027 BTC rehearsal: confirm_btc_match stored any text as a preliminary finish time. The phone
-- screen checks it, the database did not, so a bad note (or one from a stale queued operation) was kept and
-- btc_seeding_order silently read that team as having no time, which sends a tie at the cut to a hand-made order.
--
-- What changes: ONE function, confirm_btc_match, same signature (grants and revokes in force stay). A typed
-- preliminary note must match M:SS / MM:SS (seconds 00-59), be longer than 0:00 and no more than 10:00 (the same limit as
-- src/formats/btc/scoring.js maxTimeSecsForRound); otherwise P0001 with hint btc_time_invalid. A blank note is still
-- accepted (the existing test 014 pins "a blank time note is stored as null"). Knockout notes are optional and
-- unchanged. Nothing is stored differently and no existing row is touched.
--
-- Not applied to the cloud by this file's merge: push it as a separate, approved step.
--
-- rollback (restores 20261125110000_btc_void_cup.sql's body; run in a transaction):
--
--   create or replace function public.confirm_btc_match(p_operation_id uuid, p_org_id uuid, p_match_id uuid, p_expected_updated_at timestamp with time zone, p_votes jsonb, p_fastest_team_id uuid, p_team1_signature boolean, p_team2_signature boolean, p_team1_time_note text, p_team2_time_note text)
--    returns void
--    language plpgsql
--    set search_path to ''
--   as $function$
--   declare
--     v_round text;
--     v_updated_at timestamptz;
--     v_cups int;
--     v_judge_count int;
--     v_vote_count int;
--   begin
--     if exists (select 1 from public.processed_operations where id = p_operation_id) then
--       return;
--     end if;
--
--     if p_org_id is null or p_org_id is distinct from app.org_id_for_btc_match(p_match_id) then
--       raise exception 'confirm_btc_match: match not found';
--     end if;
--
--     select round, updated_at into v_round, v_updated_at
--     from public.btc_matches where id = p_match_id
--     for update;
--
--     if v_round is null then
--       raise exception 'confirm_btc_match: match not found';
--     end if;
--
--     -- Re-check the ledger now that the row is locked (see 20260922091000's own comment
--     -- on this exact re-check for why it must happen after the lock, not just before it).
--     if exists (select 1 from public.processed_operations where id = p_operation_id) then
--       return;
--     end if;
--
--     if v_updated_at is distinct from p_expected_updated_at then
--       raise exception 'CONFLICT: match % has been modified since it was read', p_match_id
--         using detail = json_build_object(
--                 'match_id', p_match_id,
--                 'current_updated_at', v_updated_at,
--                 'expected_updated_at', p_expected_updated_at
--               )::text,
--               errcode = 'P0002';
--     end if;
--
--     if v_round = 'preliminary' and (p_team1_signature or p_team2_signature) then
--       raise exception 'confirm_btc_match: the signature-beverage bonus does not apply in the preliminary round';
--     end if;
--
--     v_cups := app.btc_cups_for_round(v_round);
--
--     -- Judges are on record for transparency, not tied to individual votes — but the
--     -- match must still carry exactly 3 of them before it can be confirmed.
--     select count(*) into v_judge_count
--     from public.btc_match_judges where match_id = p_match_id;
--     if v_judge_count <> 3 then
--       raise exception 'confirm_btc_match: match must have exactly 3 judges (has %)', v_judge_count;
--     end if;
--
--     if exists (
--       select 1 from jsonb_array_elements(p_votes) v
--       where (v->>'cup_number')::int < 1 or (v->>'cup_number')::int > v_cups
--     ) then
--       raise exception 'confirm_btc_match: cup numbers must be between 1 and % for a % match', v_cups, v_round;
--     end if;
--
--     if exists (
--       select 1 from jsonb_array_elements(p_votes) v
--       where (v->>'team1_tokens')::int < 0 or (v->>'team1_tokens')::int > 3
--     ) then
--       raise exception 'confirm_btc_match: each cup''s tokens must be between 0 and 3';
--     end if;
--
--     -- A void cup gives both teams nothing: it must not also carry team1 tokens. An entry without the key (a draft or a
--     -- queued operation from before this change) is not void.
--     if exists (
--       select 1 from jsonb_array_elements(p_votes) v
--       where coalesce((v->>'voided')::boolean, false) and (v->>'team1_tokens')::int <> 0
--     ) then
--       raise exception 'confirm_btc_match: a void cup cannot hold tokens';
--     end if;
--
--     delete from public.btc_cup_votes where match_id = p_match_id;
--
--     insert into public.btc_cup_votes (match_id, cup_number, team1_tokens, voided)
--     select p_match_id,
--            (v->>'cup_number')::smallint,
--            (v->>'team1_tokens')::smallint,
--            coalesce((v->>'voided')::boolean, false)
--     from jsonb_array_elements(p_votes) v;
--
--     -- Strict confirm, same shape as before: the unique (match_id, cup_number) constraint
--     -- plus the cup-range check above make "count = cups" equivalent to "every cup 1..cups
--     -- scored exactly once", so a short payload fails with the friendly message, not a
--     -- raw constraint error. A void cup is a scored cup.
--     select count(*) into v_vote_count from public.btc_cup_votes where match_id = p_match_id;
--     if v_vote_count <> v_cups then
--       raise exception 'confirm_btc_match: % of % cups are missing a score', v_cups - v_vote_count, v_cups;
--     end if;
--
--     insert into public.btc_match_bonuses
--       (match_id, fastest_team_id, team1_signature_beverage, team2_signature_beverage)
--     values
--       (p_match_id, p_fastest_team_id, coalesce(p_team1_signature, false), coalesce(p_team2_signature, false))
--     on conflict (match_id) do update
--       set fastest_team_id = excluded.fastest_team_id,
--           team1_signature_beverage = excluded.team1_signature_beverage,
--           team2_signature_beverage = excluded.team2_signature_beverage;
--
--     update public.btc_matches
--     set status = 'confirmed',
--         team1_time_note = nullif(btrim(p_team1_time_note), ''),
--         team2_time_note = nullif(btrim(p_team2_time_note), '')
--     where id = p_match_id;
--
--     insert into public.processed_operations (id, org_id, kind)
--     values (p_operation_id, p_org_id, 'confirm_btc_match');
--
--     perform app.advance_btc_bracket(p_match_id);
--   end;
--   $function$;

create or replace function public.confirm_btc_match(p_operation_id uuid, p_org_id uuid, p_match_id uuid, p_expected_updated_at timestamp with time zone, p_votes jsonb, p_fastest_team_id uuid, p_team1_signature boolean, p_team2_signature boolean, p_team1_time_note text, p_team2_time_note text)
 returns void
 language plpgsql
 set search_path to ''
as $function$
declare
  v_round text;
  v_updated_at timestamptz;
  v_cups int;
  v_judge_count int;
  v_vote_count int;
  v_note text;
  v_secs int;
begin
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return;
  end if;

  if p_org_id is null or p_org_id is distinct from app.org_id_for_btc_match(p_match_id) then
    raise exception 'confirm_btc_match: match not found';
  end if;

  select round, updated_at into v_round, v_updated_at
  from public.btc_matches where id = p_match_id
  for update;

  if v_round is null then
    raise exception 'confirm_btc_match: match not found';
  end if;

  -- Re-check the ledger now that the row is locked (see 20260922091000's own comment
  -- on this exact re-check for why it must happen after the lock, not just before it).
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return;
  end if;

  if v_updated_at is distinct from p_expected_updated_at then
    raise exception 'CONFLICT: match % has been modified since it was read', p_match_id
      using detail = json_build_object(
              'match_id', p_match_id,
              'current_updated_at', v_updated_at,
              'expected_updated_at', p_expected_updated_at
            )::text,
            errcode = 'P0002';
  end if;

  -- A finish time that is TYPED must be a real one: minutes and seconds ("8:42"), longer than 0:00, and within the
  -- preliminary limit (10:00; a team that does not finish records the limit). The phone screen already checks this, so
  -- the database is the second line: a text like "abc" would otherwise be stored and quietly drop the team from the
  -- cut's shortest-time rule (the view reads only M:SS). A BLANK note is still accepted, as before (the screen asks for
  -- it; a team without one is ordered by hand at the cut).
  if v_round = 'preliminary' then
    foreach v_note in array array[btrim(p_team1_time_note), btrim(p_team2_time_note)] loop
      if v_note is not null and v_note <> '' then
        if v_note !~ '^[0-9]{1,2}:[0-5][0-9]$' then
          raise exception 'confirm_btc_match: a finish time must be minutes and seconds, like 8:42'
            using errcode = 'P0001', hint = 'btc_time_invalid';
        end if;
        v_secs := split_part(v_note, ':', 1)::int * 60 + split_part(v_note, ':', 2)::int;
        if v_secs < 1 or v_secs > 600 then
          raise exception 'confirm_btc_match: a preliminary finish time must be longer than 0:00 and no more than 10:00'
            using errcode = 'P0001', hint = 'btc_time_invalid';
        end if;
      end if;
    end loop;
  end if;

  if v_round = 'preliminary' and (p_team1_signature or p_team2_signature) then
    raise exception 'confirm_btc_match: the signature-beverage bonus does not apply in the preliminary round';
  end if;

  v_cups := app.btc_cups_for_round(v_round);

  -- Judges are on record for transparency, not tied to individual votes — but the
  -- match must still carry exactly 3 of them before it can be confirmed.
  select count(*) into v_judge_count
  from public.btc_match_judges where match_id = p_match_id;
  if v_judge_count <> 3 then
    raise exception 'confirm_btc_match: match must have exactly 3 judges (has %)', v_judge_count;
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_votes) v
    where (v->>'cup_number')::int < 1 or (v->>'cup_number')::int > v_cups
  ) then
    raise exception 'confirm_btc_match: cup numbers must be between 1 and % for a % match', v_cups, v_round;
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_votes) v
    where (v->>'team1_tokens')::int < 0 or (v->>'team1_tokens')::int > 3
  ) then
    raise exception 'confirm_btc_match: each cup''s tokens must be between 0 and 3';
  end if;

  -- A void cup gives both teams nothing: it must not also carry team1 tokens. An entry without the key (a draft or a
  -- queued operation from before this change) is not void.
  if exists (
    select 1 from jsonb_array_elements(p_votes) v
    where coalesce((v->>'voided')::boolean, false) and (v->>'team1_tokens')::int <> 0
  ) then
    raise exception 'confirm_btc_match: a void cup cannot hold tokens';
  end if;

  delete from public.btc_cup_votes where match_id = p_match_id;

  insert into public.btc_cup_votes (match_id, cup_number, team1_tokens, voided)
  select p_match_id,
         (v->>'cup_number')::smallint,
         (v->>'team1_tokens')::smallint,
         coalesce((v->>'voided')::boolean, false)
  from jsonb_array_elements(p_votes) v;

  -- Strict confirm, same shape as before: the unique (match_id, cup_number) constraint
  -- plus the cup-range check above make "count = cups" equivalent to "every cup 1..cups
  -- scored exactly once", so a short payload fails with the friendly message, not a
  -- raw constraint error. A void cup is a scored cup.
  select count(*) into v_vote_count from public.btc_cup_votes where match_id = p_match_id;
  if v_vote_count <> v_cups then
    raise exception 'confirm_btc_match: % of % cups are missing a score', v_cups - v_vote_count, v_cups;
  end if;

  insert into public.btc_match_bonuses
    (match_id, fastest_team_id, team1_signature_beverage, team2_signature_beverage)
  values
    (p_match_id, p_fastest_team_id, coalesce(p_team1_signature, false), coalesce(p_team2_signature, false))
  on conflict (match_id) do update
    set fastest_team_id = excluded.fastest_team_id,
        team1_signature_beverage = excluded.team1_signature_beverage,
        team2_signature_beverage = excluded.team2_signature_beverage;

  update public.btc_matches
  set status = 'confirmed',
      team1_time_note = nullif(btrim(p_team1_time_note), ''),
      team2_time_note = nullif(btrim(p_team2_time_note), '')
  where id = p_match_id;

  insert into public.processed_operations (id, org_id, kind)
  values (p_operation_id, p_org_id, 'confirm_btc_match');

  perform app.advance_btc_bracket(p_match_id);
end;
$function$;
