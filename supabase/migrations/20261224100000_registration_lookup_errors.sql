-- Preserve the registration trigger and its existing function privileges.
create or replace function app.check_registration_page()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid := app.org_id_for_event_internal(new.event_id);
  v_allowed boolean;
  v_hint text;
begin
  perform app.refuse_non_member(v_org, 'registration_settings');
  if tg_op = 'UPDATE' then
    -- Closing or editing without opening is allowed. Removing or extending
    -- an elapsed deadline can reopen a form even when is_open stayed true.
    if not new.is_open or (old.is_open and
        (old.closes_at is null or old.closes_at > now() or new.closes_at <= now())) then
      return new;
    end if;
  end if;

  -- Only the missing-key signal from app.has_entitlement permits a save.
  -- Other invalid parameters share SQLSTATE 22023, so check the hint too.
  begin
    v_allowed := app.has_entitlement(v_org, 'registration_page', new.event_id);
  exception when invalid_parameter_value then
    get stacked diagnostics v_hint = pg_exception_hint;
    if v_hint is distinct from 'entitlement_key_unknown' then
      raise;
    end if;
    raise warning 'registration_page catalogue entry missing';
    return new;
  end;
  if v_allowed is not true then
    raise exception 'entitlement_required'
      using errcode = '42501', hint = 'entitlement_required', detail = 'registration_page';
  end if;
  return new;
end;
$$;

-- rollback:
-- create or replace function app.check_registration_page()
-- returns trigger
-- language plpgsql
-- security definer
-- set search_path = ''
-- as $$
-- declare
--   v_org uuid := app.org_id_for_event_internal(new.event_id);
--   v_allowed boolean;
-- begin
--   perform app.refuse_non_member(v_org, 'registration_settings');
--   if tg_op = 'UPDATE' then
--     -- Closing or editing without opening is allowed. Removing or extending
--     -- an elapsed deadline can reopen a form even when is_open stayed true.
--     if not new.is_open or (old.is_open and
--         (old.closes_at is null or old.closes_at > now() or new.closes_at <= now())) then
--       return new;
--     end if;
--   end if;
--
--   -- Fail open only for an unavailable plan lookup. Membership, window
--   -- checks, validation and explicit plan refusals must still propagate.
--   begin
--     v_allowed := app.has_entitlement(v_org, 'registration_page', new.event_id);
--   exception when others then
--     raise warning 'registration_page lookup unavailable (%)', sqlstate;
--     return new;
--   end;
--   if v_allowed is false then
--     raise exception 'entitlement_required'
--       using errcode = '42501', hint = 'entitlement_required', detail = 'registration_page';
--   end if;
--   return new;
-- end;
-- $$;
