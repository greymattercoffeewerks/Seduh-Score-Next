-- Server-side plan checks for the Cup Taster report and analytics (keys cup_taster_report, cup_taster_analytics).
-- Both keys stay enforced = false: has_entitlement() is true for everyone, so nobody loses access when this ships.
-- When the owner switches a key on, the check below starts to refuse an organisation without the plan.
-- Two narrow doors; the table policies are unchanged (scoring screens still read the same tables).

-- Report: one call before the report/CSV/print screen loads. Same refusal shape as the registration page gate.
create function public.cup_taster_require_report(p_event_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  p_org_id uuid := app.org_id_for_event_internal(p_event_id);
begin
  -- One refusal for "no such event" and "not your organisation's event".
  if p_org_id is null or not app.is_org_member(p_org_id) then
    raise exception 'cup_taster_require_report: event not found' using errcode = '42501';
  end if;
  if not app.has_entitlement(p_org_id, 'cup_taster_report', p_event_id) then
    raise exception 'entitlement_required'
      using errcode = '42501', hint = 'entitlement_required', detail = 'cup_taster_report';
  end if;
end;
$$;

-- Analytics: the rows per-set difficulty and the cupper grid are computed from (normal heats only, as before).
create function public.cup_taster_analytics_rows(p_stage_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_event  uuid;
  p_org_id uuid;
begin
  select s.event_id into v_event from public.ct_stages s where s.id = p_stage_id;
  p_org_id := app.org_id_for_event_internal(v_event);
  if p_org_id is null or not app.is_org_member(p_org_id) then
    raise exception 'cup_taster_analytics_rows: stage not found' using errcode = '42501';
  end if;
  if not app.has_entitlement(p_org_id, 'cup_taster_analytics', v_event) then
    raise exception 'entitlement_required'
      using errcode = '42501', hint = 'entitlement_required', detail = 'cup_taster_analytics';
  end if;
  return jsonb_build_object(
    'heat_entries', coalesce((
      select jsonb_agg(jsonb_build_object('id', he.id, 'entry_id', he.entry_id))
        from public.ct_heats h join public.ct_heat_entries he on he.heat_id = h.id
       where h.stage_id = p_stage_id and h.kind = 'normal'), '[]'::jsonb),
    'results', coalesce((
      select jsonb_agg(jsonb_build_object('heat_entry_id', r.heat_entry_id, 'set_id', r.set_id, 'correct', r.correct))
        from public.ct_heats h
        join public.ct_heat_entries he on he.heat_id = h.id
        join public.ct_results r on r.heat_entry_id = he.id
       where h.stage_id = p_stage_id and h.kind = 'normal'), '[]'::jsonb));
end;
$$;

revoke all on function public.cup_taster_require_report(uuid) from public, anon;
revoke all on function public.cup_taster_analytics_rows(uuid) from public, anon;
grant execute on function public.cup_taster_require_report(uuid) to authenticated;
grant execute on function public.cup_taster_analytics_rows(uuid) to authenticated;

-- rollback:
-- drop function public.cup_taster_analytics_rows(uuid);
-- drop function public.cup_taster_require_report(uuid);
