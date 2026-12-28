-- Seduh Score Next · Admin World: open a person by their exact Seduh number at any time, and a sign-up count (28 Dec 2026)
--
-- Owner decisions (28 Dec 2026, answering "do you want an exact number to open that person any time?" = Yes):
--   * Typing an EXACT Seduh number into the console's search opens that person's record even when nothing is waiting on them.
--     This amends the 16 Dec 2026 rule ("names on open items only", D-A4) for an exact number ONLY. There is still no list to
--     browse, no export, and no search by name: the only ways to a person without an open item are a number the operator already
--     knows, and nothing else. An open item still opens its person as before.
--   * A count of how many people have a Seduh ID account (and so a page), against all Seduh IDs, split by how the account started.
--
-- What this changes:
--   * public.admin_identity_find_number(p_number): now returns the identity of ANY open (not closed) account with that number.
--     A number nobody holds, a closed account and a number with no account all give the same empty answer. STABLE, no audit row
--     (unchanged: a read, like every other admin read).
--   * public.admin_identity_person(p_id): reads a person who has an open item (as before) OR an open account (new). Anyone else
--     is still the same answer as an id that does not exist. The reply gains one key, open_item (boolean): the console only offers
--     the changes (unlink) when it is true. The WRITES (admin_identity_unlink, merge, not-duplicate, dispute and privacy decisions) are
--     NOT changed: they still need an open item, so nothing about what the operator can CHANGE has widened.
--     The reply is the same named fields as before (no phone, score, placing or event name; app.seduh_identity_summary is unchanged).
--   * public.admin_seduh_signups(): one row of whole numbers, no person. See below.
--
-- All three open with app.require_platform_admin(), are STABLE, SECURITY DEFINER with search_path pinned, revoked from every API
-- role and granted to authenticated only.
--
-- rollback (run as one block; the two functions go back to their earlier bodies, the new one is dropped):
--   drop function if exists public.admin_seduh_signups();
--   create or replace function public.admin_identity_find_number(p_number integer)
--   returns table (identity_id uuid)
--   language plpgsql
--   stable
--   security definer
--   set search_path = ''
--   as $$
--   #variable_conflict use_column
--   begin
--     perform app.require_platform_admin();
--     return query
--     select a.identity_id
--       from app.seduh_accounts a
--      where p_number is not null
--        and a.founding_number = p_number
--        and a.closed_at is null
--        and a.identity_id in (select o from app.seduh_open_identities() o);
--   end;
--   $$;
--   create or replace function public.admin_identity_person(p_id uuid)
--   returns jsonb
--   language plpgsql
--   stable
--   security definer
--   set search_path = ''
--   as $$
--   declare
--     v_doc jsonb;
--   begin
--     perform app.require_platform_admin();
--     -- an id outside the open items is the same answer as one that does not exist
--     if p_id is null or p_id not in (select o from app.seduh_open_identities() o) then
--       raise exception 'admin_identity_person: no open item for that person'
--         using errcode = '22023', hint = 'identity_not_found';
--     end if;
--     v_doc := app.seduh_identity_summary(p_id);
--     return v_doc || jsonb_build_object('links', coalesce((
--       select jsonb_agg(jsonb_build_object(
--                'person_id', l.person_id, 'org_id', l.org_id, 'org_name', l.org_name, 'formats', l.formats)
--                order by l.org_name, l.person_id)
--         from (
--           select p.id as person_id, o.id as org_id, left(o.name, 120) as org_name,
--                  coalesce((select jsonb_object_agg(f.format, f.n)
--                              from (select e.format, count(*)::integer as n
--                                      from public.event_entries en join public.events e on e.id = en.event_id
--                                     where en.person_id = p.id and e.is_test is not true
--                                     group by e.format) f), '{}'::jsonb) as formats
--             from public.people p join public.orgs o on o.id = p.org_id
--            where p.global_person_id = p_id
--         ) l), '[]'::jsonb));
--   end;
--   $$;
--   revoke all on function public.admin_identity_find_number(integer) from public, anon, authenticated, service_role;
--   revoke all on function public.admin_identity_person(uuid) from public, anon, authenticated, service_role;
--   grant execute on function public.admin_identity_find_number(integer) to authenticated;
--   grant execute on function public.admin_identity_person(uuid) to authenticated;

