-- Seduh Score Next · Admin World W2: the three reads behind the World overview (#/overview)
--
-- Spec: Handoffs and Specs/WORLD-CONSOLE-SPEC-DRAFT.md 7.1 and 8.1 (local, not in git). COUNTS ONLY, no name of an event, a person or
-- an organisation, no phone, no email (D-A4; the page fills organisation names from the list it already has).
--
--   * public.admin_world_summary()         one object: organisations (total, new in 90 days, with an event created in 30), Seduh IDs (active,
--                                           new in 30 days), events running now by format (test events apart), and the feed
--                                           (mode, how many podiums wait). Not built yet: the sparklines, the cross-organisation share
--                                           and the country counts (they need the identity-to-person link and a small-cell rule).
--   * public.admin_event_activity(p_weeks) rows of { week, format, n }: events per ISO week and format, test events excluded,
--                                           p_weeks 1 to 26 (hint weeks_out_of_range).
--   * public.admin_attention_list()        what needs the operator: a Per-event window that ends within 24 hours (event id,
--                                           organisation id, when it ends) and the Seduh ID feed queue (how many, how long the
--                                           oldest has waited). No name anywhere.
--
-- Every function opens with app.require_platform_admin() and is STABLE (it writes nothing, so no audit row), SECURITY DEFINER with
-- search_path pinned, revoked from every API role and granted to authenticated only (the gate refuses everyone but an admin at
-- aal2 with a fresh TOTP).
--
-- rollback:
--   drop function if exists public.admin_attention_list();
--   drop function if exists public.admin_event_activity(integer);
--   drop function if exists public.admin_world_summary();

create or replace function public.admin_world_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();

  return jsonb_build_object(
    'orgs', jsonb_build_object(
      'total', (select count(*)::int from public.orgs),
      'new_90d', (select count(*)::int from public.orgs o where o.created_at > now() - interval '90 days'),
      -- active = an event created in the last 30 days (the operator's own audit rows are not use)
      'active_30d', (select count(*)::int from public.orgs o
                      where exists (select 1 from public.events e
                                     where e.org_id = o.id and e.created_at > now() - interval '30 days'))),
    'identities', jsonb_build_object(
      'active', (select count(*)::int from app.seduh_identities i where i.status = 'active'),
      'new_30d', (select count(*)::int from app.seduh_identities i
                   where i.status = 'active' and i.created_at > now() - interval '30 days')),
    'events_running', jsonb_build_object(
      'by_format', coalesce((select jsonb_object_agg(r.format, r.n)
                               from (select e.format, count(*)::int as n
                                       from public.events e
                                      where e.status = 'running' and e.ended_at is null and not e.is_test
                                      group by e.format) r), '{}'::jsonb),
      'test', (select count(*)::int from public.events e
                where e.status = 'running' and e.ended_at is null and e.is_test)),
    'feed', jsonb_build_object(
      'mode', (select m.mode from app.seduh_feed_mode m),
      'queued', (select count(*)::int from app.seduh_feed_queue q where q.state = 'queued')));
end;
$$;

create or replace function public.admin_event_activity(p_weeks integer default 12)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  if p_weeks is null or p_weeks < 1 or p_weeks > 26 then
    raise exception 'admin_event_activity: weeks must be 1 to 26'
      using errcode = '22023', hint = 'weeks_out_of_range';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object('week', r.week, 'format', r.format, 'n', r.n) order by r.week, r.format)
      from (select date_trunc('week', coalesce(e.event_date::timestamp, e.created_at))::date as week,
                   e.format,
                   count(*)::int as n
              from public.events e
             where not e.is_test
               and coalesce(e.event_date::timestamp, e.created_at)
                     >= date_trunc('week', now()) - make_interval(weeks => p_weeks - 1)
               and coalesce(e.event_date::timestamp, e.created_at) < date_trunc('week', now()) + interval '1 week'
             group by 1, 2) r), '[]'::jsonb);
end;
$$;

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
begin
  perform app.require_platform_admin();
  select count(*)::int, min(q.enqueued_at) into v_queued, v_oldest
    from app.seduh_feed_queue q where q.state = 'queued';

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
      ) x), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_world_summary() from public, anon, authenticated, service_role;
revoke all on function public.admin_event_activity(integer) from public, anon, authenticated, service_role;
revoke all on function public.admin_attention_list() from public, anon, authenticated, service_role;
grant execute on function public.admin_world_summary() to authenticated;
grant execute on function public.admin_event_activity(integer) to authenticated;
grant execute on function public.admin_attention_list() to authenticated;
