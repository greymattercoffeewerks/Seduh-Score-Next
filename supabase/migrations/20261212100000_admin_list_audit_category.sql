-- Seduh Score Next · Admin World W5: a category filter on the audit log (spec WORLD-CONSOLE-SPEC-DRAFT.md 7.6 and 8.1, local only)
--
-- public.admin_list_audit gains a fourth, optional argument, p_category: 'organisations', 'members', 'identity' or 'plans'
-- (null means every entry). The filter is applied in SQL, never over the page the console already holds, so "Show older" keeps
-- finding entries of that category however far back they are. An unknown category is refused (hint category_invalid).
--
--   organisations  org.*
--   members        member.*, account.*
--   identity       seduh_feed.*, identity.*, dispute.*, privacy.*
--   plans          grant.*, payment.*, gating.*, event.*
--
-- The category is the part of the action before the first dot, so a new action under a known prefix lands in its category and
-- one under an unknown prefix shows only under "All". Nothing else about the function changes: same columns, same gate
-- (app.require_platform_admin), STABLE, search_path pinned, revoked from every API role and granted to authenticated only.
-- (The prefixes are held as one comma-separated string because pgTAP 048 only accepts plain scalar declarations ahead of the gate.)
-- Adding an argument makes a NEW function, so the three-argument one is dropped (otherwise a call with defaults would be
-- ambiguous) and the grants are made again.
--
-- rollback:
--   drop function if exists public.admin_list_audit(integer, bigint, uuid, text);
--   -- then re-create the three-argument function and its grants from 20261014120000_admin_read_rpcs.sql

drop function if exists public.admin_list_audit(integer, bigint, uuid);

create or replace function public.admin_list_audit(
  p_limit    integer default 50,
  p_before   bigint default null,
  p_org_id   uuid default null,
  p_category text default null
)
returns table (
  id                bigint,
  at                timestamptz,
  actor_id          uuid,
  actor_email       text,
  action            text,
  target_org_id     uuid,
  target_org_slug   text,
  target_user_id    uuid,
  target_user_email text,
  detail            jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_limit    integer;
  v_prefixes text;
begin
  perform app.require_platform_admin();
  v_limit := least(greatest(coalesce(p_limit, 50), 1), 200);

  if p_category is not null then
    v_prefixes := case p_category
      when 'organisations' then 'org'
      when 'members'       then 'member,account'
      when 'identity'      then 'seduh_feed,identity,dispute,privacy'
      when 'plans'         then 'grant,payment,gating,event'
      else null
    end;
    if v_prefixes is null then
      raise exception 'admin_list_audit: unknown category' using errcode = '22023', hint = 'category_invalid';
    end if;
  end if;

  -- Two shapes on purpose (as before): with `(p_org_id is null or ...)` the cached generic plan cannot use the per-org index.
  if p_org_id is null then
    return query
    select l.id, l.at, l.actor_id, au.email::text, l.action, l.target_org_id, o.slug,
           l.target_user_id, tu.email::text, l.detail
    from app.admin_audit_log l
    left join auth.users au on au.id = l.actor_id
    left join public.orgs o on o.id = l.target_org_id
    left join auth.users tu on tu.id = l.target_user_id
    where (p_before is null or l.id < p_before)
      and (v_prefixes is null or split_part(l.action, '.', 1) = any (string_to_array(v_prefixes, ',')))
    order by l.id desc
    limit v_limit;
  else
    return query
    select l.id, l.at, l.actor_id, au.email::text, l.action, l.target_org_id, o.slug,
           l.target_user_id, tu.email::text, l.detail
    from app.admin_audit_log l
    left join auth.users au on au.id = l.actor_id
    left join public.orgs o on o.id = l.target_org_id
    left join auth.users tu on tu.id = l.target_user_id
    where l.target_org_id = p_org_id
      and (p_before is null or l.id < p_before)
      and (v_prefixes is null or split_part(l.action, '.', 1) = any (string_to_array(v_prefixes, ',')))
    order by l.id desc
    limit v_limit;
  end if;
end;
$$;

revoke all on function public.admin_list_audit(integer, bigint, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.admin_list_audit(integer, bigint, uuid, text) to authenticated;
