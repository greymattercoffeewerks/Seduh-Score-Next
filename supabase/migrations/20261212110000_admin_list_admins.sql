-- Seduh Score Next · Admin World W6: who the platform admins are (#/admins; spec WORLD-CONSOLE-SPEC-DRAFT.md 7.7 and 8.1, local only)
--
--   * public.admin_list_admins()  jsonb array, one object per row of app.platform_admins, ordered by email:
--       email               the login's email (platform metadata, not participant data)
--       is_caller           true for the admin asking
--       factor_enrolled_at  when the OLDEST verified authenticator (TOTP) factor was enrolled, null when there is none
--       login_active        false when the login is deleted or banned now (the same test app.is_platform_admin applies)
--
-- READ ONLY. Adding or removing an admin stays owner SQL (docs/runbooks/admin-console.md); nothing here writes. Opens with
-- app.require_platform_admin(), STABLE (no audit row), SECURITY DEFINER with search_path pinned, revoked from every API role and
-- granted to authenticated only. It returns no user id, no factor id or secret, no session and no organisation.
--
-- rollback:
--   drop function if exists public.admin_list_admins();

create or replace function public.admin_list_admins()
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
             'email', u.email::text,
             'is_caller', a.user_id = auth.uid(),
             'factor_enrolled_at', (select min(f.created_at)
                                      from auth.mfa_factors f
                                     where f.user_id = a.user_id and f.factor_type = 'totp' and f.status = 'verified'),
             'login_active', u.deleted_at is null and (u.banned_until is null or u.banned_until <= now()))
           order by lower(u.email::text), a.user_id)
      from app.platform_admins a
      join auth.users u on u.id = a.user_id), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_list_admins() from public, anon, authenticated, service_role;
grant execute on function public.admin_list_admins() to authenticated;
