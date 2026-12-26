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
