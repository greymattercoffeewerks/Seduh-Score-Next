-- Seduh Score Next · multi-device judging, head-judge reopen
--
-- Spec: docs/specs/MULTI-DEVICE-JUDGING-DOOR-CONTRACT.md, section 11.2 (owner decision, 19 Dec 2026): the head judge may reopen a
-- sheet once EVERY seat has submitted EVERY subject of EVERY unit of the event (the recalibration conference with the other
-- judges). Before that, an organiser unlocks it for the head judge with a logged, revocable grant, like the head view grant.
--
-- Shape, on purpose:
--   * app.judge_reopen_grants mirrors app.judge_view_grants: RLS on, no policy, no API privilege, frozen parents.
--   * app.judge_event_scored(event) is the finish line. It is STABLE under a reopen on purpose: a seat counts as "in" when it has
--     submitted each subject AT LEAST ONCE (a superseded version counts), so reopening one sheet does not take the head judge's
--     own finish line away while the conference is still going. A seat with a new (replacement) pass has submitted nothing, so the
--     event is not scored again until that judge has scored: an organiser grant covers that case.
--   * public.judge_door_reopen_seat is a phone door (service role only, like the other judge_door_* functions). It proves the pass
--     and the approved device first (one pass_unavailable / device_not_approved), then answers `grant_required` for a pass that is
--     not the head's AND for a head before the finish line without a grant, so a non-head cannot tell the two apart.
--   * It supersedes ONE current sheet (the old version stays on record), puts a locked unit back to open, seeds the judge's own
--     previous answers into their draft so they edit instead of retyping, and writes one audit row `seat.reopen` naming the head
--     judge's pass. It never touches a confirmed unit.
--   * The organiser doors (grant, revoke) go through app.judge_guard like every organiser function (member of the organisation,
--     event of that organisation, Per-event window not closed).
--
-- rollback:
--   drop function if exists public.judge_door_reopen_seat(bytea, bytea, uuid, uuid, text, integer, text);
--   drop function if exists public.judge_revoke_head_reopen(uuid, uuid, uuid);
--   drop function if exists public.judge_grant_head_reopen(uuid, uuid, uuid, text);
--   drop function if exists app.judge_event_scored(uuid);
--   drop table if exists app.judge_reopen_grants;

create table app.judge_reopen_grants (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.orgs(id) on delete cascade,
  event_id    uuid not null references public.events(id) on delete cascade,
  pass_id     uuid not null references app.judge_passes(id) on delete cascade,
  reason      text check (reason is null or char_length(reason) <= 200),
  granted_by  uuid,
  granted_at  timestamptz not null default now(),
  revoked_by  uuid,
  revoked_at  timestamptz
);
create index judge_reopen_grants_pass_idx on app.judge_reopen_grants (pass_id) where revoked_at is null;

alter table app.judge_reopen_grants enable row level security;
revoke all on table app.judge_reopen_grants from public, anon, authenticated, service_role;

create trigger trg_judge_reopen_grants_parent_immutable before update on app.judge_reopen_grants
  for each row execute function app.forbid_parent_change('id', 'event_id', 'org_id', 'pass_id');

-- the finish line: the event has at least one unit and one live seat, and every live seat has submitted every subject of every
-- unit at least once (a superseded version counts, so a reopen does not move the line)
create or replace function app.judge_event_scored(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from app.judge_units u where u.event_id = p_event_id)
     and exists (select 1 from app.judge_passes p where p.event_id = p_event_id and p.status <> 'revoked')
     and not exists (
       select 1
         from app.judge_units u
         join app.judge_passes p on p.event_id = u.event_id and p.status <> 'revoked'
         cross join lateral jsonb_array_elements(u.subjects) sub
        where u.event_id = p_event_id
          and not exists (select 1 from app.judge_submissions s
                           where s.unit_id = u.id and s.pass_id = p.id and s.subject_key = sub ->> 'key')
     );
$$;
revoke all on function app.judge_event_scored(uuid) from public, anon, authenticated, service_role;

