-- Phase 2. No enforcement switch, grant, tier rank or window changes.
update app.entitlement_keys set min_tier = 'per_event' where key = 'cup_taster_analytics';

-- save_registration_settings uses INSERT ON CONFLICT UPDATE. AFTER sees the actual
-- transition under the row lock, including when two first saves race. A refusal
-- rolls back the save. No gate on reading the form or submitting a registration.
create function app.check_registration_page()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid := app.org_id_for_event_internal(new.event_id);
  v_allowed boolean;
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

  -- Fail open only for an unavailable plan lookup. Membership, window
  -- checks, validation and explicit plan refusals must still propagate.
  begin
    v_allowed := app.has_entitlement(v_org, 'registration_page', new.event_id);
  exception when others then
    raise warning 'registration_page lookup unavailable (%)', sqlstate;
    return new;
  end;
  if v_allowed is false then
    raise exception 'entitlement_required'
      using errcode = '42501', hint = 'entitlement_required', detail = 'registration_page';
  end if;
  return new;
end;
$$;
revoke all on function app.check_registration_page() from public, anon, authenticated, service_role;

create trigger trg_check_registration_page
  after insert or update on public.registration_settings
  for each row execute function app.check_registration_page();

-- rollback:
-- drop trigger trg_check_registration_page on public.registration_settings;
-- drop function app.check_registration_page();
-- update app.entitlement_keys set min_tier = 'annual' where key = 'cup_taster_analytics';
