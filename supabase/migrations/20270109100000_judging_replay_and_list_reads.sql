-- Seduh Score Next · multi-device judging, replay safety and two organiser reads (owner/coordinator, 22 Dec 2026)
--
-- Found reviewing PR 750 (the judge screens):
--   1. judge_door_submit answered a REPEATED operation id with "submitted" even after the head judge had reopened that sheet. A
--      judge whose first reply was lost, then retried after the reopen, was told "Submitted" for a sheet that stands superseded,
--      and never resubmitted. A replay is now the first answer only while the sheet it created is still `submitted`; otherwise it
--      is refused with `unit_not_open` (409), and the phone refreshes and sees the seeded draft.
--   2. judge_list_passes showed only the approved phone of a pass, so a judge's REPLACEMENT phone (pending) was invisible and
--      the organiser could not approve it (the only way out was revoking the pass, which supersedes the judge's submitted
--      sheets). It now also returns `pending_device_id` / `pending_device_label` (the newest pending phone that is not the one
--      already listed; null when none).
--   3. judge_list_passes now returns `reopen_grant_id` (the live early-access grant of a pass, null when none), so any browser
--      can revoke it, not only the one that granted it.
-- Only these two functions change (create or replace, same signatures and grants). No table, policy or grant changes. A token,
-- device secret or answer is never in the list: device ids and labels are what the organiser already saw.
--
-- rollback: re-create both functions as they were in 20261228105000_multi_device_judging.sql (the bodies are repeated below):
--   create or replace function public.judge_door_submit(
--     p_token_hash bytea, p_device_hash bytea, p_operation_id uuid, p_unit_id uuid, p_subject_key text, p_answers jsonb
--   )
--   returns jsonb
--   language plpgsql
--   volatile
--   security definer
--   set search_path = ''
--   as $$
--   declare
--     p app.judge_passes;
--     u app.judge_units;
--     c app.judge_event_config;
--     v_def jsonb;
--     v_probs jsonb;
--     v_prev app.judge_submissions;
--     v_version integer;
--     v_dev uuid;
--   begin
--     p := app.judge_door_pass(p_token_hash, p_device_hash, true);
--     perform pg_advisory_xact_lock(hashtext('judge:' || p.event_id::text));
--     -- a repeat of the same operation is the first answer
--     select * into v_prev from app.judge_submissions s where s.operation_id = p_operation_id;
--     if found then
--       if v_prev.pass_id <> p.id then
--         raise exception 'pass_unavailable' using errcode = '28000', hint = 'pass_unavailable';
--       end if;
--       return jsonb_build_object('submitted', true, 'version', v_prev.version);
--     end if;
--     select * into u from app.judge_units where id = p_unit_id and event_id = p.event_id;
--     if not found or u.state <> 'open' then
--       raise exception 'judge_door_submit: unit not open' using errcode = 'P0001', hint = 'unit_not_open';
--     end if;
--     if not exists (select 1 from jsonb_array_elements(u.subjects) s where s ->> 'key' = p_subject_key) then
--       raise exception 'judge_door_submit: the sheet is not valid' using errcode = '22023', hint = 'sheet_invalid';
--     end if;
--     if octet_length(coalesce(p_answers::text, '')) > 8192 then
--       raise exception 'judge_door_submit: the sheet is not valid' using errcode = '22023', hint = 'sheet_invalid';
--     end if;
--     if exists (select 1 from app.judge_submissions s where s.unit_id = u.id and s.pass_id = p.id and s.subject_key = p_subject_key and s.state = 'submitted') then
--       raise exception 'judge_door_submit: already submitted' using errcode = 'P0001', hint = 'already_submitted';
--     end if;
--     select * into c from app.judge_event_config where event_id = p.event_id;
--     select x into v_def from jsonb_array_elements(c.definitions) x where x ->> 'key' = c.role_map ->> p.role limit 1;
--     v_probs := app.judge_answer_problems(v_def, p_answers);
--     if jsonb_array_length(v_probs) > 0 then
--       raise exception 'judge_door_submit: the sheet is not valid' using errcode = '22023', hint = 'sheet_invalid', detail = v_probs::text;
--     end if;
--     select coalesce(max(s.version), 0) + 1 into v_version
--       from app.judge_submissions s where s.unit_id = u.id and s.pass_id = p.id and s.subject_key = p_subject_key;
--     select d.id into v_dev from app.judge_devices d where d.pass_id = p.id and d.device_hash = p_device_hash;
--     insert into app.judge_submissions (org_id, event_id, unit_id, pass_id, seat, role, subject_key, version, answers,
--                                        definition_key, definition_version, device_id, operation_id)
--     values (p.org_id, p.event_id, u.id, p.id, p.seat, p.role, p_subject_key, v_version, p_answers,
--             v_def ->> 'key', (v_def ->> 'version')::numeric::int, v_dev, p_operation_id);
--     delete from app.judge_drafts where pass_id = p.id and unit_id = u.id and subject_key = p_subject_key;
--     perform app.judge_audit_add(p.org_id, p.event_id, p.id, u.id, 'sheet.submit', jsonb_build_object('subject', p_subject_key, 'version', v_version));
--     return jsonb_build_object('submitted', true, 'version', v_version);
--   end;
--   $$;
--
--   create or replace function public.judge_list_passes(p_org_id uuid, p_event_id uuid)
--   returns jsonb
--   language plpgsql
--   stable
--   security definer
--   set search_path = ''
--   as $$
--   begin
--     perform app.judge_guard('judge_list_passes', p_org_id, p_event_id);
--     return jsonb_build_object('rows', coalesce((
--       select jsonb_agg(jsonb_build_object(
--         'pass_id', p.id, 'seat', p.seat, 'judge_name', p.judge_name, 'role_key', p.role, 'status', p.status,
--         'last_seen_at', p.last_seen_at,
--         'device_id', d.id, 'device_state', coalesce(d.state, 'none'), 'device_label', d.label,
--         'submitted_units', (select count(distinct s.unit_id) from app.judge_submissions s where s.pass_id = p.id and s.state = 'submitted')
--       ) order by p.seat)
--       from app.judge_passes p
--       left join lateral (select x.id, x.state, x.label from app.judge_devices x
--                           where x.pass_id = p.id and x.state in ('approved', 'pending')
--                           order by (x.state = 'approved') desc, x.first_seen_at desc limit 1) d on true
--      where p.event_id = p_event_id and p.status <> 'revoked'), '[]'::jsonb));
--   end;
--   $$;

