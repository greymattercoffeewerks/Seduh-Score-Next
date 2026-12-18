-- Seduh Score Next · multi-device judging, phase J1 (database)
--
-- Spec: docs/specs/MULTI-DEVICE-JUDGING-BRIEF.md and MULTI-DEVICE-JUDGING-DOOR-CONTRACT.md. A shared framework: each named
-- judge scores on their own phone through a personal pass; an organiser confirms once every seat is in; a FORMAT (Throwdown
-- first) adopts the submitted sheets at confirm. Nothing here knows a format or a competition's rules.
--
-- Shape, on purpose:
--   * Every table lives in the `app` schema: row-level security on, NO policy, NO privilege for any API role (the platform-table
--     contract, pgTAP 050). Nobody reads or writes them directly. An organiser reads only through the functions below, which is
--     how "status only, never the points, until every seat is in" is kept. Rows still carry org_id/event_id with frozen parents.
--   * A judge's phone has no database access at all. The `judge-door` Edge Function (next phase) calls the `judge_door_*`
--     functions with the service role; they look a pass up by the SHA-256 of its token and give ONE refusal (`pass_unavailable`)
--     for every identity problem.
--   * The token is shown once by judge_issue_pass and never stored; only its hash is (app.judge_pass_secrets).
--   * Submissions are append-only (a seat's sheet is superseded by a reopen, never edited). Drafts are a separate mutable table.
--   * Weights are RESERVED: a definition may carry `weight` only as 1 (weight_unsupported otherwise) until the owner supplies the rules.
--   * The PIN option (brief section 3) is stored as a flag only; verifying a PIN arrives with the Edge Function (J3a).
--
-- Honest limits: the table owner (postgres) can still edit or delete rows, as for every audit table here; the append-only triggers
-- stop every API role and the service role's functions, not the owner. Deleting an event deletes its judging rows (cascade);
-- judge_audit has no foreign key, so it survives. Judge answers are participant data: they are never in a public door or live payload.
--
-- rollback:
--   drop function if exists public.judge_door_head_view(bytea, bytea, uuid);
--   drop function if exists public.judge_door_submit(bytea, bytea, uuid, uuid, text, jsonb);
--   drop function if exists public.judge_door_save_draft(bytea, bytea, uuid, uuid, text, integer, jsonb);
--   drop function if exists public.judge_door_me(bytea, bytea);
--   drop function if exists public.judge_door_claim(bytea, bytea, text);
--   drop function if exists public.judge_unit_mark_confirmed(uuid, uuid, uuid);
--   drop function if exists public.judge_unit_adopt(uuid, uuid);
--   drop function if exists public.judge_unit_lock(uuid, uuid, uuid);
--   drop function if exists public.judge_unit_open(uuid, uuid, uuid, text, uuid, text, jsonb);
--   drop function if exists public.judge_revoke_head_view(uuid, uuid, uuid);
--   drop function if exists public.judge_grant_head_view(uuid, uuid, uuid, text, uuid, text);
--   drop function if exists public.judge_reopen_seat(uuid, uuid, uuid, integer, text);
--   drop function if exists public.judge_review_sheets(uuid, uuid);
--   drop function if exists public.judge_progress(uuid, uuid);
--   drop function if exists public.judge_approve_device(uuid, uuid, uuid, uuid, boolean);
--   drop function if exists public.judge_list_passes(uuid, uuid);
--   drop function if exists public.judge_revoke_pass(uuid, uuid, uuid);
--   drop function if exists public.judge_issue_pass(uuid, uuid, uuid, integer, text, text, text);
--   drop function if exists public.judge_config_save(uuid, uuid, uuid, jsonb, jsonb, boolean, integer);
--   drop function if exists app.judge_door_view(app.judge_passes, bytea);
--   drop function if exists app.judge_door_pass(bytea, bytea, boolean);
--   drop table if exists app.judge_audit, app.judge_view_grants, app.judge_submissions, app.judge_drafts, app.judge_units,
--     app.judge_devices, app.judge_pass_secrets, app.judge_passes, app.judge_event_config;
--   drop function if exists app.judge_unit_progress(uuid);
--   drop function if exists app.judge_is_whole(jsonb);
--   drop function if exists app.judge_answer_problems(jsonb, jsonb);
--   drop function if exists app.judge_definition_problems(jsonb);
--   drop function if exists app.judge_pass_live(uuid);
--   drop function if exists app.judge_audit_add(uuid, uuid, uuid, uuid, text, jsonb);
--   drop function if exists app.judge_guard_unit(text, uuid, uuid);
--   drop function if exists app.judge_guard_pass(text, uuid, uuid);
--   drop function if exists app.judge_guard(text, uuid, uuid);
--   drop function if exists app.judge_submissions_guard();
--   drop function if exists app.judge_audit_append_only();

-- ============ tables ============

create table app.judge_event_config (
  event_id     uuid primary key references public.events(id) on delete cascade,
  org_id       uuid not null references public.orgs(id) on delete cascade,
  definitions  jsonb not null,
  role_map     jsonb not null,
  max_judges   smallint not null default 9 check (max_judges between 1 and 9),
  pass_hours_after_end integer not null default 12 check (pass_hours_after_end between 1 and 168),
  pin_required boolean not null default false,
  head_view_after_finish boolean not null default true,
  updated_at   timestamptz not null default now()
);

create table app.judge_passes (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.orgs(id) on delete cascade,
  event_id    uuid not null references public.events(id) on delete cascade,
  seat        smallint not null check (seat between 1 and 9),
  role        text not null check (char_length(role) between 1 and 40),
  judge_name  text not null check (char_length(judge_name) between 1 and 80),
  judge_ref   text check (judge_ref is null or char_length(judge_ref) <= 80),
  status      text not null default 'issued' check (status in ('issued', 'claimed', 'revoked')),
  claimed_at  timestamptz,
  last_seen_at timestamptz,
  expires_at  timestamptz not null,
  created_by  uuid,
  created_at  timestamptz not null default now()
);
-- one live pass per seat
create unique index judge_passes_one_live_per_seat on app.judge_passes (event_id, seat) where status <> 'revoked';
create index judge_passes_event_idx on app.judge_passes (event_id);

create table app.judge_pass_secrets (
  pass_id    uuid primary key references app.judge_passes(id) on delete cascade,
  token_hash bytea not null unique check (octet_length(token_hash) = 32)
);

create table app.judge_devices (
  id          uuid primary key default gen_random_uuid(),
  pass_id     uuid not null references app.judge_passes(id) on delete cascade,
  device_hash bytea not null check (octet_length(device_hash) = 32),
  label       text check (label is null or char_length(label) <= 40),
  state       text not null default 'pending' check (state in ('pending', 'approved', 'dropped')),
  first_seen_at timestamptz not null default now(),
  approved_at timestamptz,
  approved_by uuid,
  unique (pass_id, device_hash)
);
create unique index judge_devices_one_approved on app.judge_devices (pass_id) where state = 'approved';

create table app.judge_units (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.orgs(id) on delete cascade,
  event_id    uuid not null references public.events(id) on delete cascade,
  unit_kind   text not null check (char_length(unit_kind) between 1 and 40),
  unit_id     uuid not null,
  title       text not null check (char_length(title) between 1 and 120),
  subjects    jsonb not null,
  state       text not null default 'open' check (state in ('open', 'locked', 'confirmed')),
  opened_at   timestamptz not null default now(),
  confirmed_at timestamptz,
  used_submission_ids uuid[],
  unique (event_id, unit_kind, unit_id)
);
create index judge_units_event_idx on app.judge_units (event_id);

create table app.judge_drafts (
  pass_id     uuid not null references app.judge_passes(id) on delete cascade,
  unit_id     uuid not null references app.judge_units(id) on delete cascade,
  subject_key text not null,
  client_seq  integer not null,
  answers     jsonb not null,
  updated_at  timestamptz not null default now(),
  primary key (pass_id, unit_id, subject_key)
);

create table app.judge_submissions (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.orgs(id) on delete cascade,
  event_id    uuid not null references public.events(id) on delete cascade,
  unit_id     uuid not null references app.judge_units(id) on delete cascade,
  pass_id     uuid not null references app.judge_passes(id) on delete cascade,
  seat        smallint not null,
  role        text not null,
  subject_key text not null,
  version     integer not null check (version >= 1),
  state       text not null default 'submitted' check (state in ('submitted', 'superseded')),
  answers     jsonb not null,
  definition_key text not null,
  definition_version integer not null,
  device_id   uuid,
  operation_id uuid not null,
  created_at  timestamptz not null default now(),
  superseded_at timestamptz,
  superseded_reason text,
  unique (unit_id, pass_id, subject_key, version),
  unique (operation_id)
);
create unique index judge_submissions_one_current on app.judge_submissions (unit_id, pass_id, subject_key) where state = 'submitted';
create index judge_submissions_unit_idx on app.judge_submissions (unit_id);

create table app.judge_view_grants (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.orgs(id) on delete cascade,
  event_id    uuid not null references public.events(id) on delete cascade,
  pass_id     uuid not null references app.judge_passes(id) on delete cascade,
  scope       text not null check (scope in ('event', 'unit')),
  unit_id     uuid references app.judge_units(id) on delete cascade,
  reason      text check (reason is null or char_length(reason) <= 200),
  granted_by  uuid,
  granted_at  timestamptz not null default now(),
  revoked_by  uuid,
  revoked_at  timestamptz,
  check ((scope = 'unit') = (unit_id is not null))
);

-- no foreign keys: the log outlives an event
create table app.judge_audit (
  id          bigint generated always as identity primary key,
  org_id      uuid,
  event_id    uuid,
  pass_id     uuid,
  unit_id     uuid,
  action      text not null,
  actor       uuid,
  detail      jsonb not null default '{}'::jsonb,
  at          timestamptz not null default now()
);

alter table app.judge_event_config enable row level security;
alter table app.judge_passes enable row level security;
alter table app.judge_pass_secrets enable row level security;
alter table app.judge_devices enable row level security;
alter table app.judge_units enable row level security;
alter table app.judge_drafts enable row level security;
alter table app.judge_submissions enable row level security;
alter table app.judge_view_grants enable row level security;
alter table app.judge_audit enable row level security;

revoke all on table app.judge_event_config, app.judge_passes, app.judge_pass_secrets, app.judge_devices, app.judge_units,
  app.judge_drafts, app.judge_submissions, app.judge_view_grants, app.judge_audit from public, anon, authenticated, service_role;
revoke all on sequence app.judge_audit_id_seq from public, anon, authenticated, service_role;

-- every tenant parent is frozen (a person in two organisations cannot move a row between them)
create trigger trg_judge_event_config_parent_immutable before update on app.judge_event_config
  for each row execute function app.forbid_parent_change('event_id', 'org_id');
create trigger trg_judge_passes_parent_immutable before update on app.judge_passes
  for each row execute function app.forbid_parent_change('id', 'event_id', 'org_id');
create trigger trg_judge_devices_parent_immutable before update on app.judge_devices
  for each row execute function app.forbid_parent_change('id', 'pass_id');
create trigger trg_judge_units_parent_immutable before update on app.judge_units
  for each row execute function app.forbid_parent_change('id', 'event_id', 'org_id', 'unit_kind', 'unit_id');
create trigger trg_judge_drafts_parent_immutable before update on app.judge_drafts
  for each row execute function app.forbid_parent_change('pass_id', 'unit_id', 'subject_key');
create trigger trg_judge_submissions_parent_immutable before update on app.judge_submissions
  for each row execute function app.forbid_parent_change('id', 'event_id', 'org_id', 'unit_id', 'pass_id', 'subject_key', 'version', 'seat', 'role');
create trigger trg_judge_view_grants_parent_immutable before update on app.judge_view_grants
  for each row execute function app.forbid_parent_change('id', 'event_id', 'org_id', 'pass_id', 'unit_id', 'scope');

-- a sheet is never edited: only submitted -> superseded, with the time and reason, and nothing else changes
create or replace function app.judge_submissions_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if old.state = 'submitted' and new.state = 'superseded'
       and to_jsonb(new) - 'state' - 'superseded_at' - 'superseded_reason'
         = to_jsonb(old) - 'state' - 'superseded_at' - 'superseded_reason' then
      return new;
    end if;
    raise exception 'judge_submissions are append-only: a sheet is superseded, never edited' using errcode = '23001';
  end if;
  return old;
end;
$$;
revoke all on function app.judge_submissions_guard() from public, anon, authenticated, service_role;
create trigger trg_judge_submissions_append_only before update on app.judge_submissions
  for each row execute function app.judge_submissions_guard();

create or replace function app.judge_audit_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'judge_audit is append-only' using errcode = '23001';
end;
$$;
revoke all on function app.judge_audit_append_only() from public, anon, authenticated, service_role;
create trigger trg_judge_audit_no_change before update or delete on app.judge_audit
  for each row execute function app.judge_audit_append_only();
create trigger trg_judge_audit_no_truncate before truncate on app.judge_audit
  for each statement execute function app.judge_audit_append_only();

-- ============ helpers (executable by no API role) ============

create or replace function app.judge_audit_add(p_org uuid, p_event uuid, p_pass uuid, p_unit uuid, p_action text, p_detail jsonb)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  insert into app.judge_audit (org_id, event_id, pass_id, unit_id, action, actor, detail)
  values (p_org, p_event, p_pass, p_unit, p_action, auth.uid(), coalesce(p_detail, '{}'::jsonb));
$$;
revoke all on function app.judge_audit_add(uuid, uuid, uuid, uuid, text, jsonb) from public, anon, authenticated, service_role;

-- organisation member, event of that organisation, and the Per-event window not closed: one answer otherwise
create or replace function app.judge_guard(p_fn text, p_org_id uuid, p_event_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_org_id is null or p_event_id is null
     or not app.is_org_member(p_org_id)
     or app.org_id_for_event_internal(p_event_id) is distinct from p_org_id then
    raise exception '%: event not found', p_fn;
  end if;
  if app.event_window_locked(p_event_id) then
    raise exception '%: this event is closed', p_fn using errcode = '42501', hint = 'event_window_locked';
  end if;
end;
$$;
revoke all on function app.judge_guard(text, uuid, uuid) from public, anon, authenticated, service_role;

create or replace function app.judge_guard_pass(p_fn text, p_org_id uuid, p_pass_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_event uuid;
begin
  select p.event_id into v_event from app.judge_passes p where p.id = p_pass_id;
  perform app.judge_guard(p_fn, p_org_id, v_event);
  return v_event;
end;
$$;
revoke all on function app.judge_guard_pass(text, uuid, uuid) from public, anon, authenticated, service_role;

create or replace function app.judge_guard_unit(p_fn text, p_org_id uuid, p_unit_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_event uuid;
begin
  select u.event_id into v_event from app.judge_units u where u.id = p_unit_id;
  perform app.judge_guard(p_fn, p_org_id, v_event);
  return v_event;
end;
$$;
revoke all on function app.judge_guard_unit(text, uuid, uuid) from public, anon, authenticated, service_role;

-- a pass is usable now: not revoked, not past its hard expiry, and not too long after the event ended
create or replace function app.judge_pass_live(p_pass_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select p.status <> 'revoked'
       and p.expires_at > now()
       and not app.event_window_locked(p.event_id)
       and (e.ended_at is null or now() <= e.ended_at + make_interval(hours => coalesce(c.pass_hours_after_end, 12)))
      from app.judge_passes p
      join public.events e on e.id = p.event_id
      left join app.judge_event_config c on c.event_id = p.event_id
     where p.id = p_pass_id
  ), false);
$$;
revoke all on function app.judge_pass_live(uuid) from public, anon, authenticated, service_role;

-- ============ sheet definitions and answers (the SQL twin of the J2 pure modules) ============

create or replace function app.judge_is_whole(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$ select jsonb_typeof(p) = 'number' and (p #>> '{}')::numeric = trunc((p #>> '{}')::numeric) $$;
revoke all on function app.judge_is_whole(jsonb) from public, anon, authenticated, service_role;

-- [] when the definition is valid, else a list of {code, path}; never raises on garbage
create or replace function app.judge_definition_problems(def jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  probs jsonb := '[]'::jsonb;
  ln jsonb;
  opt jsonb;
  sec jsonb;
  seen text[] := '{}';
  oseen text[];
  i int := 0;
  j int;
  kind text;
begin
  if jsonb_typeof(def) is distinct from 'object' then
    return jsonb_build_array(jsonb_build_object('code', 'definition_invalid', 'path', ''));
  end if;
  if jsonb_typeof(def -> 'key') is distinct from 'string' or char_length(def ->> 'key') not between 1 and 40 then
    probs := probs || jsonb_build_object('code', 'key_invalid', 'path', 'key');
  end if;
  if not coalesce(app.judge_is_whole(def -> 'version') and (def ->> 'version')::numeric >= 1, false) then
    probs := probs || jsonb_build_object('code', 'version_invalid', 'path', 'version');
  end if;
  if def ? 'cups' and not coalesce(app.judge_is_whole(def -> 'cups') and (def ->> 'cups')::numeric between 1 and 3, false) then
    probs := probs || jsonb_build_object('code', 'cups_invalid', 'path', 'cups');
  end if;
  if jsonb_typeof(def -> 'roles') is distinct from 'array' or jsonb_array_length(def -> 'roles') = 0
     or exists (select 1 from jsonb_array_elements(def -> 'roles') r
                 where jsonb_typeof(r) is distinct from 'string' or char_length(r #>> '{}') not between 1 and 40) then
    probs := probs || jsonb_build_object('code', 'roles_invalid', 'path', 'roles');
  end if;
  if def ? 'weight' and (def -> 'weight') is distinct from '1'::jsonb then
    probs := probs || jsonb_build_object('code', 'weight_unsupported', 'path', 'weight');
  end if;
  if jsonb_typeof(def -> 'sections') = 'array' then
    for sec in select * from jsonb_array_elements(def -> 'sections') loop
      if jsonb_typeof(sec) = 'object' and sec ? 'weight' and (sec -> 'weight') is distinct from '1'::jsonb then
        probs := probs || jsonb_build_object('code', 'weight_unsupported', 'path', 'sections');
      end if;
    end loop;
  end if;
  if jsonb_typeof(def -> 'lines') is distinct from 'array' or jsonb_array_length(def -> 'lines') not between 1 and 60 then
    return probs || jsonb_build_object('code', 'lines_invalid', 'path', 'lines');
  end if;
  for ln in select * from jsonb_array_elements(def -> 'lines') loop
    i := i + 1;
    if jsonb_typeof(ln) is distinct from 'object' then
      probs := probs || jsonb_build_object('code', 'line_invalid', 'path', 'lines.' || i);
      continue;
    end if;
    if jsonb_typeof(ln -> 'key') is distinct from 'string' or char_length(ln ->> 'key') not between 1 and 40 then
      probs := probs || jsonb_build_object('code', 'line_key_invalid', 'path', 'lines.' || i);
    elsif (ln ->> 'key') = any (seen) then
      probs := probs || jsonb_build_object('code', 'line_key_duplicate', 'path', 'lines.' || i);
    else
      seen := seen || (ln ->> 'key');
    end if;
    if jsonb_typeof(ln -> 'label') is distinct from 'string' or char_length(ln ->> 'label') not between 1 and 120 then
      probs := probs || jsonb_build_object('code', 'line_label_invalid', 'path', 'lines.' || i);
    end if;
    if ln ? 'required' and jsonb_typeof(ln -> 'required') is distinct from 'boolean' then
      probs := probs || jsonb_build_object('code', 'line_required_invalid', 'path', 'lines.' || i);
    end if;
    if ln ? 'weight' and (ln -> 'weight') is distinct from '1'::jsonb then
      probs := probs || jsonb_build_object('code', 'weight_unsupported', 'path', 'lines.' || i);
    end if;
    kind := ln ->> 'kind';
    if jsonb_typeof(ln -> 'kind') is distinct from 'string' or kind not in ('points', 'choice', 'flag', 'note') then
      probs := probs || jsonb_build_object('code', 'line_kind_invalid', 'path', 'lines.' || i);
    elsif kind = 'points' then
      if not (coalesce(app.judge_is_whole(ln -> 'min'), false) and coalesce(app.judge_is_whole(ln -> 'max'), false)
              and coalesce(app.judge_is_whole(ln -> 'step'), false))
         or (ln ->> 'max')::numeric <= (ln ->> 'min')::numeric or (ln ->> 'step')::numeric < 1 then
        probs := probs || jsonb_build_object('code', 'points_range_invalid', 'path', 'lines.' || i);
      end if;
    elsif kind = 'choice' then
      if jsonb_typeof(ln -> 'options') is distinct from 'array' or jsonb_array_length(ln -> 'options') < 2
         or jsonb_array_length(ln -> 'options') > 20 then
        probs := probs || jsonb_build_object('code', 'choice_options_invalid', 'path', 'lines.' || i);
      else
        oseen := '{}';
        for opt in select * from jsonb_array_elements(ln -> 'options') loop
          if jsonb_typeof(opt) is distinct from 'object' or jsonb_typeof(opt -> 'key') is distinct from 'string'
             or char_length(opt ->> 'key') not between 1 and 40 or not coalesce(app.judge_is_whole(opt -> 'points'), false)
             or (opt ->> 'key') = any (oseen) then
            probs := probs || jsonb_build_object('code', 'choice_option_invalid', 'path', 'lines.' || i);
            exit;
          end if;
          oseen := oseen || (opt ->> 'key');
        end loop;
      end if;
    elsif kind = 'flag' then
      if not coalesce(app.judge_is_whole(ln -> 'points_if_yes'), false) then
        probs := probs || jsonb_build_object('code', 'flag_points_invalid', 'path', 'lines.' || i);
      end if;
    elsif kind = 'note' then
      if not coalesce(app.judge_is_whole(ln -> 'max_length') and (ln ->> 'max_length')::numeric between 1 and 500, false) then
        probs := probs || jsonb_build_object('code', 'note_length_invalid', 'path', 'lines.' || i);
      end if;
    end if;
  end loop;
  return probs;
end;
$$;
revoke all on function app.judge_definition_problems(jsonb) from public, anon, authenticated, service_role;

-- [] when the answers fill the definition completely and correctly, else a list of {code, path}.
-- One cup: a flat { line key: value }. Several cups: { "1": { ... }, "2": { ... } }.
create or replace function app.judge_answer_problems(def jsonb, answers jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  probs jsonb := '[]'::jsonb;
  cups int := coalesce((def ->> 'cups')::numeric::int, 1);
  c int;
  sheet jsonb;
  ln jsonb;
  v jsonb;
  kind text;
  path text;
begin
  if jsonb_typeof(answers) is distinct from 'object' then
    return jsonb_build_array(jsonb_build_object('code', 'sheet_invalid', 'path', ''));
  end if;
  if cups > 1 then
    if (select count(*) from jsonb_object_keys(answers)) <> cups
       or exists (select 1 from generate_series(1, cups) g where not answers ? g::text) then
      return jsonb_build_array(jsonb_build_object('code', 'cups', 'path', ''));
    end if;
  end if;
  for c in 1 .. cups loop
    sheet := case when cups > 1 then answers -> c::text else answers end;
    if jsonb_typeof(sheet) is distinct from 'object' then
      probs := probs || jsonb_build_object('code', 'cup_invalid', 'path', c::text);
      continue;
    end if;
    -- a line key the sheet does not have
    for path in select k from jsonb_object_keys(sheet) k
                 where not exists (select 1 from jsonb_array_elements(def -> 'lines') l where l ->> 'key' = k) loop
      probs := probs || jsonb_build_object('code', 'line_unknown', 'path', c || '.' || path);
    end loop;
    for ln in select * from jsonb_array_elements(def -> 'lines') loop
      kind := ln ->> 'kind';
      v := sheet -> (ln ->> 'key');
      path := c || '.' || (ln ->> 'key');
      if v is null or jsonb_typeof(v) = 'null' then
        if coalesce((ln ->> 'required')::boolean, true) then
          probs := probs || jsonb_build_object('code', 'line_missing', 'path', path);
        end if;
        continue;
      end if;
      if kind = 'points' then
        if not coalesce(app.judge_is_whole(v), false)
           or (v #>> '{}')::numeric < (ln ->> 'min')::numeric or (v #>> '{}')::numeric > (ln ->> 'max')::numeric
           or mod((v #>> '{}')::numeric - (ln ->> 'min')::numeric, (ln ->> 'step')::numeric) <> 0 then
          probs := probs || jsonb_build_object('code', 'points_invalid', 'path', path);
        end if;
      elsif kind = 'choice' then
        if jsonb_typeof(v) is distinct from 'string'
           or not exists (select 1 from jsonb_array_elements(ln -> 'options') o where o ->> 'key' = v #>> '{}') then
          probs := probs || jsonb_build_object('code', 'choice_invalid', 'path', path);
        end if;
      elsif kind = 'flag' then
        if jsonb_typeof(v) is distinct from 'boolean' then
          probs := probs || jsonb_build_object('code', 'flag_invalid', 'path', path);
        end if;
      elsif kind = 'note' then
        if jsonb_typeof(v) is distinct from 'string' or char_length(v #>> '{}') > (ln ->> 'max_length')::numeric::int then
          probs := probs || jsonb_build_object('code', 'note_invalid', 'path', path);
        end if;
      end if;
    end loop;
  end loop;
  return probs;
end;
$$;
revoke all on function app.judge_answer_problems(jsonb, jsonb) from public, anon, authenticated, service_role;

-- "who is in" for a unit: the live passes are the panel; a seat is in when it has a current submitted sheet for EVERY subject.
create or replace function app.judge_unit_progress(p_unit_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with u as (select * from app.judge_units where id = p_unit_id),
  panel as (
    select p.seat, p.id as pass_id from app.judge_passes p join u on u.event_id = p.event_id where p.status <> 'revoked'
  ),
  need as (select count(*)::int as n from u, jsonb_array_elements(u.subjects)),
  seats as (
    select pn.seat,
           (select count(*)::int from app.judge_submissions s
             where s.unit_id = p_unit_id and s.pass_id = pn.pass_id and s.state = 'submitted') >= (select n from need) as submitted
      from panel pn
  )
  select jsonb_build_object(
    'seats', coalesce((select jsonb_agg(jsonb_build_object('seat', seat, 'submitted', submitted) order by seat) from seats), '[]'::jsonb),
    'done', (select count(*) filter (where submitted) from seats),
    'total', (select count(*) from seats),
    'complete', (select count(*) > 0 and bool_and(submitted) from seats)
  );
$$;
revoke all on function app.judge_unit_progress(uuid) from public, anon, authenticated, service_role;

-- ============ organiser functions (authenticated; organisation members only) ============

create or replace function public.judge_config_save(
  p_org_id uuid, p_operation_id uuid, p_event_id uuid, p_definitions jsonb, p_role_map jsonb, p_pin_required boolean, p_pass_hours integer
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  d jsonb;
  v_probs jsonb;
  v_keys text[] := '{}';
  r record;
begin
  perform app.judge_guard('judge_config_save', p_org_id, p_event_id);
  perform pg_advisory_xact_lock(hashtext('judge:' || p_event_id::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return jsonb_build_object('ok', true);
  end if;
  if exists (select 1 from app.judge_passes p where p.event_id = p_event_id and p.status <> 'revoked') then
    raise exception 'judge_config_save: passes are already issued, so the setup is locked' using errcode = 'P0001', hint = 'config_locked';
  end if;
  if jsonb_typeof(p_definitions) is distinct from 'array' or jsonb_array_length(p_definitions) not between 1 and 12
     or jsonb_typeof(p_role_map) is distinct from 'object' or p_pass_hours is null or p_pass_hours not between 1 and 168 then
    raise exception 'judge_config_save: the setup is not valid' using errcode = '22023', hint = 'config_invalid';
  end if;
  for d in select * from jsonb_array_elements(p_definitions) loop
    v_probs := app.judge_definition_problems(d);
    if jsonb_array_length(v_probs) > 0 then
      raise exception 'judge_config_save: a sheet definition is not valid' using errcode = '22023', hint = 'definition_invalid', detail = v_probs::text;
    end if;
    if (d ->> 'key') = any (v_keys) then
      raise exception 'judge_config_save: two sheet definitions share a key' using errcode = '22023', hint = 'definition_invalid';
    end if;
    v_keys := v_keys || (d ->> 'key');
  end loop;
  -- every role maps to exactly one known definition, and that definition lists the role
  for r in select key as role, value from jsonb_each(p_role_map) loop
    if jsonb_typeof(r.value) is distinct from 'string' or not (r.value #>> '{}') = any (v_keys)
       or not exists (select 1 from jsonb_array_elements(p_definitions) x
                       where x ->> 'key' = r.value #>> '{}' and (x -> 'roles') ? r.role) then
      raise exception 'judge_config_save: a role has no matching sheet' using errcode = '22023', hint = 'role_map_invalid';
    end if;
  end loop;
  insert into app.judge_event_config (event_id, org_id, definitions, role_map, pin_required, pass_hours_after_end)
  values (p_event_id, p_org_id, p_definitions, p_role_map, coalesce(p_pin_required, false), p_pass_hours)
  on conflict (event_id) do update
     set definitions = excluded.definitions, role_map = excluded.role_map, pin_required = excluded.pin_required,
         pass_hours_after_end = excluded.pass_hours_after_end, updated_at = now();
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'judge_config_save');
  perform app.judge_audit_add(p_org_id, p_event_id, null, null, 'config.save', jsonb_build_object('definitions', v_keys));
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.judge_issue_pass(
  p_org_id uuid, p_operation_id uuid, p_event_id uuid, p_seat integer, p_role text, p_judge_name text, p_judge_ref text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c app.judge_event_config;
  v_old uuid;
  v_id uuid;
  v_token text;
  v_exp timestamptz;
begin
  perform app.judge_guard('judge_issue_pass', p_org_id, p_event_id);
  perform pg_advisory_xact_lock(hashtext('judge:' || p_event_id::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    -- a replay can never return the token (only its hash is kept): the caller already has it, or reissues
    return jsonb_build_object('replayed', true);
  end if;
  select * into c from app.judge_event_config where event_id = p_event_id;
  if not found then
    raise exception 'judge_issue_pass: set up the sheets first' using errcode = 'P0001', hint = 'config_missing';
  end if;
  if p_seat is null or p_seat not between 1 and c.max_judges
     or p_role is null or not c.role_map ? p_role
     or p_judge_name is null or char_length(btrim(p_judge_name)) not between 1 and 80
     or (p_judge_ref is not null and char_length(p_judge_ref) > 80) then
    raise exception 'judge_issue_pass: the seat, role or name is not valid' using errcode = '22023', hint = 'pass_invalid';
  end if;
  if p_role = 'head' and exists (select 1 from app.judge_passes p where p.event_id = p_event_id and p.status <> 'revoked'
                                  and p.role = 'head' and p.seat <> p_seat) then
    raise exception 'judge_issue_pass: there is already a head judge' using errcode = 'P0001', hint = 'head_exists';
  end if;
  -- issuing on a seat revokes its live pass first
  select p.id into v_old from app.judge_passes p where p.event_id = p_event_id and p.seat = p_seat and p.status <> 'revoked';
  if v_old is not null then
    update app.judge_passes set status = 'revoked' where id = v_old;
    -- a replaced judge's sheets stop counting (not for a unit already confirmed: that record is final)
    update app.judge_submissions s set state = 'superseded', superseded_at = now(), superseded_reason = 'pass reissued'
     where s.pass_id = v_old and s.state = 'submitted'
       and exists (select 1 from app.judge_units u where u.id = s.unit_id and u.state <> 'confirmed');
    perform app.judge_audit_add(p_org_id, p_event_id, v_old, null, 'pass.revoke', jsonb_build_object('why', 'reissued'));
  end if;
  v_exp := now() + interval '60 days';
  insert into app.judge_passes (org_id, event_id, seat, role, judge_name, judge_ref, expires_at, created_by)
  values (p_org_id, p_event_id, p_seat, p_role, btrim(p_judge_name), p_judge_ref, v_exp, auth.uid())
  returning id into v_id;
  -- 32 random bytes, URL-safe, 43 characters
  v_token := translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=' || chr(10), '-_');
  insert into app.judge_pass_secrets (pass_id, token_hash) values (v_id, sha256(convert_to(v_token, 'UTF8')));
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'judge_issue_pass');
  perform app.judge_audit_add(p_org_id, p_event_id, v_id, null, 'pass.issue', jsonb_build_object('seat', p_seat, 'role', p_role));
  return jsonb_build_object('pass_id', v_id, 'token', v_token, 'url_fragment', '/' || v_token, 'expires_at', v_exp);
end;
$$;

create or replace function public.judge_revoke_pass(p_org_id uuid, p_operation_id uuid, p_pass_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_event uuid;
begin
  v_event := app.judge_guard_pass('judge_revoke_pass', p_org_id, p_pass_id);
  perform pg_advisory_xact_lock(hashtext('judge:' || v_event::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return jsonb_build_object('ok', true);
  end if;
  update app.judge_passes set status = 'revoked' where id = p_pass_id and status <> 'revoked';
  update app.judge_submissions s set state = 'superseded', superseded_at = now(), superseded_reason = 'pass revoked'
   where s.pass_id = p_pass_id and s.state = 'submitted'
     and exists (select 1 from app.judge_units u where u.id = s.unit_id and u.state <> 'confirmed');
  update app.judge_view_grants set revoked_at = now(), revoked_by = auth.uid() where pass_id = p_pass_id and revoked_at is null;
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'judge_revoke_pass');
  perform app.judge_audit_add(p_org_id, v_event, p_pass_id, null, 'pass.revoke', jsonb_build_object('why', 'organiser'));
  return jsonb_build_object('ok', true);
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
      'submitted_units', (select count(distinct s.unit_id) from app.judge_submissions s where s.pass_id = p.id and s.state = 'submitted')
    ) order by p.seat)
    from app.judge_passes p
    left join lateral (select x.id, x.state, x.label from app.judge_devices x
                        where x.pass_id = p.id and x.state in ('approved', 'pending')
                        order by (x.state = 'approved') desc, x.first_seen_at desc limit 1) d on true
   where p.event_id = p_event_id and p.status <> 'revoked'), '[]'::jsonb));
end;
$$;

create or replace function public.judge_approve_device(
  p_org_id uuid, p_operation_id uuid, p_pass_id uuid, p_device_id uuid, p_pin_confirmed boolean default false
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_event uuid;
  c app.judge_event_config;
begin
  v_event := app.judge_guard_pass('judge_approve_device', p_org_id, p_pass_id);
  perform pg_advisory_xact_lock(hashtext('judge:' || v_event::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return jsonb_build_object('ok', true);
  end if;
  select * into c from app.judge_event_config where event_id = v_event;
  if c.pin_required and p_pin_confirmed is distinct from true then
    raise exception 'judge_approve_device: the judge''s PIN was not confirmed' using errcode = 'P0001', hint = 'pin_not_confirmed';
  end if;
  if not exists (select 1 from app.judge_devices d join app.judge_passes p on p.id = d.pass_id
                  where d.id = p_device_id and d.pass_id = p_pass_id and d.state = 'pending' and p.status <> 'revoked') then
    raise exception 'judge_approve_device: device not found' using errcode = 'P0001', hint = 'device_not_found';
  end if;
  update app.judge_devices set state = 'dropped' where pass_id = p_pass_id and state = 'approved';
  update app.judge_devices set state = 'approved', approved_at = now(), approved_by = auth.uid() where id = p_device_id;
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'judge_approve_device');
  perform app.judge_audit_add(p_org_id, v_event, p_pass_id, null, 'device.approve', jsonb_build_object('device', p_device_id));
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.judge_progress(p_org_id uuid, p_unit_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.judge_guard_unit('judge_progress', p_org_id, p_unit_id);
  return app.judge_unit_progress(p_unit_id);
end;
$$;

create or replace function public.judge_review_sheets(p_org_id uuid, p_unit_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.judge_guard_unit('judge_review_sheets', p_org_id, p_unit_id);
  if not (app.judge_unit_progress(p_unit_id) ->> 'complete')::boolean then
    raise exception 'judge_review_sheets: not every judge has submitted' using errcode = 'P0001', hint = 'not_all_in';
  end if;
  return jsonb_build_object('sheets', coalesce((
    select jsonb_agg(jsonb_build_object('seat', s.seat, 'judge_name', p.judge_name, 'role_key', s.role,
                                        'subject_key', s.subject_key, 'version', s.version, 'answers', s.answers)
                     order by s.seat, s.subject_key)
      from app.judge_submissions s join app.judge_passes p on p.id = s.pass_id
     where s.unit_id = p_unit_id and s.state = 'submitted'), '[]'::jsonb));
end;
$$;

create or replace function public.judge_reopen_seat(p_org_id uuid, p_operation_id uuid, p_unit_id uuid, p_seat integer, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_event uuid;
  v_state text;
  v_pass uuid;
  n int;
begin
  v_event := app.judge_guard_unit('judge_reopen_seat', p_org_id, p_unit_id);
  perform pg_advisory_xact_lock(hashtext('judge:' || v_event::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return jsonb_build_object('ok', true);
  end if;
  if p_reason is null or char_length(btrim(p_reason)) not between 1 and 200 then
    raise exception 'judge_reopen_seat: a reason is required' using errcode = '22023', hint = 'reason_required';
  end if;
  select u.state into v_state from app.judge_units u where u.id = p_unit_id;
  if v_state = 'confirmed' then
    raise exception 'judge_reopen_seat: the unit is confirmed' using errcode = 'P0001', hint = 'unit_confirmed';
  end if;
  select p.id into v_pass from app.judge_passes p where p.event_id = v_event and p.seat = p_seat and p.status <> 'revoked';
  if v_pass is null then
    raise exception 'judge_reopen_seat: seat not found' using errcode = 'P0001', hint = 'seat_not_found';
  end if;
  update app.judge_submissions set state = 'superseded', superseded_at = now(), superseded_reason = btrim(p_reason)
   where unit_id = p_unit_id and pass_id = v_pass and state = 'submitted';
  get diagnostics n = row_count;
  -- a locked unit opens again so the seat can submit
  update app.judge_units set state = 'open' where id = p_unit_id and state = 'locked';
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'judge_reopen_seat');
  perform app.judge_audit_add(p_org_id, v_event, v_pass, p_unit_id, 'seat.reopen', jsonb_build_object('seat', p_seat, 'sheets', n, 'reason', btrim(p_reason)));
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.judge_grant_head_view(
  p_org_id uuid, p_operation_id uuid, p_pass_id uuid, p_scope text, p_unit_id uuid, p_reason text
)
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
  v_event := app.judge_guard_pass('judge_grant_head_view', p_org_id, p_pass_id);
  perform pg_advisory_xact_lock(hashtext('judge:' || v_event::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return jsonb_build_object('replayed', true);
  end if;
  if p_scope not in ('event', 'unit') or (p_scope = 'unit') <> (p_unit_id is not null)
     or (p_reason is not null and char_length(p_reason) > 200) then
    raise exception 'judge_grant_head_view: the scope is not valid' using errcode = '22023', hint = 'grant_invalid';
  end if;
  if not exists (select 1 from app.judge_passes p where p.id = p_pass_id and p.role = 'head' and p.status <> 'revoked') then
    raise exception 'judge_grant_head_view: only a head judge can be given this view' using errcode = 'P0001', hint = 'not_head';
  end if;
  if p_unit_id is not null and not exists (select 1 from app.judge_units u where u.id = p_unit_id and u.event_id = v_event) then
    raise exception 'judge_grant_head_view: unit not found' using errcode = 'P0001', hint = 'unit_not_found';
  end if;
  insert into app.judge_view_grants (org_id, event_id, pass_id, scope, unit_id, reason, granted_by)
  values (p_org_id, v_event, p_pass_id, p_scope, p_unit_id, p_reason, auth.uid()) returning id into v_id;
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'judge_grant_head_view');
  perform app.judge_audit_add(p_org_id, v_event, p_pass_id, p_unit_id, 'grant.add', jsonb_build_object('scope', p_scope));
  return jsonb_build_object('grant_id', v_id);
end;
$$;

create or replace function public.judge_revoke_head_view(p_org_id uuid, p_operation_id uuid, p_grant_id uuid)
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
  select g.event_id, g.pass_id into v_event, v_pass from app.judge_view_grants g where g.id = p_grant_id;
  perform app.judge_guard('judge_revoke_head_view', p_org_id, v_event);
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return jsonb_build_object('ok', true);
  end if;
  update app.judge_view_grants set revoked_at = now(), revoked_by = auth.uid() where id = p_grant_id and revoked_at is null;
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'judge_revoke_head_view');
  perform app.judge_audit_add(p_org_id, v_event, v_pass, null, 'grant.revoke', jsonb_build_object('grant', p_grant_id));
  return jsonb_build_object('ok', true);
end;
$$;

-- ============ format adapter functions (a format opens a unit, locks it, adopts the sheets, marks it confirmed) ============

create or replace function public.judge_unit_open(
  p_org_id uuid, p_operation_id uuid, p_event_id uuid, p_unit_kind text, p_unit_id uuid, p_title text, p_subjects jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform app.judge_guard('judge_unit_open', p_org_id, p_event_id);
  perform pg_advisory_xact_lock(hashtext('judge:' || p_event_id::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return jsonb_build_object('ok', true);
  end if;
  if p_unit_kind is null or char_length(p_unit_kind) not between 1 and 40 or p_unit_id is null
     or p_title is null or char_length(p_title) not between 1 and 120
     or jsonb_typeof(p_subjects) is distinct from 'array' or jsonb_array_length(p_subjects) not between 1 and 8
     or exists (select 1 from jsonb_array_elements(p_subjects) s
                 where jsonb_typeof(s) is distinct from 'object' or jsonb_typeof(s -> 'key') is distinct from 'string'
                    or char_length(s ->> 'key') not between 1 and 40 or jsonb_typeof(s -> 'label') is distinct from 'string'
                    or char_length(s ->> 'label') not between 1 and 80) then
    raise exception 'judge_unit_open: the unit is not valid' using errcode = '22023', hint = 'unit_invalid';
  end if;
  if not exists (select 1 from app.judge_event_config c where c.event_id = p_event_id) then
    raise exception 'judge_unit_open: set up the sheets first' using errcode = 'P0001', hint = 'config_missing';
  end if;
  insert into app.judge_units (org_id, event_id, unit_kind, unit_id, title, subjects)
  values (p_org_id, p_event_id, p_unit_kind, p_unit_id, p_title, p_subjects)
  on conflict (event_id, unit_kind, unit_id) do nothing
  returning id into v_id;
  if v_id is null then
    select u.id into v_id from app.judge_units u where u.event_id = p_event_id and u.unit_kind = p_unit_kind and u.unit_id = p_unit_id;
  end if;
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'judge_unit_open');
  return jsonb_build_object('unit_id', v_id);
end;
$$;

create or replace function public.judge_unit_lock(p_org_id uuid, p_operation_id uuid, p_unit_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_event uuid;
begin
  v_event := app.judge_guard_unit('judge_unit_lock', p_org_id, p_unit_id);
  perform pg_advisory_xact_lock(hashtext('judge:' || v_event::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return jsonb_build_object('ok', true);
  end if;
  update app.judge_units set state = 'locked' where id = p_unit_id and state = 'open';
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'judge_unit_lock');
  return jsonb_build_object('ok', true);
end;
$$;

-- Returns the current sheets for the format to turn into its own result. Writes nothing and decides nothing.
create or replace function public.judge_unit_adopt(p_org_id uuid, p_unit_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.judge_guard_unit('judge_unit_adopt', p_org_id, p_unit_id);
  if not (app.judge_unit_progress(p_unit_id) ->> 'complete')::boolean then
    raise exception 'judge_unit_adopt: not every judge has submitted' using errcode = 'P0001', hint = 'not_all_in';
  end if;
  return jsonb_build_object('sheets', coalesce((
    select jsonb_agg(jsonb_build_object('seat', s.seat, 'role', s.role, 'subject_key', s.subject_key,
                                        'version', s.version, 'answers', s.answers) order by s.seat, s.subject_key)
      from app.judge_submissions s where s.unit_id = p_unit_id and s.state = 'submitted'), '[]'::jsonb));
end;
$$;

-- Records which submissions the confirm used. The ids are read here, never taken from the caller.
create or replace function public.judge_unit_mark_confirmed(p_org_id uuid, p_operation_id uuid, p_unit_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_event uuid;
begin
  v_event := app.judge_guard_unit('judge_unit_mark_confirmed', p_org_id, p_unit_id);
  perform pg_advisory_xact_lock(hashtext('judge:' || v_event::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return jsonb_build_object('ok', true);
  end if;
  if not (app.judge_unit_progress(p_unit_id) ->> 'complete')::boolean then
    raise exception 'judge_unit_mark_confirmed: not every judge has submitted' using errcode = 'P0001', hint = 'not_all_in';
  end if;
  update app.judge_units
     set state = 'confirmed', confirmed_at = now(),
         used_submission_ids = (select array_agg(s.id order by s.id) from app.judge_submissions s where s.unit_id = p_unit_id and s.state = 'submitted')
   where id = p_unit_id and state <> 'confirmed';
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'judge_unit_mark_confirmed');
  perform app.judge_audit_add(p_org_id, v_event, null, p_unit_id, 'unit.confirm', '{}'::jsonb);
  return jsonb_build_object('ok', true);
end;
$$;

-- ============ judge doors (service role only; the Edge Function is the only caller) ============
-- Identity is proved by the token's hash AND the device's hash. Every identity failure is the same refusal.

create or replace function app.judge_door_pass(p_token_hash bytea, p_device_hash bytea, p_need_approved boolean)
returns app.judge_passes
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  p app.judge_passes;
  d app.judge_devices;
begin
  select pp.* into p from app.judge_passes pp join app.judge_pass_secrets s on s.pass_id = pp.id where s.token_hash = p_token_hash;
  if not found or not app.judge_pass_live(p.id) then
    raise exception 'pass_unavailable' using errcode = '28000', hint = 'pass_unavailable';
  end if;
  select * into d from app.judge_devices x where x.pass_id = p.id and x.device_hash = p_device_hash;
  if p_need_approved and (not found or d.state is distinct from 'approved') then
    -- an unapproved or unknown device is told so only AFTER the pass itself was proved
    raise exception 'device_not_approved' using errcode = '42501', hint = 'device_not_approved';
  end if;
  update app.judge_passes set last_seen_at = now() where id = p.id;
  return p;
end;
$$;
revoke all on function app.judge_door_pass(bytea, bytea, boolean) from public, anon, authenticated, service_role;

create or replace function app.judge_door_view(p app.judge_passes, p_device_hash bytea)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c app.judge_event_config;
  d app.judge_devices;
  e public.events;
  v_def jsonb;
  v_role_label text;
begin
  select * into c from app.judge_event_config where event_id = p.event_id;
  select * into e from public.events where id = p.event_id;
  select * into d from app.judge_devices x where x.pass_id = p.id and x.device_hash = p_device_hash;
  select x into v_def from jsonb_array_elements(c.definitions) x where x ->> 'key' = c.role_map ->> p.role limit 1;
  v_role_label := p.role;
  return jsonb_build_object(
    'state', case when d.state = 'approved' then 'ready' else 'waiting_for_approval' end,
    'judge', jsonb_build_object('name', p.judge_name, 'role_key', p.role, 'role_label', v_role_label, 'seat', p.seat),
    'event', jsonb_build_object('title', e.name, 'is_test', e.is_test),
    'device', jsonb_build_object('label', d.label, 'state', coalesce(d.state, 'none'))
  );
end;
$$;
revoke all on function app.judge_door_view(app.judge_passes, bytea) from public, anon, authenticated, service_role;

create or replace function public.judge_door_claim(p_token_hash bytea, p_device_hash bytea, p_label text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  p app.judge_passes;
begin
  if p_device_hash is null or octet_length(p_device_hash) <> 32 then
    raise exception 'pass_unavailable' using errcode = '28000', hint = 'pass_unavailable';
  end if;
  p := app.judge_door_pass(p_token_hash, p_device_hash, false);
  perform pg_advisory_xact_lock(hashtext('judge:' || p.event_id::text));
  -- the first device of a pass is pending too: the stage manager approves every phone
  insert into app.judge_devices (pass_id, device_hash, label)
  values (p.id, p_device_hash, left(p_label, 40))
  on conflict (pass_id, device_hash) do update set state = 'pending'
    where app.judge_devices.state = 'dropped';  -- a phone that was replaced may ask again; an approved or pending one is left alone
  if p.status = 'issued' then
    update app.judge_passes set status = 'claimed', claimed_at = now() where id = p.id;
    perform app.judge_audit_add(p.org_id, p.event_id, p.id, null, 'pass.claim', '{}'::jsonb);
  end if;
  return app.judge_door_view(p, p_device_hash);
end;
$$;

create or replace function public.judge_door_me(p_token_hash bytea, p_device_hash bytea)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  p app.judge_passes;
  c app.judge_event_config;
  v_def jsonb;
  v_units jsonb;
begin
  p := app.judge_door_pass(p_token_hash, p_device_hash, true);
  select * into c from app.judge_event_config where event_id = p.event_id;
  select x into v_def from jsonb_array_elements(c.definitions) x where x ->> 'key' = c.role_map ->> p.role limit 1;
  select coalesce(jsonb_agg(jsonb_build_object(
      'unit_id', u.id, 'title', u.title, 'state', u.state, 'subjects', u.subjects, 'definition', v_def,
      'own', (select coalesce(jsonb_object_agg(sub ->> 'key', jsonb_build_object(
                'state', case when s.id is not null then 'submitted' when dr.pass_id is not null then 'draft' else 'none' end,
                'answers', coalesce(s.answers, dr.answers, '{}'::jsonb))), '{}'::jsonb)
                from jsonb_array_elements(u.subjects) sub
                left join app.judge_submissions s on s.unit_id = u.id and s.pass_id = p.id and s.subject_key = sub ->> 'key' and s.state = 'submitted'
                left join app.judge_drafts dr on dr.unit_id = u.id and dr.pass_id = p.id and dr.subject_key = sub ->> 'key')
    ) order by u.opened_at), '[]'::jsonb) into v_units
    from app.judge_units u
   where u.event_id = p.event_id and (u.state = 'open' or exists (
           select 1 from app.judge_submissions s where s.unit_id = u.id and s.pass_id = p.id and s.state = 'submitted'));
  return app.judge_door_view(p, p_device_hash) || jsonb_build_object('units', v_units);
end;
$$;

create or replace function public.judge_door_save_draft(
  p_token_hash bytea, p_device_hash bytea, p_operation_id uuid, p_unit_id uuid, p_subject_key text, p_client_seq integer, p_answers jsonb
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
  v_seq integer;
begin
  p := app.judge_door_pass(p_token_hash, p_device_hash, true);
  perform pg_advisory_xact_lock(hashtext('judge:' || p.event_id::text));
  select * into u from app.judge_units where id = p_unit_id and event_id = p.event_id;
  if not found or u.state <> 'open' then
    raise exception 'judge_door_save_draft: unit not open' using errcode = 'P0001', hint = 'unit_not_open';
  end if;
  if not exists (select 1 from jsonb_array_elements(u.subjects) s where s ->> 'key' = p_subject_key)
     or jsonb_typeof(p_answers) is distinct from 'object' or octet_length(p_answers::text) > 8192 or p_client_seq is null then
    raise exception 'judge_door_save_draft: the draft is not valid' using errcode = '22023', hint = 'sheet_invalid';
  end if;
  if exists (select 1 from app.judge_submissions s where s.unit_id = u.id and s.pass_id = p.id and s.subject_key = p_subject_key and s.state = 'submitted') then
    raise exception 'judge_door_save_draft: already submitted' using errcode = 'P0001', hint = 'already_submitted';
  end if;
  select d.client_seq into v_seq from app.judge_drafts d where d.pass_id = p.id and d.unit_id = u.id and d.subject_key = p_subject_key;
  if v_seq is not null and v_seq >= p_client_seq then
    return jsonb_build_object('saved', true, 'client_seq', v_seq);
  end if;
  insert into app.judge_drafts (pass_id, unit_id, subject_key, client_seq, answers)
  values (p.id, u.id, p_subject_key, p_client_seq, p_answers)
  on conflict (pass_id, unit_id, subject_key) do update set client_seq = excluded.client_seq, answers = excluded.answers, updated_at = now();
  return jsonb_build_object('saved', true, 'client_seq', p_client_seq);
end;
$$;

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

create or replace function public.judge_door_head_view(p_token_hash bytea, p_device_hash bytea, p_unit_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  p app.judge_passes;
  c app.judge_event_config;
  e public.events;
  v_finished boolean;
begin
  p := app.judge_door_pass(p_token_hash, p_device_hash, true);
  select * into c from app.judge_event_config where event_id = p.event_id;
  select * into e from public.events where id = p.event_id;
  v_finished := c.head_view_after_finish and (
    e.ended_at is not null);
  if p.role <> 'head' or not (v_finished or exists (
       select 1 from app.judge_view_grants g
        where g.pass_id = p.id and g.revoked_at is null
          and (g.scope = 'event' or (p_unit_id is not null and g.unit_id = p_unit_id)))) then
    raise exception 'judge_door_head_view: not allowed' using errcode = '42501', hint = 'grant_required';
  end if;
  perform app.judge_audit_add(p.org_id, p.event_id, p.id, p_unit_id, 'head.view', jsonb_build_object('finished', v_finished));
  return jsonb_build_object('sheets', coalesce((
    select jsonb_agg(jsonb_build_object('unit_id', s.unit_id, 'seat', s.seat, 'judge_name', jp.judge_name, 'role_key', s.role,
                                        'subject_key', s.subject_key, 'version', s.version, 'answers', s.answers)
                     order by s.unit_id, s.seat, s.subject_key)
      from app.judge_submissions s join app.judge_passes jp on jp.id = s.pass_id
     where s.event_id = p.event_id and s.state = 'submitted' and (p_unit_id is null or s.unit_id = p_unit_id)), '[]'::jsonb));
end;
$$;

-- ============ privileges ============

revoke all on function
  public.judge_config_save(uuid, uuid, uuid, jsonb, jsonb, boolean, integer),
  public.judge_issue_pass(uuid, uuid, uuid, integer, text, text, text),
  public.judge_revoke_pass(uuid, uuid, uuid),
  public.judge_list_passes(uuid, uuid),
  public.judge_approve_device(uuid, uuid, uuid, uuid, boolean),
  public.judge_progress(uuid, uuid),
  public.judge_review_sheets(uuid, uuid),
  public.judge_reopen_seat(uuid, uuid, uuid, integer, text),
  public.judge_grant_head_view(uuid, uuid, uuid, text, uuid, text),
  public.judge_revoke_head_view(uuid, uuid, uuid),
  public.judge_unit_open(uuid, uuid, uuid, text, uuid, text, jsonb),
  public.judge_unit_lock(uuid, uuid, uuid),
  public.judge_unit_adopt(uuid, uuid),
  public.judge_unit_mark_confirmed(uuid, uuid, uuid)
  from public, anon, service_role;
grant execute on function
  public.judge_config_save(uuid, uuid, uuid, jsonb, jsonb, boolean, integer),
  public.judge_issue_pass(uuid, uuid, uuid, integer, text, text, text),
  public.judge_revoke_pass(uuid, uuid, uuid),
  public.judge_list_passes(uuid, uuid),
  public.judge_approve_device(uuid, uuid, uuid, uuid, boolean),
  public.judge_progress(uuid, uuid),
  public.judge_review_sheets(uuid, uuid),
  public.judge_reopen_seat(uuid, uuid, uuid, integer, text),
  public.judge_grant_head_view(uuid, uuid, uuid, text, uuid, text),
  public.judge_revoke_head_view(uuid, uuid, uuid),
  public.judge_unit_open(uuid, uuid, uuid, text, uuid, text, jsonb),
  public.judge_unit_lock(uuid, uuid, uuid),
  public.judge_unit_adopt(uuid, uuid),
  public.judge_unit_mark_confirmed(uuid, uuid, uuid)
  to authenticated;

revoke all on function
  public.judge_door_claim(bytea, bytea, text),
  public.judge_door_me(bytea, bytea),
  public.judge_door_save_draft(bytea, bytea, uuid, uuid, text, integer, jsonb),
  public.judge_door_submit(bytea, bytea, uuid, uuid, text, jsonb),
  public.judge_door_head_view(bytea, bytea, uuid)
  from public, anon, authenticated;
grant execute on function
  public.judge_door_claim(bytea, bytea, text),
  public.judge_door_me(bytea, bytea),
  public.judge_door_save_draft(bytea, bytea, uuid, uuid, text, integer, jsonb),
  public.judge_door_submit(bytea, bytea, uuid, uuid, text, jsonb),
  public.judge_door_head_view(bytea, bytea, uuid)
  to service_role;