create function public.admin_seduh_signups()
returns table (
  identities_active       integer,  -- Seduh IDs whose status is active
  accounts_open           integer,  -- people with an open account, so a page (any status of identity)
  accounts_organiser_link integer,  -- ... who came in through an organiser's claim link (or another invited way: sms)
  accounts_self_signup    integer,  -- ... who signed up on their own
  joined_today            integer,  -- accounts made since midnight, Brunei time
  joined_7_days           integer,  -- accounts made in the last 7 days
  identities_self_signup  integer   -- self-signup identities that are not merged (they have no phone and no organiser person)
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_platform_admin();
  return query
  select (select count(*)::integer from app.seduh_identities i where i.status = 'active'),
         (select count(*)::integer from app.seduh_accounts a where a.closed_at is null),
         (select count(*)::integer from app.seduh_accounts a where a.closed_at is null and a.claim_method <> 'self_signup'),
         (select count(*)::integer from app.seduh_accounts a where a.closed_at is null and a.claim_method = 'self_signup'),
         (select count(*)::integer from app.seduh_accounts a
           where a.closed_at is null
             and a.claimed_at >= date_trunc('day', now() at time zone 'Asia/Brunei') at time zone 'Asia/Brunei'),
         (select count(*)::integer from app.seduh_accounts a
           where a.closed_at is null and a.claimed_at >= now() - interval '7 days'),
         (select count(*)::integer from app.seduh_identities i where i.source = 'self_signup' and i.status <> 'merged');
end;
$$;

create or replace function public.admin_identity_find_number(p_number integer)
returns table (identity_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_platform_admin();
  return query
  select a.identity_id
    from app.seduh_accounts a
   where p_number is not null
     and a.founding_number = p_number
     and a.closed_at is null;
end;
$$;

create or replace function public.admin_identity_person(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_doc  jsonb;
  v_open boolean;
begin
  perform app.require_platform_admin();
  v_open := p_id is not null and p_id in (select o from app.seduh_open_identities() o);
  -- a person with neither an open item nor an open account is the same answer as one that does not exist
  if p_id is null or not (v_open or exists (select 1 from app.seduh_accounts a where a.identity_id = p_id and a.closed_at is null)) then
    raise exception 'admin_identity_person: no open item for that person'
      using errcode = '22023', hint = 'identity_not_found';
  end if;
  v_doc := app.seduh_identity_summary(p_id);
  return v_doc || jsonb_build_object('open_item', v_open, 'links', coalesce((
    select jsonb_agg(jsonb_build_object(
             'person_id', l.person_id, 'org_id', l.org_id, 'org_name', l.org_name, 'formats', l.formats)
             order by l.org_name, l.person_id)
      from (
        select p.id as person_id, o.id as org_id, left(o.name, 120) as org_name,
               coalesce((select jsonb_object_agg(f.format, f.n)
                           from (select e.format, count(*)::integer as n
                                   from public.event_entries en join public.events e on e.id = en.event_id
                                  where en.person_id = p.id and e.is_test is not true
                                  group by e.format) f), '{}'::jsonb) as formats
          from public.people p join public.orgs o on o.id = p.org_id
         where p.global_person_id = p_id
      ) l), '[]'::jsonb));
end;
$$;

revoke all on function public.admin_seduh_signups() from public, anon, authenticated, service_role;
revoke all on function public.admin_identity_find_number(integer) from public, anon, authenticated, service_role;
revoke all on function public.admin_identity_person(uuid) from public, anon, authenticated, service_role;
grant execute on function public.admin_seduh_signups() to authenticated;
grant execute on function public.admin_identity_find_number(integer) to authenticated;
grant execute on function public.admin_identity_person(uuid) to authenticated;
