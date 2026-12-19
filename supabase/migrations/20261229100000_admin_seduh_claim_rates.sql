-- Admin World: the Seduh ID claim rate, per organisation. NUMBERS ONLY.
--
-- public.admin_seduh_claim_rates() returns one row per organisation that has at least one person linked to an ACTIVE Seduh ID:
--   org_id, name (the organisation's own name, as every other admin list shows it), claimed, unclaimed (whole numbers).
-- A person counts once per organisation however many times they appear there. "Claimed" means the identity has an OPEN account
-- (a person who closed their account counts as unclaimed again). Opted-out and merged identities are not counted (an opted-out
-- person asked not to be contacted; a merged identity is counted under the one it was merged into, which merging already
-- repoints). Never a person's name, number, handle, phone or an event: the function reads app.seduh_identities only for status.
--
-- Opens with app.require_platform_admin(), STABLE (no audit row), SECURITY DEFINER with search_path pinned, revoked from every
-- API role and granted to authenticated only.
--
-- rollback:
--   drop function if exists public.admin_seduh_claim_rates();

create function public.admin_seduh_claim_rates()
returns table (org_id uuid, name text, claimed integer, unclaimed integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_platform_admin();
  return query
  select o.id,
         left(o.name, 120),
         (count(*) filter (where c.has_account))::integer,
         (count(*) filter (where not c.has_account))::integer
    from (
      select distinct p.org_id, i.id as identity_id,
             exists (select 1 from app.seduh_accounts a where a.identity_id = i.id and a.closed_at is null) as has_account
        from public.people p
        join app.seduh_identities i on i.id = p.global_person_id
       where i.status = 'active'
    ) c
    join public.orgs o on o.id = c.org_id
   group by o.id, o.name
   order by 4 desc, o.name, o.id;
end;
$$;

revoke all on function public.admin_seduh_claim_rates() from public, anon, authenticated, service_role;
grant execute on function public.admin_seduh_claim_rates() to authenticated;
