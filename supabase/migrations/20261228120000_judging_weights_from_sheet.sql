-- Multi-device judging: weights come from the scoresheet (owner decisions, 19 Dec: "not hard-coded"; default 1).
--   * A weight that is not stated is 1. A line, a section, an option, a whole sheet and (new) a role may state one.
--   * judge_weight_ok: a number above 0, at most 1000, with at most 4 decimal places. weight_unsupported goes away; the
--     refusal is weight_invalid (path weight, role_weights, lines.N or sections.N).
--   * New optional sheet fields: role_weights (role key -> weight, keys must be roles of the sheet), max_basis
--     ('raw' or 'weighted', default raw), rounding (whole 0 to 4, decimal places). Refusals max_basis_invalid and rounding_invalid.
--   * A section is {key?, label?, weight?, line_keys: [existing line keys]}; an unknown line is section_line_unknown, a
--     bad shape sections_invalid (no more than 30).
-- Only app.judge_definition_problems changes (create or replace) and one helper is added. No table, grant or door changes.
-- The database stores the definition and refuses nonsense; the weighted total is derived by the pure function, never stored.
-- A setup saved earlier is unchanged (every earlier definition has only weight 1).
--
-- rollback: restore the function as 20261228110000 defined it, then drop the helper (this is that text, run as is):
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
--             -- weights are reserved (owner, 18 Dec): an option may carry `weight` only as 1
--             if jsonb_typeof(opt) = 'object' and opt ? 'weight' and (opt -> 'weight') is distinct from '1'::jsonb then
--               probs := probs || jsonb_build_object('code', 'weight_unsupported', 'path', 'lines.' || i);
--               continue;
--             end if;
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
--   drop function if exists app.judge_weight_ok(jsonb);


create or replace function app.judge_weight_ok(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p) = 'number'
     and (p #>> '{}')::numeric > 0
     and (p #>> '{}')::numeric <= 1000
     and (p #>> '{}')::numeric = round((p #>> '{}')::numeric, 4)
$$;
revoke all on function app.judge_weight_ok(jsonb) from public, anon, authenticated, service_role;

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
  in_sections text[] := '{}';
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
  -- weights are the sheet's own data; an absent weight is 1 (owner, 19 Dec)
  if def ? 'weight' and not app.judge_weight_ok(def -> 'weight') then
    probs := probs || jsonb_build_object('code', 'weight_invalid', 'path', 'weight');
  end if;
  if def ? 'role_weights' then
    if jsonb_typeof(def -> 'role_weights') is distinct from 'object'
       or exists (select 1 from jsonb_each(def -> 'role_weights') w
                   where not app.judge_weight_ok(w.value)
                      or jsonb_typeof(def -> 'roles') is distinct from 'array'
                      or not (def -> 'roles') ? w.key) then
      probs := probs || jsonb_build_object('code', 'weight_invalid', 'path', 'role_weights');
    end if;
  end if;
  if def ? 'max_basis' and (def -> 'max_basis') not in ('"raw"'::jsonb, '"weighted"'::jsonb) then
    probs := probs || jsonb_build_object('code', 'max_basis_invalid', 'path', 'max_basis');
  end if;
  if def ? 'rounding' and not coalesce(app.judge_is_whole(def -> 'rounding') and (def ->> 'rounding')::numeric between 0 and 4, false) then
    probs := probs || jsonb_build_object('code', 'rounding_invalid', 'path', 'rounding');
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
    if ln ? 'weight' and not app.judge_weight_ok(ln -> 'weight') then
      probs := probs || jsonb_build_object('code', 'weight_invalid', 'path', 'lines.' || i);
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
          if jsonb_typeof(opt) = 'object' and opt ? 'weight' and not app.judge_weight_ok(opt -> 'weight') then
            probs := probs || jsonb_build_object('code', 'weight_invalid', 'path', 'lines.' || i);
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
  -- sections: named groups of existing lines, each with an optional weight
  if def ? 'sections' then
    if jsonb_typeof(def -> 'sections') is distinct from 'array' or jsonb_array_length(def -> 'sections') > 30 then
      probs := probs || jsonb_build_object('code', 'sections_invalid', 'path', 'sections');
    else
      j := 0;
      for sec in select * from jsonb_array_elements(def -> 'sections') loop
        j := j + 1;
        if jsonb_typeof(sec) is distinct from 'object' then
          probs := probs || jsonb_build_object('code', 'sections_invalid', 'path', 'sections.' || j);
          continue;
        end if;
        if sec ? 'weight' and not app.judge_weight_ok(sec -> 'weight') then
          probs := probs || jsonb_build_object('code', 'weight_invalid', 'path', 'sections.' || j);
        end if;
        if jsonb_typeof(sec -> 'line_keys') is distinct from 'array' or jsonb_array_length(sec -> 'line_keys') = 0
           or exists (select 1 from jsonb_array_elements(sec -> 'line_keys') k
                       where jsonb_typeof(k) is distinct from 'string' or not (k #>> '{}') = any (seen)) then
          probs := probs || jsonb_build_object('code', 'section_line_unknown', 'path', 'sections.' || j);
        end if;
        -- a line sits in at most one section, once, so a weighted total can never count it twice
        if jsonb_typeof(sec -> 'line_keys') = 'array' then
          if (select count(*) <> count(distinct k #>> '{}') from jsonb_array_elements(sec -> 'line_keys') k)
             or exists (select 1 from jsonb_array_elements(sec -> 'line_keys') k where (k #>> '{}') = any (in_sections)) then
            probs := probs || jsonb_build_object('code', 'section_line_duplicate', 'path', 'sections.' || j);
          end if;
          in_sections := in_sections || array(select k #>> '{}' from jsonb_array_elements(sec -> 'line_keys') k where jsonb_typeof(k) = 'string');
        end if;
      end loop;
    end if;
  end if;
  return probs;
end;
$$;

revoke all on function app.judge_definition_problems(jsonb) from public, anon, authenticated, service_role;
