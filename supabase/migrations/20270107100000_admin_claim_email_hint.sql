-- Claim approval: tell the operator where the claimant's email shows up, as a HINT only (decided by the owner 2026-12-22).
-- Why: registration and import emails cannot be trusted for claims (an identity is matched by an unverified phone number, so
-- anyone can register with a victim's phone and their own email). Every claim therefore still waits for the operator; this only
-- helps the operator check faster. The hint never lets a claim skip approval and is not read by claim_seduh_id.
--   public.admin_claim_requests()   + email_hint: 'registration' (the claimant's confirmed login email equals the email of a
--                                   registration, not withdrawn, for an event of the claim's organisation), 'roster' (it equals
--                                   an email on a roster person linked to the identity), or 'none'. Never the email itself.
--
-- rollback: restore admin_claim_requests() as in 20270103100000_seduh_claim_operator_approval.sql:
--   drop function if exists public.admin_claim_requests();
--   (then re-run that file's create function public.admin_claim_requests() block and its revoke/grant lines)

drop function public.admin_claim_requests();

create function public.admin_claim_requests()
returns table (id bigint, display_name text, org_name text, handle text, reason text, requested_at timestamptz, email_hint text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_platform_admin();
  return query
  select q.id, i.display_name, o.name, q.handle, q.reason, q.requested_at,
         case
           when u.email is null then 'none'
           when exists (select 1 from public.event_registrations er join public.events e on e.id = er.event_id
                         where e.org_id = q.org_id and er.withdrawn_at is null and er.email = lower(btrim(u.email))) then 'registration'
           when exists (select 1 from public.people p
                         where p.global_person_id = q.identity_id and lower(btrim(p.email)) = lower(btrim(u.email))) then 'roster'
           else 'none'
         end
    from app.seduh_claim_requests q
    join app.seduh_identities i on i.id = q.identity_id
    join public.orgs o on o.id = q.org_id
    left join auth.users u on u.id = q.user_id and u.email_confirmed_at is not null
   where q.status = 'pending'
   order by q.requested_at, q.id
   limit 100;
end;
$$;
revoke all on function public.admin_claim_requests() from public, anon, authenticated, service_role;
grant execute on function public.admin_claim_requests() to authenticated;
