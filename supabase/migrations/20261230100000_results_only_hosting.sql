-- 20261230100000_results_only_hosting.sql
-- Results-only hosting, phase 1, database part (docs/specs/RESULTS-ONLY-HOSTING-BRIEF.md, owner-approved 2026-12-20).
-- An organiser who ran a competition elsewhere posts the FINAL placings here. No roster, scoring, advancement or live surface.
-- The result reaches the public archive through the existing public_results row (one payload per event), labelled
-- "Organiser-reported", never mixed with scored-live ("Verified") results.
--
--   * events.format = 'results_only' (free text today, nothing to change). submit_results_only creates the event already
--     concluded and never is_test; it takes no open-event slot.
--   * public.results_only_submissions: the organiser's submission, one per event (placings, the consent tick, the review).
--     Members read their own organisation's rows (no reviewer id); NOBODY writes it directly: only the three functions below.
--   * public.submit_results_only(org, event, event jsonb, placings jsonb, consent): a member creates or resubmits. It cleans and
--     rebuilds every field itself (a caller cannot plant a key). Auto-publishes only when the organisation already has a
--     submission a PLATFORM ADMIN approved (the owner reviews each organiser's first upload); otherwise it stays 'submitted'.
--   * public.my_results_only_submissions(org): a member lists their organisation's submissions.
--   * public.admin_review_results_only(submission, 'approve'|'reject', note, expected submitted_at): platform-admin gate, audited,
--     refuses with submission_changed when the row was resubmitted since the admin opened it
--     (results_only.approve / results_only.reject). Approve publishes into public_results; reject keeps it private.
--   * trg_public_results_results_only_door on public_results: a results-only event's row is written ONLY by the doors above
--     (they run as the table owner). An API caller (anon, authenticated) is refused, so a member cannot skip the review with
--     publish_event_results or by editing the row. Deleting the row (unpublish_event_results) stays allowed.
--   * app.check_public_results_org (the existing BEFORE ROW trigger on public_results) learns ONE exception: its "caller must be a
--     member" gate stands aside while app.results_only_publish writes (a transaction-local flag only that function sets, cleared
--     straight after its one statement). Needed because the approving platform admin is signed in but not a member of the
--     organisation. The org-match and is_test checks, the row-level-security policy and the guard above all still apply.
--   * app.entitlement_keys gains results_only_hosting (flag, free on Community, UNENFORCED like every key). No call site
--     branches on it yet.
--
-- Owner decisions kept as built (2026-12-20): trust is per organisation and "approved once", so an organisation with one
-- human-approved submission can resubmit an earlier-rejected one unchanged and it publishes; a rejection is not sticky. No notes
-- on a results-only row in the first release (set_results_note is refused by the guard).
-- A published payload's format/source labels are written by the database for a results-only event only: a reader must key on the
-- event's format (or the submission), never on payload.format alone, because publish_event_results accepts any payload for an
-- ordinary event.
-- Not in this migration (brief, "Out of phase 1"): the Seduh ID feed and claim links, an admin screen, CSV on the server.
-- The feed reads `podium` and `standings` from a payload, never `placings`, so a results-only row queues nothing (test 120).
--
-- rollback:
--   create or replace function app.archive_process_one(uuid) ... as 20261101100000_archive_tick.sql (no results_only skip);
--   create or replace function app.check_public_results_org() ... as 20261011130000_tenancy_resolver_disclosure.sql (no door flag);
--   drop trigger if exists trg_public_results_results_only_door on public.public_results;
--   drop function if exists app.guard_results_only_publish();
--   drop function if exists public.admin_review_results_only(uuid, text, text, timestamptz);
--   drop function if exists public.my_results_only_submissions(uuid);
--   drop function if exists public.submit_results_only(uuid, uuid, jsonb, jsonb, boolean);
--   drop function if exists app.results_only_publish(uuid, uuid);
--   drop function if exists app.event_is_results_only(uuid);
--   drop function if exists app.results_only_text_ok(text);
--   drop function if exists app.results_only_clean(text);
--   -- published rows and the events themselves are data: remove them first if the feature is being withdrawn
--   --   delete from public.public_results where payload ->> 'format' = 'results_only';
--   --   delete from public.events where format = 'results_only';   (cascades to the submissions)
--   drop table if exists public.results_only_submissions;
--   -- first delete any row that references the key (an override or grant of it), or the next line fails on its foreign key
--   delete from app.entitlement_keys where key = 'results_only_hosting';

