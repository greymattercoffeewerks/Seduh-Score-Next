-- Seduh Score Next - Liga Seduh: note down what each brewer chose to bring to a match.
--
-- Liga is no-holds-barred: any brewer, any filter, never assigned or limited, and it can change every match (a V60 in round 1,
-- an AeroPress in round 2). So there is no event-level list to set up. The Stage Manager types, per brewer per match, what was
-- brought: the brewer type (liga_seats.device, free text since 20270115110000) and the filter (new: filter_name, free text).
-- Both optional, trimmed, 1 to 40 characters; a blank clears it. It is a note: it never changes a vote, a point or a table.
--
-- liga_set_device (one device per brewer per match, which had to be on the event's list) is replaced by liga_set_brought, and
-- needs no list. The plan key stays liga_devices (Per-event and Annual), enforced by the door as before, shipped dark like the
-- other plan keys. liga_settings.devices_enabled / devices stay in the table, unused (dropping a column is a separate, later
-- change). Nothing called liga_set_device: no screen was ever built for it.
--
-- Same guard as every Liga door: app.liga_guard_match answers one "event not found" for a non-member, a wrong organisation, a
-- non-Liga event or a missing match; SECURITY DEFINER with search_path ''; one advisory lock per event; replay-safe through
-- processed_operations. Allowed on a confirmed match too (it is a note, not a score), and on a Final.
--
-- rollback:
--   drop function if exists public.liga_set_brought(uuid, uuid, uuid, uuid, text, text);
--   alter table public.liga_seats drop constraint if exists liga_seats_filter_valid;
--   alter table public.liga_seats drop column if exists filter_name;
--   create or replace function public.liga_set_device(
--     p_operation_id uuid, p_org_id uuid, p_match_id uuid, p_entry_id uuid, p_device text
--   )
--   returns void
--   language plpgsql
--   security definer
--   set search_path = ''
--   as $fn$
--   declare
--     v_event uuid;
--     v_set   public.liga_settings;
--   begin
--     v_event := app.liga_guard_match('liga_set_device', p_org_id, p_match_id);
--     perform pg_advisory_xact_lock(hashtext('liga:' || v_event::text));
--     if exists (select 1 from public.processed_operations where id = p_operation_id) then
--       return;
--     end if;
--     select * into v_set from public.liga_settings s where s.event_id = v_event;
--     if not found or not v_set.devices_enabled then
--       raise exception 'liga_set_device: this event does not track devices' using hint = 'liga_devices_off';
--     end if;
--     if not app.has_entitlement(p_org_id, 'liga_devices', v_event) then
--       raise exception 'entitlement_required' using errcode = '42501', hint = 'entitlement_required', detail = 'liga_devices';
--     end if;
--     if p_device is not null and p_device <> all (v_set.devices) then
--       raise exception 'liga_set_device: the device is not on the event''s list' using hint = 'liga_device_invalid';
--     end if;
--     if not exists (select 1 from public.liga_seats s where s.match_id = p_match_id and s.entry_id = p_entry_id) then
--       raise exception 'liga_set_device: the brewer is not in this match' using hint = 'liga_seat_invalid';
--     end if;
--     update public.liga_seats s set device = p_device where s.match_id = p_match_id and s.entry_id = p_entry_id;
--     insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'liga_set_device');
--   end;
--   $fn$;
--   revoke all on function public.liga_set_device(uuid, uuid, uuid, uuid, text) from public, anon;
--   grant execute on function public.liga_set_device(uuid, uuid, uuid, uuid, text) to authenticated;
--   create or replace function public.liga_save_settings(
--     p_org_id uuid, p_event_id uuid, p_rounds int, p_devices_enabled boolean, p_devices text[], p_operation_id uuid default null
--   )
--   returns void
--   language plpgsql
--   security definer
--   set search_path = ''
--   as $fn2$
--   declare
--     v_old     public.liga_settings;
--     v_devices text[] := coalesce(p_devices, '{}');
--     v_enabled boolean := coalesce(p_devices_enabled, false);
--   begin
--     perform app.liga_guard('liga_save_settings', p_org_id, p_event_id);
--     perform pg_advisory_xact_lock(hashtext('liga:' || p_event_id::text));
--     if p_operation_id is not null and exists (select 1 from public.processed_operations where id = p_operation_id) then
--       return;
--     end if;
--
--     if p_rounds is null or p_rounds not between 1 and 15 then
--       raise exception 'liga_save_settings: rounds must be between 1 and 15' using hint = 'liga_rounds_invalid';
--     end if;
--     if not app.liga_names_ok(v_devices, 12, 40) then
--       raise exception 'liga_save_settings: the device list is not valid' using hint = 'liga_devices_invalid';
--     end if;
--     if v_enabled and cardinality(v_devices) = 0 then
--       raise exception 'liga_save_settings: list at least one device' using hint = 'liga_devices_invalid';
--     end if;
--     if v_enabled and not app.has_entitlement(p_org_id, 'liga_devices', p_event_id) then
--       raise exception 'entitlement_required' using errcode = '42501', hint = 'entitlement_required', detail = 'liga_devices';
--     end if;
--     if not v_enabled then
--       v_devices := '{}';
--     end if;
--
--     select * into v_old from public.liga_settings s where s.event_id = p_event_id;
--     if found and p_rounds <> v_old.rounds then
--       if exists (select 1 from public.liga_matches m where m.event_id = p_event_id and m.is_final) then
--         raise exception 'liga_save_settings: the Final has started' using hint = 'final_started';
--       end if;
--       if exists (select 1 from public.liga_matches m where m.event_id = p_event_id and m.confirmed_at is not null) then
--         if p_rounds > v_old.rounds then
--           raise exception 'liga_save_settings: scoring has started, rounds can only be reduced'
--             using errcode = '23001', hint = 'liga_setup_locked';
--         end if;
--         if exists (select 1 from public.liga_matches m
--                     where m.event_id = p_event_id and m.round > p_rounds and m.confirmed_at is not null) then
--           raise exception 'liga_save_settings: a round that has been played cannot be dropped' using hint = 'liga_round_played';
--         end if;
--       end if;
--       if p_rounds < v_old.rounds then
--         delete from public.liga_matches m where m.event_id = p_event_id and m.round > p_rounds and not m.is_final;
--       end if;
--     end if;
--
--     insert into public.liga_settings (event_id, rounds, devices_enabled, devices)
--     values (p_event_id, p_rounds, v_enabled, v_devices)
--     on conflict (event_id) do update
--       set rounds = excluded.rounds, devices_enabled = excluded.devices_enabled, devices = excluded.devices;
--
--     -- a device that is no longer offered is taken off the seats that carried it
--     update public.liga_seats s set device = null
--      where s.event_id = p_event_id and s.device is not null and s.device <> all (v_devices);
--     if p_operation_id is not null then
--       insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'liga_save_settings');
--     end if;
--   end;
--   $fn2$;
--   revoke all on function public.liga_save_settings(uuid, uuid, int, boolean, text[], uuid) from public, anon;
--   grant execute on function public.liga_save_settings(uuid, uuid, int, boolean, text[], uuid) to authenticated;

