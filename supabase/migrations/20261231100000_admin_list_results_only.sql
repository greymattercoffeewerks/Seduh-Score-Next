-- Results-only hosting: the review list for the admin console (PR 730 depends on it).
--
-- One read door, public.admin_list_results_only(p_status): the submissions a platform admin reviews, with what the screen needs to
-- decide (organisation, event, placings) and the exact submitted_at text to hand back to admin_review_results_only unchanged.
--   * Gate: app.require_platform_admin() first (a platform admin, aal2, a recent TOTP, a live session). Nothing else reads this.
--   * Names and places only: never consent_by, submitted_by, reviewed_by, a phone or an email.
--   * p_status must be submitted, approved, rejected or withdrawn (hint status_invalid). Oldest first, at most 200 rows.
--   * submitted_at comes back as text with every microsecond digit, because the review door compares it for equality; a client
--     Date would drop the microseconds and always read as "changed".
--
-- rollback:
--   drop function if exists public.admin_list_results_only(text);

create or replace function public.admin_list_results_only(p_status text default 'submitted')
returns table (
  submission_id    uuid,
  org_id           uuid,
  org_name         text,
  event_id         uuid,
  event_name       text,
  event_date       date,
  venue            text,
  city             text,
  competition_name text,
  placings         jsonb,
  consent_at       timestamptz,
  status           text,
  submitted_at     text,
  review_note      text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_platform_admin();
  if p_status is null or p_status not in ('submitted', 'approved', 'rejected', 'withdrawn') then
    raise exception 'admin_list_results_only: status must be submitted, approved, rejected or withdrawn'
      using errcode = '22023', hint = 'status_invalid';
  end if;
  return query
  select s.id,
         s.org_id,
         left(coalesce(o.name, ''), 120),
         s.event_id,
         s.event_name,
         s.event_date,
         s.venue,
         s.city,
         s.competition_name,
         coalesce((
           select jsonb_agg(jsonb_build_object(
                    'place', t.elem -> 'place',
                    'name', t.elem -> 'name',
                    'team', t.elem -> 'team',
                    'country', t.elem -> 'country') order by t.pos)
             from jsonb_array_elements(s.placings) with ordinality as t(elem, pos)
         ), '[]'::jsonb),
         s.consent_at,
         s.status,
         s.submitted_at::text,
         s.review_note
    from public.results_only_submissions s
    left join public.orgs o on o.id = s.org_id
   where s.status = p_status
   order by s.submitted_at, s.id
   limit 200;
end;
$$;
revoke all on function public.admin_list_results_only(text) from public, anon, authenticated, service_role;
grant execute on function public.admin_list_results_only(text) to authenticated;
