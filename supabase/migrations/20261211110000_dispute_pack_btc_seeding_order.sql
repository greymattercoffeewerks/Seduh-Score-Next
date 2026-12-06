-- Seduh Score Next · BTC dispute pack: the cut's seed order, and how each tie was settled, join the record
--
-- Why: the database now applies the committee's time rule at the cut (20261211100000), so a tie can be settled with
-- no row in btc_seeding_tiebreaks (that table holds only the organiser's records). A disputed cut would then have
-- no record of why a team went through. The pack gains btc.seeding_order (the view's rows: seed, points, decided_by,
-- time_sum_secs, reason) with a count, and pack_version moves 2 -> 3. Built on 20261210100000 (the pack with draws and
-- the organiser's tie-breaks): that body is the one extended here.
--
-- Security shape is unchanged: the same SECURITY INVOKER function, the same membership guard and unified "not found",
-- the same single snapshot (STABLE). The new read is btc_seeding_order, a security_invoker view over the member-only
-- tables, so a non-member reads nothing. Rows carry team ids, points, a seed and the organiser's reason text (already
-- in the pack through btc_seeding_tiebreaks); no contact detail. Grants are untouched (CREATE OR REPLACE keeps them).
--
-- rollback:
--   run the CREATE OR REPLACE FUNCTION public.get_dispute_pack statement from 20261210100000_dispute_pack_btc_draws.sql
--   verbatim (pack_version back to 2, the new key, count and about line gone). Grants are not affected.

create or replace function get_dispute_pack(p_org_id uuid, p_event_id uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_event     jsonb;
  v_is_test   boolean;
  v_log       jsonb;
  v_log_total bigint;
  v_comp      jsonb;
  v_btc       jsonb;
begin
  if p_org_id is null or p_org_id is distinct from app.org_id_for_event(p_event_id)
     or not app.is_org_member(p_org_id) then
    raise exception 'get_dispute_pack: event % not found', p_event_id;
  end if;

  select to_jsonb(e), e.is_test into v_event, v_is_test
    from public.events e where e.id = p_event_id;
  if v_event is null then
    raise exception 'get_dispute_pack: event % not found', p_event_id;
  end if;

  v_comp := jsonb_build_object(
    'entries', (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at, x.id), '[]'::jsonb)
                  from public.event_entries x where x.event_id = p_event_id),
    'stages', (select coalesce(jsonb_agg(to_jsonb(x) order by x.ordinal, x.id), '[]'::jsonb)
                 from public.ct_stages x where x.event_id = p_event_id),
    'sets', (select coalesce(jsonb_agg(to_jsonb(x) order by s.ordinal, x.position, x.id), '[]'::jsonb)
               from public.ct_sets x join public.ct_stages s on s.id = x.stage_id
              where s.event_id = p_event_id),
    'stage_entries', (select coalesce(jsonb_agg(to_jsonb(x) order by s.ordinal, x.created_at, x.id), '[]'::jsonb)
                        from public.ct_stage_entries x join public.ct_stages s on s.id = x.stage_id
                       where s.event_id = p_event_id),
    'heats', (select coalesce(jsonb_agg(to_jsonb(x) order by s.ordinal, x.heat_number, x.kind, x.id), '[]'::jsonb)
                from public.ct_heats x join public.ct_stages s on s.id = x.stage_id
               where s.event_id = p_event_id),
    'heat_entries', (select coalesce(jsonb_agg(to_jsonb(x) order by s.ordinal, h.heat_number, h.kind, x.station, x.id), '[]'::jsonb)
                       from public.ct_heat_entries x
                       join public.ct_heats h on h.id = x.heat_id
                       join public.ct_stages s on s.id = h.stage_id
                      where s.event_id = p_event_id),
    'results', (select coalesce(jsonb_agg(to_jsonb(r) order by s.ordinal, h.heat_number, h.kind, he.station, st.position, r.id), '[]'::jsonb)
                  from public.ct_results r
                  join public.ct_heat_entries he on he.id = r.heat_entry_id
                  join public.ct_heats h on h.id = he.heat_id
                  join public.ct_stages s on s.id = h.stage_id
                  join public.ct_sets st on st.id = r.set_id
                 where s.event_id = p_event_id)
  );

  v_btc := jsonb_build_object(
    'teams', (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at, x.id), '[]'::jsonb)
                from public.btc_teams x where x.event_id = p_event_id),
    'judges', (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at, x.id), '[]'::jsonb)
                 from public.btc_judges x where x.event_id = p_event_id),
    'matches', (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at, x.id), '[]'::jsonb)
                  from public.btc_matches x where x.event_id = p_event_id),
    'match_judges', (select coalesce(jsonb_agg(to_jsonb(x) order by x.match_id, x.judge_id), '[]'::jsonb)
                       from public.btc_match_judges x join public.btc_matches m on m.id = x.match_id
                      where m.event_id = p_event_id),
    'cup_votes', (select coalesce(jsonb_agg(to_jsonb(x) order by x.match_id, x.cup_number, x.id), '[]'::jsonb)
                    from public.btc_cup_votes x join public.btc_matches m on m.id = x.match_id
                   where m.event_id = p_event_id),
    'match_bonuses', (select coalesce(jsonb_agg(to_jsonb(x) order by x.match_id), '[]'::jsonb)
                        from public.btc_match_bonuses x join public.btc_matches m on m.id = x.match_id
                       where m.event_id = p_event_id),
    'bracket_slots', (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at, x.slot_label, x.id), '[]'::jsonb)
                        from public.btc_bracket_slots x where x.event_id = p_event_id),
    -- Added 2026-12 (pack_version 2): who plays whom and how the cut was settled.
    'round_draws', (select coalesce(jsonb_agg(to_jsonb(x) order by x.prelim_round), '[]'::jsonb)
                      from public.btc_round_draws x where x.event_id = p_event_id),
    'seeding_tiebreaks', (select coalesce(jsonb_agg(to_jsonb(x) order by x.total_points desc, x.tiebreak_rank, x.team_id), '[]'::jsonb)
                            from public.btc_seeding_tiebreaks x where x.event_id = p_event_id),
    -- Added 2026-12 (pack_version 3): the seed order as the database derives it NOW, with who or what decided each
    -- tie (the organiser's record or the committee's time rule) and each team's combined time. The tiebreaks table
    -- above holds only the organiser's records; the time rule is derived, so it is stored nowhere else.
    'seeding_order', (select coalesce(jsonb_agg(to_jsonb(x) order by x.seed, x.team_id), '[]'::jsonb)
                        from public.btc_seeding_order x where x.event_id = p_event_id)
  );

  select count(*) into v_log_total from public.score_change_log l where l.event_id = p_event_id;
  select coalesce(jsonb_agg(to_jsonb(l) order by l.changed_at, l.id), '[]'::jsonb) into v_log
    from (select * from public.score_change_log where event_id = p_event_id
           order by changed_at, id limit 20000) l;

  return jsonb_build_object(
    'pack_version', 3,
    'generated_at', now(),
    'is_test', v_is_test,
    'warning', case when v_is_test then 'TEST DATA — NOT A LIVE EVENT' end,
    'confidentiality',
      'Contains competitors'' names, cafes and bib numbers and every recorded score. Share it only with the people involved in the dispute.',
    'about', jsonb_build_array(
      'Every table below is read in one consistent snapshot at generated_at.',
      'change_log lists every logged change to a score, time, heat or stage state, or placing (Cup Taster), and to a match, cup vote, bonus or bracket slot (BTC), with old and new values, oldest first. It starts on 2026-09-24: an event scored before then has no history.',
      'NOT logged: edits to competitors'' names, cafes or bib numbers, withdrawals, and which judges are assigned to a BTC match. The current values of those are in the tables below.',
      'Any text value in old_value or new_value (for example a time note) is cut to its first 500 characters followed by an ellipsis. The full current text is in the tables below.',
      'Rehearsal (test) events are not logged, but every change to an event''s rehearsal flag is. An event that was rehearsal and later became real has no history from before that change.',
      'If change_log_truncated is true, only the oldest 20,000 log rows are included; change_log_total is the true count.',
      'A stated reason is the organiser''s own text and is not verified. changed_by is a user id; a null changed_by means a change made without a signed-in user (for example directly in the database).',
      'btc.round_draws records how each preliminary round was drawn (mode, seed, whether rematches and same-country pairings were avoided) and by whom. btc.seeding_tiebreaks records the organiser''s tie-break ranking of teams level on points, with the stated reason and who recorded it. Neither is in change_log: a re-record replaces the earlier decision.',
      'btc.seeding_order is the seed order the database derives at generated_at: for each team its points, seed and, where teams were level on points, how the tie was settled (decided_by: time_rule = the committee''s rule, the shortest combined round 1 and round 2 preliminary time, applied by the database; organiser = the organiser''s recorded order, which wins over the rule; empty = not settled) with time_sum_secs (the combined typed time in seconds, empty when it cannot be formed). Once the bracket is generated its first-round slots are authoritative and this live order can differ if a preliminary match was re-confirmed afterwards.',
      'A change is after_confirm = true when it was made after the heat, match or stage was confirmed or completed.'
    ),
    'event', v_event,
    'cup_taster', v_comp,
    'btc', v_btc,
    'change_log', v_log,
    'change_log_total', v_log_total,
    'change_log_truncated', v_log_total > 20000,
    'counts', jsonb_build_object(
      'entries', jsonb_array_length(v_comp -> 'entries'),
      'stages', jsonb_array_length(v_comp -> 'stages'),
      'sets', jsonb_array_length(v_comp -> 'sets'),
      'stage_entries', jsonb_array_length(v_comp -> 'stage_entries'),
      'heats', jsonb_array_length(v_comp -> 'heats'),
      'heat_entries', jsonb_array_length(v_comp -> 'heat_entries'),
      'results', jsonb_array_length(v_comp -> 'results'),
      'btc_teams', jsonb_array_length(v_btc -> 'teams'),
      'btc_judges', jsonb_array_length(v_btc -> 'judges'),
      'btc_matches', jsonb_array_length(v_btc -> 'matches'),
      'btc_match_judges', jsonb_array_length(v_btc -> 'match_judges'),
      'btc_cup_votes', jsonb_array_length(v_btc -> 'cup_votes'),
      'btc_match_bonuses', jsonb_array_length(v_btc -> 'match_bonuses'),
      'btc_bracket_slots', jsonb_array_length(v_btc -> 'bracket_slots'),
      'btc_round_draws', jsonb_array_length(v_btc -> 'round_draws'),
      'btc_seeding_tiebreaks', jsonb_array_length(v_btc -> 'seeding_tiebreaks'),
      'btc_seeding_order', jsonb_array_length(v_btc -> 'seeding_order'),
      'change_log_rows_in_pack', jsonb_array_length(v_log)
    )
  );
end;
$$;
