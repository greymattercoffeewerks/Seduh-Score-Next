-- Seduh Score Next - Liga Seduh stage 2.1: plan keys, and the Liga branch of the participant cap
--
-- Liga Seduh declares its keys in its first database commit (the catalog contract test fails otherwise):
--   * liga_participants (cap): Community 8, Per-event and Annual unlimited. The unit is the active (non-withdrawn)
--     event_entries row of a Liga Seduh event, counted exactly like Cup Taster's and Throwdown's. (8 brewers is at most
--     three rounds, so the free tier can still play a full league day.)
--   * liga_devices (flag): the optional per-event list of brewing devices and the one dropdown per brewer per match.
--     Minimum tier Per-event (owner decision 2026-12-22): Per-event and Annual.
-- Both are seeded UNENFORCED like every key (every key starts off; flipping one is the operator's, by hand), so nothing
-- is refused until it is switched on. The format itself stays hidden from organisers until results publishing exists.
--
-- app.check_event_entry_cap is REPLACED: the format -> key map gains 'liga_seduh'. Everything else about the function is
-- unchanged (it still opens with refuse_non_member and still fails closed: an unknown format is capped as Cup Taster).
--
-- rollback (runnable; run the whole block in one transaction. It restores the Throwdown-era function body, which is what
-- the cloud held before this migration):
--   delete from app.entitlement_caps where key = 'liga_participants';
--   -- first delete any row that references either key (an override or a grant of it), or the next line fails on its foreign key
--   delete from app.entitlement_keys where key in ('liga_participants', 'liga_devices');
--   create or replace function app.check_event_entry_cap()
--   returns trigger
--   language plpgsql
--   security definer
--   set search_path = ''
--   as $$
--   declare
--     v_org    uuid;
--     v_format text;
--     v_key    text;
--     v_limit  int;
--   begin
--     v_org := app.org_id_for_event_internal(new.event_id);
--     perform app.refuse_non_member(v_org, 'event_entries');
--
--     -- only an insert of an active entry, or a reinstate (withdrawn true to false), adds a participant
--     if new.withdrawn then
--       return new;
--     end if;
--     if tg_op = 'UPDATE' and not old.withdrawn then
--       return new;
--     end if;
--     if not app.entitlement_api_caller() then
--       return new;
--     end if;
--
--     select e.format into v_format from public.events e where e.id = new.event_id;
--     -- Fails closed: btc is exempt (its screens do not use event_entries), throwdown has its own key, and anything else
--     -- (a typo, another case, a format that has not yet declared its own key) is capped as Cup Taster.
--     v_key := case
--       when v_format = 'btc' then null
--       when v_format = 'throwdown' then 'throwdown_participants'
--       else 'cup_taster_participants'
--     end;
--     if v_key is null then
--       return new;
--     end if;
--
--     -- the roster can be open on several devices: count and decide under one lock per event
--     perform pg_advisory_xact_lock(hashtext('entitlement_cap:' || new.event_id::text));
--
--     v_limit := app.entitlement_limit(v_org, v_key, new.event_id);
--     if v_limit is null then
--       return new;
--     end if;
--     if (select count(*) from public.event_entries x
--          where x.event_id = new.event_id and not x.withdrawn and x.id <> new.id) >= v_limit then
--       raise exception 'entitlement_cap_reached'
--         using errcode = '42501', hint = 'entitlement_cap_reached', detail = v_key;
--     end if;
--     return new;
--   end;
--   $$;
--   revoke all on function app.check_event_entry_cap() from public, anon, authenticated, service_role;

do $seed$
declare
  v_add jsonb := $catalog_add$
{
  "keys": [
    {
      "key": "liga_participants",
      "kind": "cap",
      "min_tier": null,
      "window_bound": true,
      "note": "Active (non-withdrawn) brewers per Liga Seduh event. Community 8; Per-event and Annual unlimited.",
      "caps": {
        "community": 8,
        "per_event": null,
        "annual": null
      }
    },
    {
      "key": "liga_devices",
      "kind": "flag",
      "min_tier": "per_event",
      "window_bound": true,
      "note": "Liga Seduh brewing devices: an optional per-event device list and one device per brewer per match. Per-event and Annual."
    }
  ]
}
$catalog_add$::jsonb;
  k jsonb;
  t record;
begin
  for k in select * from jsonb_array_elements(v_add -> 'keys') loop
    insert into app.entitlement_keys (key, kind, min_tier, enforced, window_bound, note)
    values (k ->> 'key', k ->> 'kind', k ->> 'min_tier', false, coalesce((k ->> 'window_bound')::boolean, true), k ->> 'note');
    if k ->> 'kind' = 'cap' then
      for t in select tier from app.entitlement_tiers loop
        if not ((k -> 'caps') ? t.tier) then
          raise exception 'catalog: cap key % has no entry for tier %', k ->> 'key', t.tier;
        end if;
        insert into app.entitlement_caps (key, tier, cap_limit)
        values (k ->> 'key', t.tier, (k -> 'caps' ->> t.tier)::int);
      end loop;
    end if;
  end loop;
end
$seed$;

create or replace function app.check_event_entry_cap()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org    uuid;
  v_format text;
  v_key    text;
  v_limit  int;
begin
  v_org := app.org_id_for_event_internal(new.event_id);
  perform app.refuse_non_member(v_org, 'event_entries');

  -- only an insert of an active entry, or a reinstate (withdrawn true to false), adds a participant
  if new.withdrawn then
    return new;
  end if;
  if tg_op = 'UPDATE' and not old.withdrawn then
    return new;
  end if;
  if not app.entitlement_api_caller() then
    return new;
  end if;

  select e.format into v_format from public.events e where e.id = new.event_id;
  -- Fails closed: btc is exempt (its screens do not use event_entries), throwdown and liga_seduh have their own keys, and
  -- anything else (a typo, another case, a format that has not yet declared its own key) is capped as Cup Taster.
  v_key := case
    when v_format = 'btc' then null
    when v_format = 'throwdown' then 'throwdown_participants'
    when v_format = 'liga_seduh' then 'liga_participants'
    else 'cup_taster_participants'
  end;
  if v_key is null then
    return new;
  end if;

  -- the roster can be open on several devices: count and decide under one lock per event
  perform pg_advisory_xact_lock(hashtext('entitlement_cap:' || new.event_id::text));

  v_limit := app.entitlement_limit(v_org, v_key, new.event_id);
  if v_limit is null then
    return new;
  end if;
  if (select count(*) from public.event_entries x
       where x.event_id = new.event_id and not x.withdrawn and x.id <> new.id) >= v_limit then
    raise exception 'entitlement_cap_reached'
      using errcode = '42501', hint = 'entitlement_cap_reached', detail = v_key;
  end if;
  return new;
end;
$$;
revoke all on function app.check_event_entry_cap() from public, anon, authenticated, service_role;