-- ============ the entitlement key (the catalog file supabase/entitlements.catalog.json carries the same entry) ============
do $seed$
declare
  v_add jsonb := $catalog_add$
{
  "keys": [
    {
      "key": "results_only_hosting",
      "kind": "flag",
      "min_tier": null,
      "window_bound": true,
      "note": "Results-only hosting: an organiser posts the final placings of a competition run elsewhere, published as Organiser-reported. Free on Community (owner, 2026-12-20)."
    }
  ]
}
$catalog_add$::jsonb;
  k jsonb;
begin
  for k in select * from jsonb_array_elements(v_add -> 'keys') loop
    insert into app.entitlement_keys (key, kind, min_tier, enforced, window_bound, note)
    values (k ->> 'key', k ->> 'kind', k ->> 'min_tier', false, coalesce((k ->> 'window_bound')::boolean, true), k ->> 'note');
  end loop;
end
$seed$;

-- ============ the table ============
create table public.results_only_submissions (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null,
  event_id         uuid not null,
  -- the event fields as REVIEWED: published from here, so editing the events row after submitting changes nothing public
  event_name       text not null constraint results_only_event_name check (
                     char_length(event_name) between 1 and 120 and event_name !~ '[[:cntrl:]]'),
  event_date       date,
  venue            text constraint results_only_venue check (venue is null or (char_length(venue) between 1 and 120 and venue !~ '[[:cntrl:]]')),
  city             text constraint results_only_city check (city is null or (char_length(city) between 1 and 80 and city !~ '[[:cntrl:]]')),
  competition_name text constraint results_only_competition_name check (
                     competition_name is null or (char_length(competition_name) between 1 and 160 and competition_name !~ '[[:cntrl:]]')),
  -- [{place, name, team, country}] exactly as the function rebuilt it: 1 to 64 rows
  placings         jsonb not null constraint results_only_placings check (
                     jsonb_typeof(placings) = 'array' and jsonb_array_length(placings) between 1 and 64),
  consent_at       timestamptz not null,
  consent_by       uuid not null,            -- deliberately no FK: the record outlives a login
  status           text not null default 'submitted' constraint results_only_status check (
                     status in ('submitted', 'approved', 'rejected', 'withdrawn')),
  submitted_at     timestamptz not null default now(),
  submitted_by     uuid not null,            -- deliberately no FK, as above
  -- true when the database published it because a platform admin had already approved an earlier submission of this organisation
  auto_approved    boolean not null default false,
  reviewed_at      timestamptz,
  reviewed_by      uuid,                     -- null for an automatic approval; deliberately no FK
  review_note      text constraint results_only_review_note check (
                     review_note is null or (char_length(review_note) between 1 and 500 and review_note !~ '[[:cntrl:]]')),
  constraint results_only_event_unique unique (event_id),
  -- reviewed exactly when it was approved or rejected; a person's review names a person, an automatic one does not
  constraint results_only_review_consistent check (
    (status in ('approved', 'rejected')) = (reviewed_at is not null)
    and (reviewed_by is null or reviewed_at is not null)
    and (not auto_approved or (status = 'approved' and reviewed_by is null))),
  -- the pair, not the event alone: a row can never name another organisation's event
  constraint results_only_event_same_org
    foreign key (event_id, org_id) references public.events (id, org_id) on delete cascade
);
create index results_only_submissions_org_idx on public.results_only_submissions (org_id, submitted_at desc);

alter table public.results_only_submissions enable row level security;
create policy results_only_submissions_read on public.results_only_submissions
  for select using (app.is_org_member(org_id));
