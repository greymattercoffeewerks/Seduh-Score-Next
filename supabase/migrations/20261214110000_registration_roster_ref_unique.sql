-- Competitor registration: one roster entry belongs to one registration (found in review of the seed-to-roster work).
-- Two BTC registrations with the same team name both seeded to the ONE team (btc_teams is unique by event and name, and
-- createTeam adopts the existing row), and both then showed "On roster". Now mark_registration_on_roster refuses a roster
-- entry another registration already holds (hint registration_roster_taken), and a partial unique index makes the
-- database refuse it even for two organisers seeding at the same moment. A registration that is withdrawn keeps its link
-- (the organiser decides what to do with the entry), so its entry cannot be handed to another registration silently.
--
-- No new table or function: the signature of mark_registration_on_roster is unchanged, so the cross-organisation
-- matrices (040, 041) already cover it.
--
-- rollback (in this order):
--   drop index if exists public.event_registrations_roster_ref_unique;
--   then re-create the previous function body from 20261213100000:
--   create or replace function public.mark_registration_on_roster(p_org_id uuid, p_registration_id uuid, p_roster_ref uuid)
--   returns void
--   language plpgsql
--   volatile
--   security definer
--   set search_path = ''
--   as $$
--   declare
--     r public.event_registrations;
--     s public.registration_settings;
--   begin
--     select * into r from public.event_registrations where id = p_registration_id for update;
--     perform app.registration_guard('mark_registration_on_roster', p_org_id, r.event_id);
--     if r.on_roster_at is not null then
--       if r.roster_ref = p_roster_ref then return; end if;
--       -- moved only when the roster row it named is gone (the organiser deleted and recreated the entry or team)
--       if exists (select 1 from public.event_entries x where x.id = r.roster_ref)
--          or exists (select 1 from public.btc_teams t where t.id = r.roster_ref) then
--         raise exception 'mark_registration_on_roster: this registration is already on the roster'
--           using errcode = 'P0001', hint = 'registration_on_roster';
--       end if;
--     end if;
--     select * into s from public.registration_settings where event_id = r.event_id;
--     if r.withdrawn_at is not null then
--       raise exception 'mark_registration_on_roster: only a ready registration can go on the roster'
--         using errcode = 'P0001', hint = 'registration_not_ready';
--     end if;
--     if r.on_roster_at is null and app.registration_status(r.registered_at, r.fee_received_on, r.withdrawn_at, r.on_roster_at,
--                                s.fee_mode, s.fee_deadline_hours, now()) <> 'ready' then
--       raise exception 'mark_registration_on_roster: only a ready registration can go on the roster'
--         using errcode = 'P0001', hint = 'registration_not_ready';
--     end if;
--     if p_roster_ref is null
--        or not (exists (select 1 from public.event_entries x where x.id = p_roster_ref and x.event_id = r.event_id)
--                or exists (select 1 from public.btc_teams t where t.id = p_roster_ref and t.event_id = r.event_id)) then
--       raise exception 'mark_registration_on_roster: the roster entry is not in this event'
--         using errcode = 'P0001', hint = 'registration_roster_ref';
--     end if;
--     update public.event_registrations set on_roster_at = now(), roster_ref = p_roster_ref where id = p_registration_id;
--   end;
--   $$;
--   revoke all on function public.mark_registration_on_roster(uuid, uuid, uuid) from public, anon;
--   grant execute on function public.mark_registration_on_roster(uuid, uuid, uuid) to authenticated;

create unique index event_registrations_roster_ref_unique on public.event_registrations (roster_ref)
  where roster_ref is not null;

create or replace function public.mark_registration_on_roster(p_org_id uuid, p_registration_id uuid, p_roster_ref uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r public.event_registrations;
  s public.registration_settings;
begin
  select * into r from public.event_registrations where id = p_registration_id for update;
  perform app.registration_guard('mark_registration_on_roster', p_org_id, r.event_id);
  if r.on_roster_at is not null then
    if r.roster_ref = p_roster_ref then return; end if;
    -- moved only when the roster row it named is gone (the organiser deleted and recreated the entry or team)
    if exists (select 1 from public.event_entries x where x.id = r.roster_ref)
       or exists (select 1 from public.btc_teams t where t.id = r.roster_ref) then
      raise exception 'mark_registration_on_roster: this registration is already on the roster'
        using errcode = 'P0001', hint = 'registration_on_roster';
    end if;
  end if;
  select * into s from public.registration_settings where event_id = r.event_id;
  if r.withdrawn_at is not null then
    raise exception 'mark_registration_on_roster: only a ready registration can go on the roster'
      using errcode = 'P0001', hint = 'registration_not_ready';
  end if;
  if r.on_roster_at is null and app.registration_status(r.registered_at, r.fee_received_on, r.withdrawn_at, r.on_roster_at,
                             s.fee_mode, s.fee_deadline_hours, now()) <> 'ready' then
    raise exception 'mark_registration_on_roster: only a ready registration can go on the roster'
      using errcode = 'P0001', hint = 'registration_not_ready';
  end if;
  if p_roster_ref is null
     or not (exists (select 1 from public.event_entries x where x.id = p_roster_ref and x.event_id = r.event_id)
             or exists (select 1 from public.btc_teams t where t.id = p_roster_ref and t.event_id = r.event_id)) then
    raise exception 'mark_registration_on_roster: the roster entry is not in this event'
      using errcode = 'P0001', hint = 'registration_roster_ref';
  end if;
  -- One roster entry or team belongs to ONE registration. Two teams that share a name are the same team to the roster
  -- (btc_teams is unique by event and name), so the second must not silently join the first.
  if exists (select 1 from public.event_registrations o where o.roster_ref = p_roster_ref and o.id <> p_registration_id) then
    raise exception 'mark_registration_on_roster: another registration is already on that roster entry'
      using errcode = 'P0001', hint = 'registration_roster_taken';
  end if;
  begin
    update public.event_registrations set on_roster_at = now(), roster_ref = p_roster_ref where id = p_registration_id;
  exception when unique_violation then
    -- two organisers seeding at once: the index below decides, the loser gets the same answer
    raise exception 'mark_registration_on_roster: another registration is already on that roster entry'
      using errcode = 'P0001', hint = 'registration_roster_taken';
  end;
end;
$$;
revoke all on function public.mark_registration_on_roster(uuid, uuid, uuid) from public, anon;
grant execute on function public.mark_registration_on_roster(uuid, uuid, uuid) to authenticated;
