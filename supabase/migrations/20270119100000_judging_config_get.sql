-- Seduh Score Next · multi-device judging, read the saved setup and a unit's state back (23 Dec 2026)
--
-- judge_config_save writes an event's sheets and role map, and nothing could read them back. The organiser review screen
-- needs the sheet of each seat's role to work out totals, and the setup screen needs to say "already set up" after a
-- reload. public.judge_config_get is that read: one organiser function, members of the event's own organisation only
-- (same guard as every other organiser judging function), no table or grant change.
--
-- It returns `{ "config": null }` before the setup is saved, else
-- `{ "config": { definitions, role_map, pin_required, pass_hours_after_end, max_judges } }`. It holds sheet definitions only:
-- no pass, token, judge name or answer.
--
-- public.judge_unit_find does the same for one unit: after a reload the unit screen must know whether the match was opened for
-- judging, and whether it is open, locked or confirmed. It names the unit by the format's own key (kind + id), as judge_unit_open
-- does, and returns `{ "unit": null }` when it was never opened, else `{ unit: { id, state, title, subjects, confirmed_at } }`.
-- Same guard, same organisation-members-only rule; no answer, judge name or pass.
--
-- rollback:
--   drop function if exists public.judge_unit_find(uuid, uuid, text, uuid);
--   drop function if exists public.judge_config_get(uuid, uuid);

create or replace function public.judge_config_get(p_org_id uuid, p_event_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.judge_guard('judge_config_get', p_org_id, p_event_id);
  return jsonb_build_object('config', (
    select jsonb_build_object('definitions', c.definitions, 'role_map', c.role_map, 'pin_required', c.pin_required,
                              'pass_hours_after_end', c.pass_hours_after_end, 'max_judges', c.max_judges)
      from app.judge_event_config c where c.event_id = p_event_id));
end;
$$;
revoke all on function public.judge_config_get(uuid, uuid) from public, anon, service_role;
grant execute on function public.judge_config_get(uuid, uuid) to authenticated;

create or replace function public.judge_unit_find(p_org_id uuid, p_event_id uuid, p_unit_kind text, p_unit_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.judge_guard('judge_unit_find', p_org_id, p_event_id);
  return jsonb_build_object('unit', (
    select jsonb_build_object('id', u.id, 'state', u.state, 'title', u.title, 'subjects', u.subjects, 'confirmed_at', u.confirmed_at)
      from app.judge_units u where u.event_id = p_event_id and u.unit_kind = p_unit_kind and u.unit_id = p_unit_id));
end;
$$;
revoke all on function public.judge_unit_find(uuid, uuid, text, uuid) from public, anon, service_role;
grant execute on function public.judge_unit_find(uuid, uuid, text, uuid) to authenticated;