alter table public.liga_seats add column filter_name text;
alter table public.liga_seats add constraint liga_seats_filter_valid
  check (filter_name is null or (filter_name = btrim(filter_name) and length(filter_name) between 1 and 40));

create or replace function public.liga_set_brought(
  p_operation_id uuid, p_org_id uuid, p_match_id uuid, p_entry_id uuid, p_brewer text, p_filter text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event  uuid;
  v_brewer text := nullif(btrim(coalesce(p_brewer, '')), '');
  v_filter text := nullif(btrim(coalesce(p_filter, '')), '');
begin
  v_event := app.liga_guard_match('liga_set_brought', p_org_id, p_match_id);
  perform pg_advisory_xact_lock(hashtext('liga:' || v_event::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    return;
  end if;
  if not app.has_entitlement(p_org_id, 'liga_devices', v_event) then
    raise exception 'entitlement_required' using errcode = '42501', hint = 'entitlement_required', detail = 'liga_devices';
  end if;
  if length(coalesce(v_brewer, '')) > 40 or length(coalesce(v_filter, '')) > 40 then
    raise exception 'liga_set_brought: keep each to 40 characters or fewer' using hint = 'liga_brought_invalid';
  end if;
  if not exists (select 1 from public.liga_seats s where s.match_id = p_match_id and s.entry_id = p_entry_id) then
    raise exception 'liga_set_brought: the brewer is not in this match' using hint = 'liga_seat_invalid';
  end if;
  update public.liga_seats s
     set device = v_brewer, filter_name = v_filter
   where s.match_id = p_match_id and s.entry_id = p_entry_id;
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'liga_set_brought');
end;
$$;
revoke all on function public.liga_set_brought(uuid, uuid, uuid, uuid, text, text) from public, anon;
grant execute on function public.liga_set_brought(uuid, uuid, uuid, uuid, text, text) to authenticated;

drop function public.liga_set_device(uuid, uuid, uuid, uuid, text);

-- liga_save_settings used to null every seat's device that was not on the event's list (a list this change no longer uses:
-- with devices off the list is empty, so EVERY brewer-type note would have been wiped by any settings save). The note is
-- free text now, so the cleanup goes; everything else in the function is unchanged.
create or replace function public.liga_save_settings(
  p_org_id uuid, p_event_id uuid, p_rounds int, p_devices_enabled boolean, p_devices text[], p_operation_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old     public.liga_settings;
  v_devices text[] := coalesce(p_devices, '{}');
  v_enabled boolean := coalesce(p_devices_enabled, false);
begin
  perform app.liga_guard('liga_save_settings', p_org_id, p_event_id);
  perform pg_advisory_xact_lock(hashtext('liga:' || p_event_id::text));
  if p_operation_id is not null and exists (select 1 from public.processed_operations where id = p_operation_id) then
    return;
  end if;

  if p_rounds is null or p_rounds not between 1 and 15 then
    raise exception 'liga_save_settings: rounds must be between 1 and 15' using hint = 'liga_rounds_invalid';
  end if;
  if not app.liga_names_ok(v_devices, 12, 40) then
    raise exception 'liga_save_settings: the device list is not valid' using hint = 'liga_devices_invalid';
  end if;
  if v_enabled and cardinality(v_devices) = 0 then
    raise exception 'liga_save_settings: list at least one device' using hint = 'liga_devices_invalid';
  end if;
  if v_enabled and not app.has_entitlement(p_org_id, 'liga_devices', p_event_id) then
    raise exception 'entitlement_required' using errcode = '42501', hint = 'entitlement_required', detail = 'liga_devices';
  end if;
  if not v_enabled then
    v_devices := '{}';
  end if;

  select * into v_old from public.liga_settings s where s.event_id = p_event_id;
  if found and p_rounds <> v_old.rounds then
    if exists (select 1 from public.liga_matches m where m.event_id = p_event_id and m.is_final) then
      raise exception 'liga_save_settings: the Final has started' using hint = 'final_started';
    end if;
    if exists (select 1 from public.liga_matches m where m.event_id = p_event_id and m.confirmed_at is not null) then
      if p_rounds > v_old.rounds then
        raise exception 'liga_save_settings: scoring has started, rounds can only be reduced'
          using errcode = '23001', hint = 'liga_setup_locked';
      end if;
      if exists (select 1 from public.liga_matches m
                  where m.event_id = p_event_id and m.round > p_rounds and m.confirmed_at is not null) then
        raise exception 'liga_save_settings: a round that has been played cannot be dropped' using hint = 'liga_round_played';
      end if;
    end if;
    if p_rounds < v_old.rounds then
      delete from public.liga_matches m where m.event_id = p_event_id and m.round > p_rounds and not m.is_final;
    end if;
  end if;

  insert into public.liga_settings (event_id, rounds, devices_enabled, devices)
  values (p_event_id, p_rounds, v_enabled, v_devices)
  on conflict (event_id) do update
    set rounds = excluded.rounds, devices_enabled = excluded.devices_enabled, devices = excluded.devices;

  if p_operation_id is not null then
    insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'liga_save_settings');
  end if;
end;
$$;
revoke all on function public.liga_save_settings(uuid, uuid, int, boolean, text[], uuid) from public, anon;
grant execute on function public.liga_save_settings(uuid, uuid, int, boolean, text[], uuid) to authenticated;