create or replace function public.judge_grant_head_reopen(p_org_id uuid, p_operation_id uuid, p_pass_id uuid, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_event uuid;
  v_id uuid;
begin
  v_event := app.judge_guard_pass('judge_grant_head_reopen', p_org_id, p_pass_id);
  perform pg_advisory_xact_lock(hashtext('judge:' || v_event::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return jsonb_build_object('replayed', true);
  end if;
  if p_reason is not null and char_length(p_reason) > 200 then
    raise exception 'judge_grant_head_reopen: the reason is too long' using errcode = '22023', hint = 'grant_invalid';
  end if;
  if not exists (select 1 from app.judge_passes p where p.id = p_pass_id and p.role = 'head' and p.status <> 'revoked') then
    raise exception 'judge_grant_head_reopen: only a head judge can be given this' using errcode = 'P0001', hint = 'not_head';
  end if;
  if exists (select 1 from app.judge_reopen_grants g where g.pass_id = p_pass_id and g.revoked_at is null) then
    raise exception 'judge_grant_head_reopen: this head judge already has the grant' using errcode = 'P0001', hint = 'grant_exists';
  end if;
  insert into app.judge_reopen_grants (org_id, event_id, pass_id, reason, granted_by)
  values (p_org_id, v_event, p_pass_id, p_reason, auth.uid()) returning id into v_id;
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'judge_grant_head_reopen');
  perform app.judge_audit_add(p_org_id, v_event, p_pass_id, null, 'reopen_grant.add', jsonb_build_object('grant', v_id));
  return jsonb_build_object('grant_id', v_id);
end;
$$;

create or replace function public.judge_revoke_head_reopen(p_org_id uuid, p_operation_id uuid, p_grant_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_event uuid;
  v_pass uuid;
begin
  select g.event_id, g.pass_id into v_event, v_pass from app.judge_reopen_grants g where g.id = p_grant_id;
  perform app.judge_guard('judge_revoke_head_reopen', p_org_id, v_event);
  perform pg_advisory_xact_lock(hashtext('judge:' || v_event::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return jsonb_build_object('ok', true);
  end if;
  update app.judge_reopen_grants set revoked_at = now(), revoked_by = auth.uid() where id = p_grant_id and revoked_at is null;
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'judge_revoke_head_reopen');
  perform app.judge_audit_add(p_org_id, v_event, v_pass, null, 'reopen_grant.revoke', jsonb_build_object('grant', p_grant_id));
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.judge_door_reopen_seat(
  p_token_hash bytea, p_device_hash bytea, p_operation_id uuid, p_unit_id uuid, p_subject_key text, p_target_seat integer, p_reason text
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
  v_target uuid;
  v_sub app.judge_submissions;
  v_finished boolean;
  v_granted boolean;
begin
  p := app.judge_door_pass(p_token_hash, p_device_hash, true);
  perform pg_advisory_xact_lock(hashtext('judge:' || p.event_id::text));
  -- a repeat of the same operation by the same pass is the first answer; another pass learns nothing from the id
  if exists (select 1 from app.judge_audit a
              where a.action = 'seat.reopen' and a.pass_id = p.id and a.detail ->> 'operation' = p_operation_id::text) then
    return jsonb_build_object('ok', true);
  end if;
  v_finished := app.judge_event_scored(p.event_id);
  v_granted := exists (select 1 from app.judge_reopen_grants g where g.pass_id = p.id and g.revoked_at is null);
  if p.role <> 'head' or not (v_finished or v_granted) then
    raise exception 'judge_door_reopen_seat: not allowed' using errcode = '42501', hint = 'grant_required';
  end if;
  if p_reason is null or char_length(btrim(p_reason)) not between 1 and 200 then
    raise exception 'judge_door_reopen_seat: a reason is required' using errcode = '22023', hint = 'reason_required';
  end if;
  select * into u from app.judge_units where id = p_unit_id and event_id = p.event_id;
  if not found then
    raise exception 'judge_door_reopen_seat: unit not found' using errcode = 'P0001', hint = 'unit_not_found';
  end if;
  if u.state = 'confirmed' then
    raise exception 'judge_door_reopen_seat: the unit is confirmed' using errcode = 'P0001', hint = 'unit_confirmed';
  end if;
  if not exists (select 1 from jsonb_array_elements(u.subjects) s where s ->> 'key' = p_subject_key) then
    raise exception 'judge_door_reopen_seat: subject not found' using errcode = 'P0001', hint = 'subject_not_found';
  end if;
  select pp.id into v_target from app.judge_passes pp
   where pp.event_id = p.event_id and pp.seat = p_target_seat and pp.status <> 'revoked';
  if v_target is null then
    raise exception 'judge_door_reopen_seat: seat not found' using errcode = 'P0001', hint = 'seat_not_found';
  end if;
  select * into v_sub from app.judge_submissions s
   where s.unit_id = u.id and s.pass_id = v_target and s.subject_key = p_subject_key and s.state = 'submitted';
  if not found then
    raise exception 'judge_door_reopen_seat: that seat has no submitted sheet for this subject' using errcode = 'P0001', hint = 'sheet_not_found';
  end if;
  update app.judge_submissions set state = 'superseded', superseded_at = now(), superseded_reason = 'head: ' || btrim(p_reason)
   where id = v_sub.id;
  -- the judge edits their previous answers instead of starting from a blank sheet (-1 loses to any phone sequence number)
  insert into app.judge_drafts (pass_id, unit_id, subject_key, client_seq, answers)
  values (v_target, u.id, p_subject_key, -1, v_sub.answers)
  on conflict (pass_id, unit_id, subject_key) do nothing;
  update app.judge_units set state = 'open' where id = u.id and state = 'locked';
  perform app.judge_audit_add(p.org_id, p.event_id, p.id, u.id, 'seat.reopen',
    jsonb_build_object('operation', p_operation_id, 'by_head', true, 'head_seat', p.seat, 'seat', p_target_seat,
                       'target_pass', v_target, 'subject', p_subject_key, 'version', v_sub.version,
                       'via', case when v_finished then 'finish_line' else 'grant' end, 'reason', btrim(p_reason)));
  return jsonb_build_object('ok', true);
end;
$$;

-- ============ privileges ============

revoke all on function
  public.judge_grant_head_reopen(uuid, uuid, uuid, text),
  public.judge_revoke_head_reopen(uuid, uuid, uuid)
  from public, anon, service_role;
grant execute on function
  public.judge_grant_head_reopen(uuid, uuid, uuid, text),
  public.judge_revoke_head_reopen(uuid, uuid, uuid)
  to authenticated;

revoke all on function public.judge_door_reopen_seat(bytea, bytea, uuid, uuid, text, integer, text) from public, anon, authenticated;
grant execute on function public.judge_door_reopen_seat(bytea, bytea, uuid, uuid, text, integer, text) to service_role;
