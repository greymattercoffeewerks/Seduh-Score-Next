-- Admin World: results-only submissions waiting for review, in the overview's "Needs your decision" list.
--
--   * public.admin_attention_list() gains one kind:
--       results_review   results-only submissions with status 'submitted' (count, and opened_at = when the oldest was submitted)
--     A COUNT and a date, nothing else: no organisation, event, placing or person (the review screen, `#/results-review`, is where
--     the names are, behind the same gate). Every other kind is unchanged.
--
-- Same gate and grants as before: app.require_platform_admin() first, STABLE (no audit row), SECURITY DEFINER with search_path
-- pinned, revoked from every API role, granted to authenticated only.
--
-- rollback: restore the 20261228100000_admin_world_w8.sql body of public.admin_attention_list() (create or replace; the grants
-- are unchanged).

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
  v_results integer;
  v_results_oldest timestamptz;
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

  select count(*)::int, min(s.submitted_at) into v_results, v_results_oldest
    from public.results_only_submissions s where s.status = 'submitted';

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
        union all
        select 'results_review', null,
               jsonb_build_object('kind', 'results_review', 'ref_id', null, 'org_id', null,
                                  'opened_at', v_results_oldest, 'due_at', null, 'count', v_results)
         where v_results > 0
      ) x), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_attention_list() from public, anon, authenticated, service_role;
grant execute on function public.admin_attention_list() to authenticated;
