-- Seduh Score Next · Admin World W3: the activity columns of the Organisations table (#/orgs)
--
-- Spec: Handoffs and Specs/WORLD-CONSOLE-SPEC-DRAFT.md 7.2 and 8.1 (local, not in git). COUNTS AND FLAGS ONLY: no name of an event,
-- a person or an entry, no phone, no email (D-A4).
--
--   * public.admin_org_activity() -> jsonb: one row per organisation of { org_id, last_active_at, live_now, people_count, all_test }.
--       last_active_at  the latest change to any of its events (null when it has none)
--       live_now        a real (not test) event that is running and not ended
--       people_count    how many people are on its roster (a number, never who)
--       all_test        it has events and every one is a test event
--
-- STABLE (writes nothing, so no audit row), SECURITY DEFINER with search_path pinned, opens with app.require_platform_admin(),
-- revoked from every API role and granted to authenticated only.
--
-- rollback:
--   drop function if exists public.admin_org_activity();

create or replace function public.admin_org_activity()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'org_id', o.id,
             'last_active_at', (select max(e.updated_at) from public.events e where e.org_id = o.id),
             'live_now', exists (select 1 from public.events e
                                  where e.org_id = o.id and e.status = 'running' and e.ended_at is null and not e.is_test),
             'people_count', (select count(*)::int from public.people p where p.org_id = o.id),
             'all_test', (exists (select 1 from public.events e where e.org_id = o.id)
                          and not exists (select 1 from public.events e where e.org_id = o.id and not e.is_test)))
           order by o.created_at desc, o.id)
      from public.orgs o), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_org_activity() from public, anon, authenticated, service_role;
grant execute on function public.admin_org_activity() to authenticated;
