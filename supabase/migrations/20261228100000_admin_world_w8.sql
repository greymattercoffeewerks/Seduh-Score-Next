-- Admin World W8: the Seduh ID kinds in the overview's "Needs your decision" list, and an exact Seduh number lookup.
--
--   * public.admin_attention_list() gains three kinds, each a COUNT with a date and nothing else (no name, no number, no id):
--       identity_candidates  possible duplicates (count, and how many score 90 or more as `strong`)
--       privacy_requests     open privacy requests (count; due_at is when the oldest one's 30-day clock ends)
--       disputes             pending "this isn't mine" disputes (count; opened_at is when the oldest was raised)
--     The existing kinds are unchanged. The numbers come from the same rules as admin_identity_queue_counts().
--   * public.admin_identity_find_number(p_number integer) returns the identity id for a Seduh number, ONLY when that person has an
--     open item (app.seduh_open_identities(), D-A4 "names on open items only", 2026-12-16). Anyone else gives an empty result, the
--     same as a number that does not exist, so the box cannot be used to find out who has a Seduh ID.
--
-- Both open with app.require_platform_admin(), are STABLE (no audit row), SECURITY DEFINER with search_path pinned, revoked from
-- every API role and granted to authenticated only.
--
-- rollback:
--   drop function if exists public.admin_identity_find_number(integer);
--   create or replace function public.admin_attention_list() returns jsonb language plpgsql stable security definer
--   set search_path = '' as $f$
--   declare v_queued integer; v_oldest timestamptz;
--   begin
--     perform app.require_platform_admin();
--     select count(*)::int, min(q.enqueued_at) into v_queued, v_oldest from app.seduh_feed_queue q where q.state = 'queued';
--     return coalesce((select jsonb_agg(x.item order by x.due nulls last, x.kind) from (
--       select 'window_ending' as kind, w.due,
--              jsonb_build_object('kind', 'window_ending', 'ref_id', w.event_id, 'org_id', w.org_id,
--                                 'opened_at', null, 'due_at', w.due) as item
--         from (select e.id as event_id, e.org_id, max(g.valid_until) as due
--                 from public.events e
--                 join public.entitlement_grants g on g.event_id = e.id and g.revoked_at is null and g.valid_until is not null
--                where e.ended_at is null and not e.is_test group by e.id, e.org_id) w
--        where w.due > now() and w.due <= now() + interval '24 hours'
--       union all
--       select 'feed_queue', null, jsonb_build_object('kind', 'feed_queue', 'ref_id', null, 'org_id', null,
--                                  'opened_at', v_oldest, 'due_at', null, 'count', v_queued)
--        where v_queued > 0) x), '[]'::jsonb);
--   end; $f$;

create or replace function public.admin_attention_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_queued integer;
  v_oldest timestamptz;
  v_pairs integer;
  v_strong integer;
  v_requests integer;
  v_request_due timestamptz;
  v_disputes integer;
  v_dispute_oldest timestamptz;
begin
  perform app.require_platform_admin();
  select count(*)::int, min(q.enqueued_at) into v_queued, v_oldest
    from app.seduh_feed_queue q where q.state = 'queued';

  select count(*)::int, count(*) filter (where p.score >= 90)::int into v_pairs, v_strong
    from app.seduh_candidate_pairs() p;

  select count(*)::int, (min(r.received_on) + 30)::timestamp at time zone 'Asia/Brunei' into v_requests, v_request_due
    from app.seduh_privacy_requests r where r.completed_at is null and r.closed_at is null;

  select count(*)::int, min(d.created_at) into v_disputes, v_dispute_oldest
    from app.seduh_result_disputes d join app.seduh_accounts a on a.id = d.account_id
   where d.status = 'pending' and a.closed_at is null;

  return coalesce((
    select jsonb_agg(x.item order by x.due nulls last, x.kind)
      from (
        -- a Per-event window that ends within 24 hours, for a real (not test) event that is still open (its latest end counts, so an
        -- extension already given takes it off the list)
        select 'window_ending' as kind,
               w.due,
               jsonb_build_object('kind', 'window_ending', 'ref_id', w.event_id, 'org_id', w.org_id,
                                  'opened_at', null, 'due_at', w.due) as item
          from (select e.id as event_id, e.org_id, max(g.valid_until) as due
                  from public.events e
                  join public.entitlement_grants g on g.event_id = e.id and g.revoked_at is null and g.valid_until is not null
                 where e.ended_at is null and not e.is_test
                 group by e.id, e.org_id) w
         where w.due > now() and w.due <= now() + interval '24 hours'
        union all
        select 'feed_queue', null,
               jsonb_build_object('kind', 'feed_queue', 'ref_id', null, 'org_id', null,
                                  'opened_at', v_oldest, 'due_at', null, 'count', v_queued)
         where v_queued > 0
        union all
        select 'identity_candidates', null,
               jsonb_build_object('kind', 'identity_candidates', 'ref_id', null, 'org_id', null,
                                  'opened_at', null, 'due_at', null, 'count', v_pairs, 'strong', v_strong)
         where v_pairs > 0
        union all
        select 'privacy_requests', v_request_due,
               jsonb_build_object('kind', 'privacy_requests', 'ref_id', null, 'org_id', null,
                                  'opened_at', null, 'due_at', v_request_due, 'count', v_requests)
         where v_requests > 0
        union all
        select 'disputes', null,
               jsonb_build_object('kind', 'disputes', 'ref_id', null, 'org_id', null,
                                  'opened_at', v_dispute_oldest, 'due_at', null, 'count', v_disputes)
         where v_disputes > 0
      ) x), '[]'::jsonb);
end;
$$;

create function public.admin_identity_find_number(p_number integer)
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
     and a.closed_at is null
     and a.identity_id in (select o from app.seduh_open_identities() o);
end;
$$;

revoke all on function public.admin_attention_list() from public, anon, authenticated, service_role;
revoke all on function public.admin_identity_find_number(integer) from public, anon, authenticated, service_role;
grant execute on function public.admin_attention_list() to authenticated;
grant execute on function public.admin_identity_find_number(integer) to authenticated;
