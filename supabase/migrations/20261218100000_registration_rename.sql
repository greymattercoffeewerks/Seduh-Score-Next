-- Competitor registration: the organiser renames a registration (the team name for BTC, the person's name otherwise).
-- Why: a BTC team name that clashes with a team already on the roster is refused at seeding (registration_roster_taken)
-- and, until now, the organiser had no way to fix the name. This is one organiser-only SECURITY DEFINER function,
-- public.rename_registration(p_org_id, p_registration_id, p_name), behind the same guard as the other organiser
-- functions (app.registration_guard: a member of the event's organisation, event not window-locked; a non-member gets
-- the one 42501). Only a registration NOT yet on the roster can be renamed (the roster row keeps its own name, which
-- the organiser edits there). For a team format (btc) the new name must not clash, case-insensitively, with a team
-- already in the event or with another registration's team name (hint registration_name_taken). The registration's
-- reference, email and members are untouched, and the confirmation email already sent is not re-sent.
-- No table or policy changes; add to the cross-organisation RPC matrix (041).
--
-- rollback:
--   drop function if exists public.rename_registration(uuid, uuid, text);

create or replace function public.rename_registration(p_org_id uuid, p_registration_id uuid, p_name text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r public.event_registrations;
  v_format text;
  v_key text;
  v_name text := app.registration_trim(p_name);
begin
  select * into r from public.event_registrations where id = p_registration_id for update;
  perform app.registration_guard('rename_registration', p_org_id, r.event_id);
  if v_name is null or v_name = '' or char_length(v_name) > 200 then
    raise exception 'rename_registration: the name must be 1 to 200 characters'
      using errcode = '22023', hint = 'registration_invalid';
  end if;
  if r.on_roster_at is not null then
    raise exception 'rename_registration: this registration is already on the roster'
      using errcode = 'P0001', hint = 'registration_on_roster';
  end if;
  select e.format into v_format from public.events e where e.id = r.event_id;
  v_key := case when v_format = 'btc' then 'teamName' else 'name' end;
  if v_key = 'teamName' then
    if exists (select 1 from public.btc_teams t where t.event_id = r.event_id and lower(t.name) = lower(v_name))
       or exists (select 1 from public.event_registrations o
                   where o.event_id = r.event_id and o.id <> r.id
                     and lower(app.registration_trim(o.contact ->> 'teamName')) = lower(v_name)) then
      raise exception 'rename_registration: that team name is taken'
        using errcode = 'P0001', hint = 'registration_name_taken';
    end if;
  end if;
  update public.event_registrations
     set contact = jsonb_set(contact, array[v_key], to_jsonb(v_name))
   where id = r.id;
end;
$$;
revoke all on function public.rename_registration(uuid, uuid, text) from public, anon;
grant execute on function public.rename_registration(uuid, uuid, text) to authenticated;
