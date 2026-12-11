-- 20261219100000_branding_can_promote.sql
-- Organiser branding BR-C1: the one question the branding-promote Edge Function asks before it reads an upload. The same
-- rules as the writers (20261215100000): a logo is the OWNER's, and needs branding in the plan for the organisation or
-- any one of its events; a banner is any member's, for one of the organisation's own events that is not closed and whose
-- plan includes branding. One answer, false, for every refusal.
--
-- rollback:
--   drop function if exists public.branding_can_promote(uuid, text, uuid);

create function public.branding_can_promote(p_org_id uuid, p_kind text, p_event_id uuid default null)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_kind = 'logo' then
    if not coalesce(app.is_org_owner(p_org_id), false) then
      return false;
    end if;
    return app.has_entitlement(p_org_id, 'audience_branding')
        or exists (select 1 from public.events e
                    where e.org_id = p_org_id and app.has_entitlement(p_org_id, 'audience_branding', e.id));
  end if;
  if p_kind is distinct from 'banner_landscape' and p_kind is distinct from 'banner_portrait' then
    return false;
  end if;
  if not coalesce(app.is_org_member(p_org_id), false) then
    return false;
  end if;
  if p_event_id is null or p_org_id is distinct from app.org_id_for_event_internal(p_event_id)
     or app.event_window_locked(p_event_id) then
    return false;
  end if;
  return app.has_entitlement(p_org_id, 'audience_branding', p_event_id);
end;
$$;
revoke all on function public.branding_can_promote(uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.branding_can_promote(uuid, text, uuid) to authenticated;