-- (no write policy on purpose: only the functions below write, as the table owner)

-- the Per-event window lock (20261023140000, test 056): a closed workspace is closed here too. (A results-only event carries
-- no event grant, so it is never in the locked set today; the policy keeps the rule true of every table with an event_id.)
create policy results_only_submissions_window_lock on public.results_only_submissions as restrictive for all to authenticated
  using (not (select app.window_lock_on()) or not coalesce((event_id) in (select app.window_locked_events()), false))
  with check (not (select app.window_lock_on()) or not coalesce((event_id) in (select app.window_locked_events()), false));

create trigger trg_results_only_submissions_parent_immutable
  before update on public.results_only_submissions
  for each row execute function app.forbid_parent_change('id', 'event_id', 'org_id');

revoke all on public.results_only_submissions from public, anon, authenticated, service_role;
-- never the reviewer's id, nor who consented or submitted: a member sees what their organisation sent and the outcome
grant select (id, org_id, event_id, event_name, event_date, venue, city, competition_name, placings, consent_at, status, submitted_at, auto_approved,
              reviewed_at, review_note)
  on public.results_only_submissions to authenticated;

-- ============ helpers (executable by no API role, except where said) ============

-- One text field, cleaned: invisible text-direction and zero-width controls removed, trimmed, null when empty.
create or replace function app.results_only_clean(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(btrim(regexp_replace(p_text, '[\u061C\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]', '', 'g')), '');
$$;
revoke all on function app.results_only_clean(text) from public, anon, authenticated, service_role;

-- The characters a placing name, team or event field may not contain, once cleaned: control characters, the C1 controls, the
-- soft hyphen, variation selectors, Unicode tag characters, and what app.clean_results_note refuses (the Arabic letter mark,
-- the bidi controls and the line and paragraph separators, which results_only_clean already strips).
create or replace function app.results_only_text_ok(p_text text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_text is null or p_text !~ '[[:cntrl:]]|[\u0080-\u009f\u00ad\ufe00-\ufe0f\U000e0000-\U000e007f\U000e0100-\U000e01ef\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u206f]';
$$;
revoke all on function app.results_only_text_ok(text) from public, anon, authenticated, service_role;

-- Whether an event is a results-only event. SECURITY DEFINER so the guard trigger (which runs as the caller) sees the answer
-- whatever the caller's row-level security would show of `events`; it answers nothing but a boolean.
create or replace function app.event_is_results_only(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.events e where e.id = p_event_id and e.format = 'results_only');
$$;
revoke all on function app.event_is_results_only(uuid) from public, anon, authenticated, service_role;
grant execute on function app.event_is_results_only(uuid) to authenticated, service_role;

-- The public_results row for a submission, as of now: the payload of the brief, written as the table owner (so it passes the
-- guard below). `org_name` and `org_slug` are stamped by the existing trigger. Called by the two doors only.
create or replace function app.results_only_publish(p_submission_id uuid, p_by uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.results_only_submissions;
  e public.events;
begin
  select * into s from public.results_only_submissions where id = p_submission_id;
  select * into e from public.events where id = s.event_id;
  if s.id is null or e.id is null or e.format <> 'results_only' or e.is_test then
    raise exception 'results_only_publish: nothing to publish' using errcode = 'P0001';
  end if;
  -- the flag the membership gate of app.check_public_results_org stands aside for (see below); local to this transaction
  perform set_config('app.results_only_door', 'on', true);
  insert into public.public_results (org_id, event_id, payload, published_by)
  values (s.org_id, s.event_id,
    jsonb_build_object(
      'format', 'results_only',
      'source', 'organiser_reported',
      'competition_name', s.competition_name,
      'event_name', s.event_name,
      'event_date', s.event_date,
      'venue', s.venue,
      'city', s.city,
      'placings', s.placings,
      'consent', jsonb_build_object('by_role', 'organiser', 'at', s.consent_at)),
    p_by)
  on conflict (event_id) do update
    set payload = excluded.payload,
        published_at = now(),
        published_by = excluded.published_by;
  perform set_config('app.results_only_door', '', true);
end;
$$;
revoke all on function app.results_only_publish(uuid, uuid) from public, anon, authenticated, service_role;

-- ============ the archive tick must not stub a results-only event ============
-- app.archive_process_one as 20261101100000, plus the one skip block. Without it, once results_archive_optional is enforced an
-- unreviewed or rejected results-only event would be published 24 hours later as a name-only stub, around the review.
create or replace function app.archive_process_one(p_event_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a        app.archive_events;
  v_e        record;
  v_pr       record;
  v_optional boolean;
  v_podium   boolean;
  v_snap     jsonb;
  v_payload  jsonb;
  v_reason   text;
  v_rows     integer;
begin
  select * into v_a from app.archive_events a where a.event_id = p_event_id and a.state = 'pending';
  if not found then
    return 'skipped';
  end if;

  -- `for share` holds the event row for the rest of this transaction, so a member cannot flip is_test between this read
  -- and the write below (is_test is member-writable): the re-check at publish time is not a stale read.
  select e.id, e.org_id, e.is_test, e.ended_at, e.format into v_e from public.events e where e.id = p_event_id for share;
  if not found then
    update app.archive_events set state = 'skipped', last_error = 'event_gone', next_try_at = null where event_id = p_event_id;
    return 'skipped';
  end if;
  -- defensive: ended_at is one-way for every API caller, so only the owner could reach this
  if v_e.ended_at is null then
    update app.archive_events set state = 'skipped', last_error = 'not_ended', next_try_at = null where event_id = p_event_id;
    return 'skipped';
  end if;
  if v_e.is_test then
    update app.archive_events set state = 'skipped', last_error = 'is_test', staged_payload = null, staged_at = null, next_try_at = null
     where event_id = p_event_id;
    return 'skipped';
  end if;

  -- a results-only event is published only through its own review (20261230100000): never as an archive stub
  if v_e.format = 'results_only' then
    update app.archive_events set state = 'skipped', last_error = 'results_only', staged_payload = null, staged_at = null, next_try_at = null
     where event_id = p_event_id;
    return 'skipped';
  end if;

  -- an organiser's own publish always wins; this is also the idempotency check (the insert below repeats it atomically)
  select pr.published_at into v_pr from public.public_results pr where pr.event_id = p_event_id;
  if found then
    update app.archive_events
       set state = 'skipped', last_error = null, staged_payload = null, staged_at = null, next_try_at = null,
           outcome_via = case when v_pr.published_at <= v_a.due_at then 'organiser_early' else 'organiser_late' end
     where event_id = p_event_id;
    return 'skipped';
  end if;

  v_optional := app.has_entitlement(v_e.org_id, 'results_archive_optional', p_event_id, v_a.due_at);
  v_podium := (not v_optional) or coalesce(v_a.listing_choice = 'list', false);

  v_reason := null;
  if v_podium then
    if v_a.staged_payload is null then
      v_reason := 'no_snapshot';
    else
      v_snap := app.archive_snapshot_payload(v_a.staged_payload);
      if v_snap is null then
        v_reason := 'invalid_snapshot';
      elsif exists (select 1 from public.score_change_log l where l.event_id = p_event_id and l.changed_at > v_a.staged_at) then
        v_reason := 'stale_snapshot';
      end if;
    end if;
  end if;

  if v_podium and v_reason is null then
    v_payload := v_snap;
  else
    v_payload := app.archive_stub_payload(p_event_id);
  end if;

  -- published_by stays null: nobody signed in did this. The org name/slug stamp, the size limit, the org match and the
  -- is_test refusal are the table's own triggers and run as for any other writer.
  insert into public.public_results (org_id, event_id, payload, published_by)
  values (v_e.org_id, p_event_id, v_payload, null)
  on conflict (event_id) do nothing;
  get diagnostics v_rows = row_count;

  if v_rows = 0 then
    -- lost a race with an organiser's publish between the check above and the insert: theirs stays
    update app.archive_events
       set state = 'skipped', last_error = null, staged_payload = null, staged_at = null, next_try_at = null, outcome_via = 'organiser_late'
     where event_id = p_event_id;
    return 'skipped';
  end if;

  update app.archive_events
     set state = case when v_podium and v_reason is null then 'published' else 'stubbed' end,
         outcome_via = 'auto', last_error = v_reason, staged_payload = null, staged_at = null, next_try_at = null
   where event_id = p_event_id;
  return case when v_podium and v_reason is null then 'published' else 'stubbed' end;
end;
$$;
revoke all on function app.archive_process_one(uuid) from public, anon, authenticated, service_role;

-- ============ the membership gate of the existing org check: one exception ============
-- Identical to 20261011130000_tenancy_resolver_disclosure.sql except the "and coalesce(...) is distinct from 'on'" line. A
-- platform admin approving a submission is signed in (auth.uid() is set) but is not a member of the organisation, and the gate
-- would refuse the publish. The flag is set only inside app.results_only_publish (executable by no API role), for the length
-- of its single insert. It loosens nothing else: the organisation must still own the event, a test event is still refused, and
-- the table's policy and the guard below still apply to every API write.
create or replace function app.check_public_results_org()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Same gate as check_live_session_org: also stops the test-event message below from
  -- confirming to a non-member that an event exists, belongs to the org they named, and is a test.
  if (auth.uid() is not null or current_setting('role', true) in ('authenticated', 'anon'))
     and coalesce(current_setting('app.results_only_door', true), '') is distinct from 'on'
     and not app.is_org_member(new.org_id) then
    raise exception 'new row violates row-level security policy for table "public_results"'
      using errcode = '42501';
  end if;
  if new.org_id is distinct from app.org_id_for_event_internal(new.event_id) then
    raise exception 'public_results.org_id must match the owning org of event_id';
  end if;
  if (select is_test from public.events where id = new.event_id) then
    raise exception 'public_results: refusing to publish a test event (%)', new.event_id
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- ============ the guard on public_results ============
-- SECURITY INVOKER on purpose: current_user is then the role that issued the write. The doors above are SECURITY DEFINER
-- functions owned by the table owner, so their write arrives as that owner; a direct write or publish_event_results (an
-- INVOKER function) arrives as `authenticated` or `anon` and is refused for a results-only event. The service role and owner
-- SQL are trusted, as everywhere else. Deleting is not guarded: unpublish_event_results keeps working.
create or replace function app.guard_results_only_publish()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated') and app.event_is_results_only(new.event_id) then
    raise exception 'public_results: a results-only event is published only through submit_results_only and its review'
      using errcode = '42501', hint = 'results_only_door_required';
  end if;
  return new;
end;
$$;
revoke all on function app.guard_results_only_publish() from public, anon, authenticated, service_role;

create trigger trg_public_results_results_only_door
  before insert or update on public.public_results
  for each row execute function app.guard_results_only_publish();

-- ============ submit ============
create or replace function public.submit_results_only(
  p_org_id    uuid,
  p_event_id  uuid,
  p_event     jsonb,
  p_placings  jsonb,
  p_consent   boolean
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := auth.uid();
  v_name     text;
  v_venue    text;
  v_city     text;
  v_comp     text;
  v_date     date;
  v_raw      text;
  v_rows     jsonb := '[]'::jsonb;
  v_placings jsonb;
  v_el       jsonb;
  v_ord      integer;
  v_place    numeric;
  v_pname    text;
  v_team     text;
  v_country  text;
  v_ev       public.events;
  v_sub      public.results_only_submissions;
  v_trusted  boolean;
  v_status   text;
  v_id       uuid;
begin
  -- one refusal for "not signed in", "not a member" and "no such organisation"
  if v_uid is null or p_org_id is null or not app.is_org_member(p_org_id) then
    raise exception 'submit_results_only: organisation not found' using errcode = '42501';
  end if;

  if p_consent is not true then
    raise exception 'submit_results_only: consent_required' using errcode = '22023', hint = 'consent_required';
  end if;

  -- ---- the event fields ----
  if p_event is null or jsonb_typeof(p_event) <> 'object' then
    raise exception 'submit_results_only: name_required' using errcode = '22023', hint = 'name_required';
  end if;
  -- a present field must be text (or null); anything else is not a field of ours
  if (jsonb_typeof(p_event -> 'name') not in ('string', 'null')
      or jsonb_typeof(p_event -> 'venue') not in ('string', 'null')
      or jsonb_typeof(p_event -> 'city') not in ('string', 'null')
      or jsonb_typeof(p_event -> 'competition_name') not in ('string', 'null')
      or jsonb_typeof(p_event -> 'event_date') not in ('string', 'null')) then
    raise exception 'submit_results_only: event_invalid' using errcode = '22023', hint = 'event_invalid';
  end if;
  v_name := app.results_only_clean(p_event ->> 'name');
  if v_name is null then
    raise exception 'submit_results_only: name_required' using errcode = '22023', hint = 'name_required';
  end if;
  v_venue := app.results_only_clean(p_event ->> 'venue');
  v_city  := app.results_only_clean(p_event ->> 'city');
  v_comp  := app.results_only_clean(p_event ->> 'competition_name');
  if char_length(v_name) > 120 or not app.results_only_text_ok(v_name)
     or char_length(coalesce(v_venue, '')) > 120 or not app.results_only_text_ok(v_venue)
     or char_length(coalesce(v_city, '')) > 80 or not app.results_only_text_ok(v_city)
     or char_length(coalesce(v_comp, '')) > 160 or not app.results_only_text_ok(v_comp) then
    raise exception 'submit_results_only: event_invalid' using errcode = '22023', hint = 'event_invalid';
  end if;
  v_raw := nullif(btrim(p_event ->> 'event_date'), '');
  if v_raw is not null then
    if v_raw !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'submit_results_only: event_invalid' using errcode = '22023', hint = 'event_invalid';
    end if;
    begin
      v_date := v_raw::date;
    exception when others then
      raise exception 'submit_results_only: event_invalid' using errcode = '22023', hint = 'event_invalid';
    end;
  end if;

  -- ---- the placings: validated and REBUILT, so no other key and no other type reaches the database ----
  if p_placings is null or jsonb_typeof(p_placings) <> 'array' then
    raise exception 'submit_results_only: placings_invalid' using errcode = '22023', hint = 'placings_invalid';
  end if;
  if jsonb_array_length(p_placings) > 64 then
    raise exception 'submit_results_only: placings_too_many' using errcode = '22023', hint = 'placings_too_many';
  end if;
  if jsonb_array_length(p_placings) = 0 then
    raise exception 'submit_results_only: placings_invalid' using errcode = '22023', hint = 'placings_invalid';
  end if;
  v_ord := 0;
  for v_el in select value from jsonb_array_elements(p_placings) loop
    v_ord := v_ord + 1;
    if jsonb_typeof(v_el) <> 'object' then
      raise exception 'submit_results_only: placings_invalid' using errcode = '22023', hint = 'placings_invalid';
    end if;
    -- place: a whole JSON number from 1 to 999 (ties and gaps are fine)
    if jsonb_typeof(v_el -> 'place') is distinct from 'number' then
      raise exception 'submit_results_only: placings_invalid' using errcode = '22023', hint = 'placings_invalid';
    end if;
    v_place := (v_el ->> 'place')::numeric;
    if v_place <> trunc(v_place) or v_place < 1 or v_place > 999 then
      raise exception 'submit_results_only: placings_invalid' using errcode = '22023', hint = 'placings_invalid';
    end if;
    if jsonb_typeof(v_el -> 'name') is distinct from 'string' then
      raise exception 'submit_results_only: name_required' using errcode = '22023', hint = 'name_required';
    end if;
    if jsonb_typeof(v_el -> 'team') not in ('string', 'null') or jsonb_typeof(v_el -> 'country') not in ('string', 'null') then
      raise exception 'submit_results_only: placings_invalid' using errcode = '22023', hint = 'placings_invalid';
    end if;
    v_pname := app.results_only_clean(v_el ->> 'name');
    if v_pname is null then
      raise exception 'submit_results_only: name_required' using errcode = '22023', hint = 'name_required';
    end if;
    v_team := app.results_only_clean(v_el ->> 'team');
    v_country := upper(app.results_only_clean(v_el ->> 'country'));
    if char_length(v_pname) > 120 or not app.results_only_text_ok(v_pname)
       or char_length(coalesce(v_team, '')) > 120 or not app.results_only_text_ok(v_team)
       or (v_country is not null and v_country !~ '^[A-Z]{2}$') then
      raise exception 'submit_results_only: placings_invalid' using errcode = '22023', hint = 'placings_invalid';
    end if;
    v_rows := v_rows || jsonb_build_array(jsonb_build_object(
      'place', v_place::integer, 'ord', v_ord, 'name', v_pname, 'team', v_team, 'country', v_country));
  end loop;
  select jsonb_agg(jsonb_build_object('place', r -> 'place', 'name', r -> 'name', 'team', r -> 'team', 'country', r -> 'country')
                   order by (r ->> 'place')::integer, (r ->> 'ord')::integer)
    into v_placings
    from jsonb_array_elements(v_rows) r;

  -- ---- the event: create it, or take over one of this organisation's own that is still open to change ----
  if p_event_id is null then
    insert into public.events (org_id, format, name, event_date, venue, city, status, is_test, ended_at, ended_by, ended_via)
    values (p_org_id, 'results_only', v_name, v_date, v_venue, v_city, 'concluded', false, now(), v_uid, 'concluded')
    returning * into v_ev;
  else
    select * into v_ev from public.events where id = p_event_id for update;
    if not found or v_ev.org_id <> p_org_id then
      raise exception 'submit_results_only: event not found' using errcode = '42501';
    end if;
    if v_ev.format <> 'results_only' then
      raise exception 'submit_results_only: this event is not a results-only event'
        using errcode = 'P0001', hint = 'not_results_only';
    end if;
    if v_ev.is_test then
      raise exception 'submit_results_only: a test event cannot be published'
        using errcode = 'P0001', hint = 'test_event';
    end if;
    select * into v_sub from public.results_only_submissions where event_id = p_event_id for update;
    -- an approved submission can be changed only once its public row is gone (the organiser unpublished it); it then goes
    -- through the same review gate as any new one. A withdrawn one stays closed.
    if found and not (v_sub.status in ('submitted', 'rejected')
                      or (v_sub.status = 'approved'
                          and not exists (select 1 from public.public_results r where r.event_id = p_event_id))) then
      raise exception 'submit_results_only: this submission can no longer be changed'
        using errcode = 'P0001', hint = 'submission_locked';
    end if;
    update public.events
       set name = v_name, event_date = v_date, venue = v_venue, city = v_city
     where id = v_ev.id;
  end if;

  -- ---- the review: automatic only for an organisation a platform admin has already approved once ----
  v_trusted := exists (select 1 from public.results_only_submissions x
                        where x.org_id = p_org_id and x.event_id <> v_ev.id
                          and x.status = 'approved' and not x.auto_approved and x.reviewed_by is not null);
  v_status := case when v_trusted then 'approved' else 'submitted' end;

  if v_sub.id is null then
    insert into public.results_only_submissions
      (org_id, event_id, event_name, event_date, venue, city, competition_name, placings, consent_at, consent_by, status,
       submitted_by, auto_approved, reviewed_at)
    values (p_org_id, v_ev.id, v_name, v_date, v_venue, v_city, v_comp, v_placings, now(), v_uid, v_status, v_uid, v_trusted,
            case when v_trusted then now() end)
    returning id into v_id;
  else
    update public.results_only_submissions
       set event_name = v_name, event_date = v_date, venue = v_venue, city = v_city,
           competition_name = v_comp, placings = v_placings, consent_at = now(), consent_by = v_uid,
           status = v_status, submitted_at = now(), submitted_by = v_uid, auto_approved = v_trusted,
           reviewed_at = case when v_trusted then now() end, reviewed_by = null, review_note = null
     where id = v_sub.id
    returning id into v_id;
  end if;

  if v_trusted then
    perform app.results_only_publish(v_id, v_uid);
  else
    -- a resubmission is never published until reviewed (the row was never published as 'submitted' or 'rejected'; this is belt and braces)
    delete from public.public_results where event_id = v_ev.id;
  end if;

  return jsonb_build_object('event_id', v_ev.id, 'status', v_status, 'published', v_trusted);
end;
$$;

-- ============ member read ============
create or replace function public.my_results_only_submissions(p_org_id uuid)
returns table (id uuid, event_id uuid, status text, submitted_at timestamptz, review_note text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or p_org_id is null or not app.is_org_member(p_org_id) then
    raise exception 'my_results_only_submissions: organisation not found' using errcode = '42501';
  end if;
  return query
    select s.id, s.event_id, s.status, s.submitted_at, s.review_note
      from public.results_only_submissions s
     where s.org_id = p_org_id
     order by s.submitted_at desc, s.id;
end;
$$;

-- ============ the owner's review (platform admin) ============
create or replace function public.admin_review_results_only(
  p_submission_id uuid, p_decision text, p_note text, p_expected_submitted_at timestamptz)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  s      public.results_only_submissions;
  v_note text;
begin
  perform app.require_platform_admin();
  if p_decision is null or p_decision not in ('approve', 'reject') then
    raise exception 'admin_review_results_only: decision must be approve or reject'
      using errcode = '22023', hint = 'decision_invalid';
  end if;
  v_note := app.results_only_clean(p_note);
  if v_note is not null and (char_length(v_note) > 500 or not app.results_only_text_ok(v_note)) then
    raise exception 'admin_review_results_only: note is too long' using errcode = '22023', hint = 'note_invalid';
  end if;
  select * into s from public.results_only_submissions x where x.id = p_submission_id for update;
  if not found then
    raise exception 'admin_review_results_only: no such submission' using errcode = '22023', hint = 'submission_not_found';
  end if;
  -- the admin decides on what they opened: a submission resubmitted since (a new submitted_at) is a different submission
  if p_expected_submitted_at is null or s.submitted_at is distinct from p_expected_submitted_at then
    raise exception 'admin_review_results_only: the submission changed since it was opened'
      using errcode = 'P0001', hint = 'submission_changed';
  end if;
  if s.status <> 'submitted' then
    raise exception 'admin_review_results_only: already reviewed' using errcode = 'P0001', hint = 'already_reviewed';
  end if;

  if p_decision = 'approve' then
    update public.results_only_submissions
       set status = 'approved', reviewed_at = now(), reviewed_by = auth.uid(), review_note = v_note, auto_approved = false
     where id = s.id;
    perform app.results_only_publish(s.id, auth.uid());
  else
    update public.results_only_submissions
       set status = 'rejected', reviewed_at = now(), reviewed_by = auth.uid(), review_note = v_note, auto_approved = false
     where id = s.id;
  end if;

  perform app.admin_audit('results_only.' || p_decision, s.org_id, null,
    jsonb_build_object('submission_id', s.id, 'event_id', s.event_id, 'note', v_note));
  return jsonb_build_object('submission_id', s.id, 'event_id', s.event_id,
    'status', case p_decision when 'approve' then 'approved' else 'rejected' end);
end;
$$;

-- ============ grants ============
revoke all on function public.submit_results_only(uuid, uuid, jsonb, jsonb, boolean) from public, anon, authenticated, service_role;
revoke all on function public.my_results_only_submissions(uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_review_results_only(uuid, text, text, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.submit_results_only(uuid, uuid, jsonb, jsonb, boolean) to authenticated;
grant execute on function public.my_results_only_submissions(uuid) to authenticated;
-- the admin function is executable by authenticated like every admin_*; its own gate (app.require_platform_admin) is the barrier
grant execute on function public.admin_review_results_only(uuid, text, text, timestamptz) to authenticated;