create or replace function public.judge_door_submit(
  p_token_hash bytea, p_device_hash bytea, p_operation_id uuid, p_unit_id uuid, p_subject_key text, p_answers jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  p app.judge_passes;
  u app.judge_units;
  c app.judge_event_config;
  v_def jsonb;
  v_probs jsonb;
  v_prev app.judge_submissions;
  v_version integer;
  v_dev uuid;
begin
  p := app.judge_door_pass(p_token_hash, p_device_hash, true);
  perform pg_advisory_xact_lock(hashtext('judge:' || p.event_id::text));
  -- a repeat of the same operation is the first answer
  select * into v_prev from app.judge_submissions s where s.operation_id = p_operation_id;
  if found then
    if v_prev.pass_id <> p.id then
      raise exception 'pass_unavailable' using errcode = '28000', hint = 'pass_unavailable';
    end if;
    -- a replay is the first answer only while that sheet still stands: if the head judge reopened it since, the reply that
    -- never arrived must not tell the phone "submitted" (the judge would never resubmit). The phone refreshes and sees the draft.
    if v_prev.state <> 'submitted' then
      raise exception 'judge_door_submit: the sheet was reopened' using errcode = 'P0001', hint = 'unit_not_open';
    end if;
    return jsonb_build_object('submitted', true, 'version', v_prev.version);
  end if;
  select * into u from app.judge_units where id = p_unit_id and event_id = p.event_id;
  if not found or u.state <> 'open' then
    raise exception 'judge_door_submit: unit not open' using errcode = 'P0001', hint = 'unit_not_open';
  end if;
  if not exists (select 1 from jsonb_array_elements(u.subjects) s where s ->> 'key' = p_subject_key) then
    raise exception 'judge_door_submit: the sheet is not valid' using errcode = '22023', hint = 'sheet_invalid';
  end if;
  if octet_length(coalesce(p_answers::text, '')) > 8192 then
    raise exception 'judge_door_submit: the sheet is not valid' using errcode = '22023', hint = 'sheet_invalid';
  end if;
  if exists (select 1 from app.judge_submissions s where s.unit_id = u.id and s.pass_id = p.id and s.subject_key = p_subject_key and s.state = 'submitted') then
    raise exception 'judge_door_submit: already submitted' using errcode = 'P0001', hint = 'already_submitted';
  end if;
  select * into c from app.judge_event_config where event_id = p.event_id;
  select x into v_def from jsonb_array_elements(c.definitions) x where x ->> 'key' = c.role_map ->> p.role limit 1;
  v_probs := app.judge_answer_problems(v_def, p_answers);
  if jsonb_array_length(v_probs) > 0 then
    raise exception 'judge_door_submit: the sheet is not valid' using errcode = '22023', hint = 'sheet_invalid', detail = v_probs::text;
  end if;
  select coalesce(max(s.version), 0) + 1 into v_version
    from app.judge_submissions s where s.unit_id = u.id and s.pass_id = p.id and s.subject_key = p_subject_key;
  select d.id into v_dev from app.judge_devices d where d.pass_id = p.id and d.device_hash = p_device_hash;
  insert into app.judge_submissions (org_id, event_id, unit_id, pass_id, seat, role, subject_key, version, answers,
                                     definition_key, definition_version, device_id, operation_id)
  values (p.org_id, p.event_id, u.id, p.id, p.seat, p.role, p_subject_key, v_version, p_answers,
          v_def ->> 'key', (v_def ->> 'version')::numeric::int, v_dev, p_operation_id);
  delete from app.judge_drafts where pass_id = p.id and unit_id = u.id and subject_key = p_subject_key;
  perform app.judge_audit_add(p.org_id, p.event_id, p.id, u.id, 'sheet.submit', jsonb_build_object('subject', p_subject_key, 'version', v_version));
  return jsonb_build_object('submitted', true, 'version', v_version);
end;
$$;

create or replace function public.judge_list_passes(p_org_id uuid, p_event_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.judge_guard('judge_list_passes', p_org_id, p_event_id);
  return jsonb_build_object('rows', coalesce((
    select jsonb_agg(jsonb_build_object(
      'pass_id', p.id, 'seat', p.seat, 'judge_name', p.judge_name, 'role_key', p.role, 'status', p.status,
      'last_seen_at', p.last_seen_at,
      'device_id', d.id, 'device_state', coalesce(d.state, 'none'), 'device_label', d.label,
      'pending_device_id', n.id, 'pending_device_label', n.label,
      'reopen_grant_id', (select g.id from app.judge_reopen_grants g where g.pass_id = p.id and g.revoked_at is null limit 1),
      'submitted_units', (select count(distinct s.unit_id) from app.judge_submissions s where s.pass_id = p.id and s.state = 'submitted')
    ) order by p.seat)
    from app.judge_passes p
    left join lateral (select x.id, x.state, x.label from app.judge_devices x
                        where x.pass_id = p.id and x.state in ('approved', 'pending')
                        order by (x.state = 'approved') desc, x.first_seen_at desc limit 1) d on true
    left join lateral (select x.id, x.label from app.judge_devices x
                        where x.pass_id = p.id and x.state = 'pending' and x.id is distinct from d.id
                        order by x.first_seen_at desc limit 1) n on true
   where p.event_id = p_event_id and p.status <> 'revoked'), '[]'::jsonb));
end;
$$;
