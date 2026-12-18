-- Multi-device judging: two stricter setup checks (owner decision, 18 Dec; found by the J2 parity review).
--   * judge_definition_problems: a choice option may carry `weight` only as 1 (weight_unsupported), like a sheet, section and line.
--   * judge_config_save: every role a sheet lists must have an entry in the role map (role_map_invalid), so a setup can
--     no longer contain a role that judge_issue_pass would refuse.
-- Nothing is stored differently and no grants change: both are `create or replace` of the functions in 20261228105000.
-- A setup saved earlier is unchanged (it is only checked when saved again, and only before the first pass is issued).
--
-- rollback: restore the two functions as 20261228105000 defined them (this is that text, run as is):
--   create or replace function app.judge_definition_problems(def jsonb)
--   returns jsonb
--   language plpgsql
--   immutable
--   set search_path = ''
--   as $$
--   declare
--     probs jsonb := '[]'::jsonb;
--     ln jsonb;
--     opt jsonb;
--     sec jsonb;
--     seen text[] := '{}';
--     oseen text[];
--     i int := 0;
--     j int;
--     kind text;
--   begin
--     if jsonb_typeof(def) is distinct from 'object' then
--       return jsonb_build_array(jsonb_build_object('code', 'definition_invalid', 'path', ''));
--     end if;
--     if jsonb_typeof(def -> 'key') is distinct from 'string' or char_length(def ->> 'key') not between 1 and 40 then
--       probs := probs || jsonb_build_object('code', 'key_invalid', 'path', 'key');
--     end if;
--     if not coalesce(app.judge_is_whole(def -> 'version') and (def ->> 'version')::numeric >= 1, false) then
--       probs := probs || jsonb_build_object('code', 'version_invalid', 'path', 'version');
--     end if;
--     if def ? 'cups' and not coalesce(app.judge_is_whole(def -> 'cups') and (def ->> 'cups')::numeric between 1 and 3, false) then
--       probs := probs || jsonb_build_object('code', 'cups_invalid', 'path', 'cups');
--     end if;
--     if jsonb_typeof(def -> 'roles') is distinct from 'array' or jsonb_array_length(def -> 'roles') = 0
--        or exists (select 1 from jsonb_array_elements(def -> 'roles') r
--                    where jsonb_typeof(r) is distinct from 'string' or char_length(r #>> '{}') not between 1 and 40) then
--       probs := probs || jsonb_build_object('code', 'roles_invalid', 'path', 'roles');
--     end if;
--     if def ? 'weight' and (def -> 'weight') is distinct from '1'::jsonb then
--       probs := probs || jsonb_build_object('code', 'weight_unsupported', 'path', 'weight');
--     end if;
--     if jsonb_typeof(def -> 'sections') = 'array' then
--       for sec in select * from jsonb_array_elements(def -> 'sections') loop
--         if jsonb_typeof(sec) = 'object' and sec ? 'weight' and (sec -> 'weight') is distinct from '1'::jsonb then
--           probs := probs || jsonb_build_object('code', 'weight_unsupported', 'path', 'sections');
--         end if;
--       end loop;
--     end if;
--     if jsonb_typeof(def -> 'lines') is distinct from 'array' or jsonb_array_length(def -> 'lines') not between 1 and 60 then
--       return probs || jsonb_build_object('code', 'lines_invalid', 'path', 'lines');
--     end if;
--     for ln in select * from jsonb_array_elements(def -> 'lines') loop
--       i := i + 1;
--       if jsonb_typeof(ln) is distinct from 'object' then
--         probs := probs || jsonb_build_object('code', 'line_invalid', 'path', 'lines.' || i);
--         continue;
--       end if;
--       if jsonb_typeof(ln -> 'key') is distinct from 'string' or char_length(ln ->> 'key') not between 1 and 40 then
--         probs := probs || jsonb_build_object('code', 'line_key_invalid', 'path', 'lines.' || i);
--       elsif (ln ->> 'key') = any (seen) then
--         probs := probs || jsonb_build_object('code', 'line_key_duplicate', 'path', 'lines.' || i);
--       else
--         seen := seen || (ln ->> 'key');
--       end if;
--       if jsonb_typeof(ln -> 'label') is distinct from 'string' or char_length(ln ->> 'label') not between 1 and 120 then
--         probs := probs || jsonb_build_object('code', 'line_label_invalid', 'path', 'lines.' || i);
--       end if;
--       if ln ? 'required' and jsonb_typeof(ln -> 'required') is distinct from 'boolean' then
--         probs := probs || jsonb_build_object('code', 'line_required_invalid', 'path', 'lines.' || i);
--       end if;
--       if ln ? 'weight' and (ln -> 'weight') is distinct from '1'::jsonb then
--         probs := probs || jsonb_build_object('code', 'weight_unsupported', 'path', 'lines.' || i);
--       end if;
--       kind := ln ->> 'kind';
--       if jsonb_typeof(ln -> 'kind') is distinct from 'string' or kind not in ('points', 'choice', 'flag', 'note') then
--         probs := probs || jsonb_build_object('code', 'line_kind_invalid', 'path', 'lines.' || i);
--       elsif kind = 'points' then
--         if not (coalesce(app.judge_is_whole(ln -> 'min'), false) and coalesce(app.judge_is_whole(ln -> 'max'), false)
--                 and coalesce(app.judge_is_whole(ln -> 'step'), false))
--            or (ln ->> 'max')::numeric <= (ln ->> 'min')::numeric or (ln ->> 'step')::numeric < 1 then
--           probs := probs || jsonb_build_object('code', 'points_range_invalid', 'path', 'lines.' || i);
--         end if;
--       elsif kind = 'choice' then
--         if jsonb_typeof(ln -> 'options') is distinct from 'array' or jsonb_array_length(ln -> 'options') < 2
--            or jsonb_array_length(ln -> 'options') > 20 then
--           probs := probs || jsonb_build_object('code', 'choice_options_invalid', 'path', 'lines.' || i);
--         else
--           oseen := '{}';
--           for opt in select * from jsonb_array_elements(ln -> 'options') loop
--             if jsonb_typeof(opt) is distinct from 'object' or jsonb_typeof(opt -> 'key') is distinct from 'string'
--                or char_length(opt ->> 'key') not between 1 and 40 or not coalesce(app.judge_is_whole(opt -> 'points'), false)
--                or (opt ->> 'key') = any (oseen) then
--               probs := probs || jsonb_build_object('code', 'choice_option_invalid', 'path', 'lines.' || i);
--               exit;
--             end if;
--             oseen := oseen || (opt ->> 'key');
--           end loop;
--         end if;
--       elsif kind = 'flag' then
--         if not coalesce(app.judge_is_whole(ln -> 'points_if_yes'), false) then
--           probs := probs || jsonb_build_object('code', 'flag_points_invalid', 'path', 'lines.' || i);
--         end if;
--       elsif kind = 'note' then
--         if not coalesce(app.judge_is_whole(ln -> 'max_length') and (ln ->> 'max_length')::numeric between 1 and 500, false) then
--           probs := probs || jsonb_build_object('code', 'note_length_invalid', 'path', 'lines.' || i);
--         end if;
--       end if;
--     end loop;
--     return probs;
--   end;
--   $$;
--
--   create or replace function public.judge_config_save(
--     p_org_id uuid, p_operation_id uuid, p_event_id uuid, p_definitions jsonb, p_role_map jsonb, p_pin_required boolean, p_pass_hours integer
--   )
--   returns jsonb
--   language plpgsql
--   volatile
--   security definer
--   set search_path = ''
--   as $$
--   declare
--     d jsonb;
--     v_probs jsonb;
--     v_keys text[] := '{}';
--     r record;
--   begin
--     perform app.judge_guard('judge_config_save', p_org_id, p_event_id);
--     perform pg_advisory_xact_lock(hashtext('judge:' || p_event_id::text));
--     if exists (select 1 from public.processed_operations where id = p_operation_id) then
--       return jsonb_build_object('ok', true);
--     end if;
--     if exists (select 1 from app.judge_passes p where p.event_id = p_event_id and p.status <> 'revoked') then
--       raise exception 'judge_config_save: passes are already issued, so the setup is locked' using errcode = 'P0001', hint = 'config_locked';
--     end if;
--     if jsonb_typeof(p_definitions) is distinct from 'array' or jsonb_array_length(p_definitions) not between 1 and 12
--        or jsonb_typeof(p_role_map) is distinct from 'object' or p_pass_hours is null or p_pass_hours not between 1 and 168 then
--       raise exception 'judge_config_save: the setup is not valid' using errcode = '22023', hint = 'config_invalid';
--     end if;
--     for d in select * from jsonb_array_elements(p_definitions) loop
--       v_probs := app.judge_definition_problems(d);
--       if jsonb_array_length(v_probs) > 0 then
--         raise exception 'judge_config_save: a sheet definition is not valid' using errcode = '22023', hint = 'definition_invalid', detail = v_probs::text;
--       end if;
--       if (d ->> 'key') = any (v_keys) then
--         raise exception 'judge_config_save: two sheet definitions share a key' using errcode = '22023', hint = 'definition_invalid';
--       end if;
--       v_keys := v_keys || (d ->> 'key');
--     end loop;
--     -- every role maps to exactly one known definition, and that definition lists the role
--     for r in select key as role, value from jsonb_each(p_role_map) loop
--       if jsonb_typeof(r.value) is distinct from 'string' or not (r.value #>> '{}') = any (v_keys)
--          or not exists (select 1 from jsonb_array_elements(p_definitions) x
--                          where x ->> 'key' = r.value #>> '{}' and (x -> 'roles') ? r.role) then
--         raise exception 'judge_config_save: a role has no matching sheet' using errcode = '22023', hint = 'role_map_invalid';
--       end if;
--     end loop;
--     insert into app.judge_event_config (event_id, org_id, definitions, role_map, pin_required, pass_hours_after_end)
--     values (p_event_id, p_org_id, p_definitions, p_role_map, coalesce(p_pin_required, false), p_pass_hours)
--     on conflict (event_id) do update
--        set definitions = excluded.definitions, role_map = excluded.role_map, pin_required = excluded.pin_required,
--            pass_hours_after_end = excluded.pass_hours_after_end, updated_at = now();
--     insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'judge_config_save');
--     perform app.judge_audit_add(p_org_id, p_event_id, null, null, 'config.save', jsonb_build_object('definitions', v_keys));
--     return jsonb_build_object('ok', true);
--   end;
--   $$;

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
          -- weights are reserved (owner, 18 Dec): an option may carry `weight` only as 1
          if jsonb_typeof(opt) = 'object' and opt ? 'weight' and (opt -> 'weight') is distinct from '1'::jsonb then
            probs := probs || jsonb_build_object('code', 'weight_unsupported', 'path', 'lines.' || i);
            continue;
          end if;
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
  -- and every role a sheet lists has a map entry, or that role could never be given a pass (judge_issue_pass would refuse it)
  if exists (select 1 from jsonb_array_elements(p_definitions) x, jsonb_array_elements_text(x -> 'roles') rl
              where not (p_role_map ? rl)) then
    raise exception 'judge_config_save: a role listed on a sheet has no entry in the role map' using errcode = '22023', hint = 'role_map_invalid';
  end if;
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
