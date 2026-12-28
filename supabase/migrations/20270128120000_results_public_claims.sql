-- Seduh ID claim links for SENT-IN results (phase A; docs/specs/RESULTS-PUBLIC-SUBMISSION-BRIEF.md section 9, plan
-- /mnt/project-files/specs/RESULTS-PUBLIC-CLAIM-LINKS-PLAN.md). Owner decision 25 Dec 2026. Builds on 20270127100000.
--
-- What it adds. When the owner approves a sent-in result, the Edge Function asks (service role) for claim links. Each placing gets one
-- secret token, derived from ONE per-result secret that only the sender receives (in the approval email): token_i = sha256(secret || ':' || i).
-- Only sha256(token_i) is stored, so the database cannot show a token again; the sender's links page holds the secret in its URL
-- fragment and derives each person's link in the browser. A person who ALREADY holds a Seduh ID opens their link, signs in, and
-- `seduh_claim_result` adds that placing to their own record as an ORGANISER-REPORTED entry (a protected row: the person cannot edit
-- it, only delete it). Nobody is ever matched by name. A person with no Seduh ID cannot claim yet (phase B, own review).
--
-- Contract:
--   * app.results_public_claims (owner-only, RLS on, no policy, no API grant): one row per placing; token_hash unique; claimed_account_id
--     set once; one placing per account per result; the parent (submission) is frozen.
--   * public.results_public_make_claims(p_submission_id)  SERVICE ROLE ONLY: for an APPROVED submission only, returns the per-result secret
--     ONCE (or null when claims already exist and any is claimed; unclaimed ones are replaced when called again, so the owner can re-send).
--   * public.results_claim_list(p_secret)  anon + signed-in: what a links page shows (event, date, placings as published, claimed yes/no).
--     Never a token, hash, account or email. A wrong secret is one answer (links_invalid).
--   * public.seduh_claim_result(p_token)  signed-in, opens with app.seduh_my_account(): the claim.
--   * app.seduh_self_reported_entries gains `source` (self_reported | organiser_reported) and `claim_id`; seduh_update_entry refuses an
--     organiser-reported row (not_editable); seduh_entry_json and public_seduh_profile carry provenance 'organiser_reported'.
--   * Revoking a claim is owner SQL (audited by hand in the runbook), not an API.

-- ============ the entry's source ============
alter table app.seduh_self_reported_entries
  add column source   text not null default 'self_reported',
  add column claim_id bigint;
alter table app.seduh_self_reported_entries
  add constraint seduh_entries_source_vocab check (source in ('self_reported', 'organiser_reported')),
  add constraint seduh_entries_claim_only_organiser check ((source = 'organiser_reported') = (claim_id is not null));
create unique index seduh_entries_claim_uq on app.seduh_self_reported_entries (claim_id) where claim_id is not null;

-- ============ the claims ============
create table app.results_public_claims (
  id                 bigint generated always as identity primary key,
  submission_id      uuid not null references app.results_public_submissions (id) on delete restrict,
  idx                smallint not null check (idx between 0 and 63),
  place              smallint not null check (place between 1 and 999),
  name               text not null check (char_length(name) between 1 and 120),
  token_hash         text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  links_hash         text not null check (links_hash ~ '^[0-9a-f]{64}$'),
  expires_at         timestamptz not null default now() + interval '60 days',
  claimed_account_id uuid references app.seduh_accounts (id) on delete restrict,
  claimed_at         timestamptz,
  entry_id           bigint references app.seduh_self_reported_entries (id) on delete set null,
  created_at         timestamptz not null default now(),
  unique (submission_id, idx),
  unique (token_hash),
  check ((claimed_account_id is null) = (claimed_at is null))
);
-- one placing per person per result
create unique index results_public_claims_one_per_account on app.results_public_claims (submission_id, claimed_account_id)
  where claimed_account_id is not null;
create index results_public_claims_links_idx on app.results_public_claims (links_hash);
create trigger trg_results_public_claims_parent_immutable
  before update of id, submission_id, idx, token_hash, links_hash on app.results_public_claims
  for each row execute function app.forbid_parent_change('id', 'submission_id', 'idx', 'token_hash', 'links_hash');
alter table app.results_public_claims enable row level security;
revoke all on app.results_public_claims from public, anon, authenticated, service_role;
alter table app.seduh_self_reported_entries
  add constraint seduh_entries_claim_fk foreign key (claim_id) references app.results_public_claims (id) on delete restrict;

-- ============ the entry json and the public profile carry the provenance ============
create or replace function app.seduh_entry_json(e app.seduh_self_reported_entries)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', e.id, 'year', e.year, 'competition_name', e.competition_name, 'location', e.location, 'kind', e.kind,
    'role', e.role, 'result_text', e.result_text, 'placement', e.placement, 'note', e.note,
    'provenance', case when e.source = 'organiser_reported' then 'organiser_reported' else 'self_reported' end);
$$;

create or replace function public.public_seduh_profile(p_handle text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_handle    text := lower(btrim(coalesce(p_handle, '')));
  v_acc_id    uuid;
  v_identity  uuid;
  v_found     boolean := false;
  v_name      text;
  v_country   text;
  v_founding  integer;
  v_claimed   date;
  v_vis_id    text;
  v_vis_rec   text;
  v_vis_ko    text;
  v_vis_org   text;
  v_vis_self  text;
  v_vis_crs   text;
  v_vis_caf   text;
  v_photo     text;
  v_orgrec    jsonb := '[]'::jsonb;
  v_self      jsonb := '[]'::jsonb;
  v_courses   jsonb := '[]'::jsonb;
  v_cafes     jsonb := '[]'::jsonb;
  v_ident     jsonb;
  v_results   jsonb := '[]'::jsonb;
  v_won       integer := 0;
  v_lost      integer := 0;
  v_opps      jsonb := '[]'::jsonb;
  v_ko        jsonb;
begin
  -- Input: the same SHAPE rule as the account table. The watch list is NOT consulted here (20261121100000): a handle is permanent, a
  -- term added later must never unpublish an existing profile, and a blocked handle cannot have an account anyway. Anything else gets the empty shape below.
  if v_handle ~ '^[a-z0-9](-?[a-z0-9])*$'
     and char_length(v_handle) between 3 and 30 then
    select a.id, a.identity_id, i.display_name, i.country_code, a.founding_number,
           (a.claimed_at at time zone 'UTC')::date,
           -- a missing settings row (the account trigger makes one) fails closed
           coalesce(s.vis_identity, 'hidden'), coalesce(s.vis_recorded_results, 'hidden'),
           coalesce(s.vis_knockout_record, 'hidden'),
           coalesce(s.vis_organiser_results, 'hidden'), coalesce(s.vis_self_reported_results, 'hidden'),
           coalesce(s.vis_courses, 'hidden'), coalesce(s.vis_cafe_affiliations, 'hidden'),
           ph.photo_path
      into v_acc_id, v_identity, v_name, v_country, v_founding, v_claimed, v_vis_id, v_vis_rec, v_vis_ko, v_vis_org, v_vis_self,
           v_vis_crs, v_vis_caf, v_photo
      from app.seduh_accounts a
      join app.seduh_identities i on i.id = a.identity_id
      left join app.seduh_profile_settings s on s.account_id = a.id
      left join app.seduh_account_photos ph on ph.account_id = a.id
     where a.handle = v_handle
       and a.closed_at is null
       and a.adult_attested_at is not null
       and i.status = 'active';
    v_found := found;
  end if;

  if not v_found then
    return jsonb_build_object(
      'has_profile', false,
      'handle', null,
      'identity', jsonb_build_object('display_name', null, 'country_code', null, 'founding_number', null,
                                     'claimed_on', null, 'photo_url', null),
      'recorded_results', '[]'::jsonb,
      'knockout_record', jsonb_build_object('won', 0, 'lost', 0, 'opponents', '[]'::jsonb),
      'organiser_records', '[]'::jsonb,
      'self_reported', '[]'::jsonb,
      'courses', '[]'::jsonb,
      'judging_roles', '[]'::jsonb,
      'cafe_affiliations', '[]'::jsonb);
  end if;

  -- Identity block: public or hidden. A hidden block has the same keys, all null.
  if v_vis_id = 'public' then
    v_ident := jsonb_build_object('display_name', v_name, 'country_code', v_country, 'founding_number', v_founding,
                                  'claimed_on', v_claimed,
                                  -- C2: a RELATIVE path under the project's public Storage; the page prefixes its own Supabase URL
                                  'photo_url', case when v_photo is not null then app.seduh_photo_url(v_photo) end);
  else
    v_ident := jsonb_build_object('display_name', null, 'country_code', null, 'founding_number', null,
                                  'claimed_on', null, 'photo_url', null);
  end if;

  -- ============ recorded results (Cup Taster and Throwdown, from the published payload) ============
  -- The query is app.seduh_recorded_rows (the rule of the archive feed). A result the person disputed ("This isn't mine", T-ID2.NM)
  -- is dropped here at once, whatever its status; the event's own results page is not affected.
  if v_vis_rec = 'public' then
    v_results := app.seduh_recorded_results(v_acc_id, v_identity, false);
  end if;

  -- ============ knockout record (Throwdown, from the published payload only) ============
  -- app.seduh_knockout_record reads the `matches` of a published Throwdown payload (never td_matches), so the profile shows no more
  -- than the public results already hold. A hidden setting (anything but 'public') keeps the zeros.
  if v_vis_ko = 'public' then
    v_ko := app.seduh_knockout_record(v_acc_id, v_identity);
    v_won := (v_ko ->> 'won')::integer;
    v_lost := (v_ko ->> 'lost')::integer;
    v_opps := v_ko -> 'opponents';
  end if;

  -- ============ organiser records: the person's TEAM LINKS (20261122100000) ============
  -- The team result is the organiser's ("organiser_archive"); the membership is the person's own claim until the owner confirms
  -- it ('self_reported' or 'confirmed'). Only a LISTED team result shows (an unlisted row is a complete removal). 'organisers'
  -- is hidden to an anonymous caller. No id, no internal key.
  if v_vis_org = 'public' then
    select coalesce(jsonb_agg(
             jsonb_build_object(
               'competition', h.competition, 'competition_name', h.competition_name, 'edition_year', h.edition_year,
               'team_name', h.team_name, 'country_code', h.country_code, 'stage_reached', h.stage_reached,
               'placement', h.placement, 'role', m.role, 'membership', m.status, 'provenance', 'organiser_archive')
             order by h.edition_year desc, h.competition, h.team_name), '[]'::jsonb)
      into v_orgrec
      from app.seduh_team_memberships m
      join app.historical_results h on h.id = m.result_id
     where m.account_id = v_acc_id and h.listed;
  end if;

  -- ============ self-reported entries (20261122100000): never "recorded", always labelled ============
  if v_vis_self = 'public' then
    select coalesce(jsonb_agg(
             jsonb_build_object(
               'year', e.year, 'competition_name', e.competition_name, 'location', e.location, 'kind', e.kind,
               'role', e.role, 'result_text', e.result_text, 'placement', e.placement, 'note', e.note,
               'provenance', case when e.source = 'organiser_reported' then 'organiser_reported' else 'self_reported' end)
             order by e.year desc, e.created_at desc, e.id desc), '[]'::jsonb)
      into v_self
      from app.seduh_self_reported_entries e
     where e.account_id = v_acc_id;
  end if;

  -- ============ courses (this migration): only while vis_courses = 'public'; no id; `current` is decided here, in SQL ============
  if v_vis_crs = 'public' then
    select coalesce(jsonb_agg(
             jsonb_build_object(
               'title', c.title, 'provider', c.provider, 'completed_year', c.completed_year,
               'valid_until_year', c.valid_until_year, 'level', c.level, 'note', c.note,
               'current', app.seduh_course_current(c.valid_until_year),
               -- the card's certificate: only one, only while current (the page draws the "Certified" line from this flag)
               'on_card', c.on_card and app.seduh_course_current(c.valid_until_year),
               'status', c.status, 'confirmed_by', c.confirmed_by, 'provenance', 'self_reported')
             order by c.completed_year desc, c.created_at desc, c.id desc), '[]'::jsonb)
      into v_courses
      from app.seduh_courses c
     where c.account_id = v_acc_id;
  end if;

  -- CAFE LINKS (T-ID2.CF1): shown only while the account is in the café pilot AND vis_cafe_affiliations is public. A café name is
  -- the person's own words; `status` says whether the café has confirmed it (nothing writes 'confirmed' yet).
  if v_vis_caf = 'public' and app.seduh_cafe_pilot_account(v_acc_id) then
    select coalesce(jsonb_agg(jsonb_build_object('name', c.cafe_name, 'role', c.role, 'status', c.status)
                              order by c.created_at, c.id), '[]'::jsonb)
      into v_cafes
      from app.seduh_cafe_links c
     where c.account_id = v_acc_id;
  end if;

  return jsonb_build_object(
    'has_profile', true,
    'handle', v_handle,
    'identity', v_ident,
    'recorded_results', v_results,
    'knockout_record', jsonb_build_object('won', coalesce(v_won, 0), 'lost', coalesce(v_lost, 0), 'opponents', v_opps),
    'organiser_records', v_orgrec,
    'self_reported', v_self,
    'courses', v_courses,
    'judging_roles', '[]'::jsonb,       -- SEAM: needs a judge-to-identity link (BTC judges have no people row)
    'cafe_affiliations', v_cafes);
end;
$$;

-- a person cannot rewrite an entry the organiser's result produced (they can still delete it from their own record)
create or replace function public.seduh_update_entry(
  p_entry_id bigint, p_year integer, p_competition_name text, p_kind text, p_location text default null,
  p_role text default null, p_result_text text default null, p_placement integer default null, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_acct  uuid := app.seduh_my_account(true);
  c       jsonb := app.seduh_entry_clean(p_year, p_competition_name, p_kind, p_location, p_role, p_result_text, p_placement, p_note);
  e       app.seduh_self_reported_entries;
begin
  update app.seduh_self_reported_entries
     set year = (c ->> 'year')::smallint, competition_name = c ->> 'competition_name', location = c ->> 'location',
         kind = c ->> 'kind', role = c ->> 'role', result_text = c ->> 'result_text',
         placement = (c ->> 'placement')::smallint, note = c ->> 'note'
   where id = p_entry_id and account_id = v_acct and source = 'self_reported'
  returning * into e;
  if not found then
    if exists (select 1 from app.seduh_self_reported_entries where id = p_entry_id and account_id = v_acct) then
      raise exception 'That entry came from an organiser''s result and cannot be edited.' using errcode = 'P0001', hint = 'not_editable';
    end if;
    raise exception 'That entry was not found.' using errcode = 'P0001', hint = 'not_found';
  end if;
  return app.seduh_entry_json(e);
end;
$$;

-- ============ the service-role door: make the links when a result is approved ============
create or replace function public.results_public_make_claims(p_submission_id uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  s        app.results_public_submissions;
  v_secret text;
  v_links  text;
  v_pl     jsonb;
  v_n      integer;
  v_i      integer;
  v_token  text;
begin
  select * into s from app.results_public_submissions where id = p_submission_id for update;
  if not found or s.status <> 'approved' then
    raise exception 'results_public_make_claims: not approved' using errcode = 'P0001', hint = 'not_approved';
  end if;
  -- claims already handed out: the secret cannot be shown again, and a claimed row must stay as it is
  if exists (select 1 from app.results_public_claims where submission_id = s.id and claimed_account_id is not null) then
    return null;
  end if;
  delete from app.results_public_claims where submission_id = s.id;
  v_pl := s.placings;
  v_n := jsonb_array_length(v_pl);
  v_secret := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_links := encode(sha256(convert_to(v_secret, 'UTF8')), 'hex');
  for v_i in 0 .. v_n - 1 loop
    v_token := encode(sha256(convert_to(v_secret || ':' || v_i::text, 'UTF8')), 'hex');
    insert into app.results_public_claims (submission_id, idx, place, name, token_hash, links_hash)
    values (s.id, v_i, (v_pl -> v_i ->> 'place')::smallint, v_pl -> v_i ->> 'name',
            encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), v_links);
  end loop;
  return v_secret;
end;
$$;
revoke all on function public.results_public_make_claims(uuid) from public, anon, authenticated, service_role;
grant execute on function public.results_public_make_claims(uuid) to service_role;

-- ============ the sender's links page ============
create or replace function public.results_claim_list(p_secret text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_links text;
  s       app.results_public_submissions;
begin
  if p_secret is null or p_secret !~ '^[0-9a-f]{64}$' then
    raise exception 'results_claim_list: invalid' using errcode = 'P0001', hint = 'links_invalid';
  end if;
  v_links := encode(sha256(convert_to(p_secret, 'UTF8')), 'hex');
  select x.* into s from app.results_public_submissions x
   where x.id = (select c.submission_id from app.results_public_claims c where c.links_hash = v_links limit 1)
     and x.status = 'approved';
  if not found then
    raise exception 'results_claim_list: invalid' using errcode = 'P0001', hint = 'links_invalid';
  end if;
  return jsonb_build_object(
    'event_name', s.event_name, 'event_date', s.event_date, 'organiser_name', s.organiser_name,
    'placings', (select coalesce(jsonb_agg(jsonb_build_object('idx', c.idx, 'place', c.place, 'name', c.name,
                   'claimed', c.claimed_account_id is not null, 'expired', c.expires_at <= now()) order by c.idx), '[]'::jsonb)
                   from app.results_public_claims c where c.submission_id = s.id));
end;
$$;
revoke all on function public.results_claim_list(text) from public, anon, authenticated, service_role;
grant execute on function public.results_claim_list(text) to anon, authenticated;

-- ============ the person's claim ============
create or replace function public.seduh_claim_result(p_token text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_acct  uuid := app.seduh_my_account(true);
  c       app.results_public_claims;
  s       app.results_public_submissions;
  e       app.seduh_self_reported_entries;
  v_year  integer;
  v_text  text;
  v_vis   text;
  v_name  text;
  v_loc   text;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'seduh_claim_result: invalid' using errcode = 'P0001', hint = 'link_invalid';
  end if;
  select * into c from app.results_public_claims where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') for update;
  if not found then
    raise exception 'seduh_claim_result: invalid' using errcode = 'P0001', hint = 'link_invalid';
  end if;
  select * into s from app.results_public_submissions where id = c.submission_id;
  if s.status <> 'approved' then
    raise exception 'seduh_claim_result: unavailable' using errcode = 'P0001', hint = 'result_unavailable';
  end if;
  if c.claimed_account_id is not null then
    if c.claimed_account_id = v_acct and c.entry_id is not null then
      select * into e from app.seduh_self_reported_entries where id = c.entry_id;
      return jsonb_build_object('entry', app.seduh_entry_json(e), 'already', true, 'visible', null);
    end if;
    raise exception 'seduh_claim_result: used' using errcode = 'P0001', hint = 'link_used';
  end if;
  if c.expires_at <= now() then
    raise exception 'seduh_claim_result: expired' using errcode = 'P0001', hint = 'link_expired';
  end if;
  if exists (select 1 from app.results_public_claims where submission_id = c.submission_id and claimed_account_id = v_acct) then
    raise exception 'seduh_claim_result: one per result' using errcode = 'P0001', hint = 'already_claimed_here';
  end if;
  v_year := coalesce(extract(year from s.event_date)::integer, extract(year from s.created_at)::integer);
  v_text := c.place::text || case
              when c.place % 100 between 11 and 13 then 'th'
              when c.place % 10 = 1 then 'st' when c.place % 10 = 2 then 'nd' when c.place % 10 = 3 then 'rd' else 'th' end
            || ' place';
  -- the submission's text rules are looser than the entries table's (zero-width characters, trailing space after a cut), so clean it
  -- the way the entry check wants it instead of letting every claim of this result fail with a check violation
  v_name := nullif(btrim(regexp_replace(left(coalesce(s.competition_name, s.event_name), 120),
    E'[[:cntrl:]\\u00AD\\u061C\\u200B-\\u200F\\u2028-\\u202E\\u2060-\\u2069\\uFEFF\\U000E0000-\\U000E007F]', '', 'g')), '');
  v_loc := nullif(btrim(regexp_replace(left(s.city, 80),
    E'[[:cntrl:]\\u00AD\\u061C\\u200B-\\u200F\\u2028-\\u202E\\u2060-\\u2069\\uFEFF\\U000E0000-\\U000E007F]', '', 'g')), '');
  insert into app.seduh_self_reported_entries
    (account_id, year, competition_name, location, kind, result_text, placement, source, claim_id)
  values (v_acct, v_year, coalesce(v_name, 'Sent-in result'), v_loc, 'competed', v_text,
          case when c.place <= 500 then c.place end, 'organiser_reported', c.id)
  returning * into e;
  update app.results_public_claims set claimed_account_id = v_acct, claimed_at = now(), entry_id = e.id where id = c.id;
  select coalesce(st.vis_self_reported_results, 'hidden') into v_vis from app.seduh_profile_settings st where st.account_id = v_acct;
  return jsonb_build_object('entry', app.seduh_entry_json(e), 'already', false, 'visible', coalesce(v_vis, 'hidden') = 'public');
end;
$$;
revoke all on function public.seduh_claim_result(text) from public, anon, authenticated, service_role;
grant execute on function public.seduh_claim_result(text) to authenticated;

-- rollback:
--   drop function if exists public.seduh_claim_result(text);
--   drop function if exists public.results_claim_list(text);
--   drop function if exists public.results_public_make_claims(uuid);
--   delete from app.seduh_self_reported_entries where source = 'organiser_reported';
--   alter table app.seduh_self_reported_entries drop constraint if exists seduh_entries_claim_fk;
--   drop table if exists app.results_public_claims;
--   drop index if exists app.seduh_entries_claim_uq;
--   alter table app.seduh_self_reported_entries drop constraint if exists seduh_entries_claim_only_organiser;
--   alter table app.seduh_self_reported_entries drop constraint if exists seduh_entries_source_vocab;
--   create or replace function app.seduh_entry_json(e app.seduh_self_reported_entries)
--   returns jsonb
--   language sql
--   immutable
--   set search_path = ''
--   as $$
--     select jsonb_build_object(
--       'id', e.id, 'year', e.year, 'competition_name', e.competition_name, 'location', e.location, 'kind', e.kind,
--       'role', e.role, 'result_text', e.result_text, 'placement', e.placement, 'note', e.note,
--       'provenance', 'self_reported');
--   $$;
--   -- seduh_update_entry: the original body (without the source filter)
--   create or replace function public.seduh_update_entry(
--     p_entry_id bigint, p_year integer, p_competition_name text, p_kind text, p_location text default null,
--     p_role text default null, p_result_text text default null, p_placement integer default null, p_note text default null)
--   returns jsonb language plpgsql security definer set search_path = '' as $$
--   declare
--     v_acct  uuid := app.seduh_my_account(true);
--     c       jsonb := app.seduh_entry_clean(p_year, p_competition_name, p_kind, p_location, p_role, p_result_text, p_placement, p_note);
--     e       app.seduh_self_reported_entries;
--   begin
--     update app.seduh_self_reported_entries
--        set year = (c ->> 'year')::smallint, competition_name = c ->> 'competition_name', location = c ->> 'location',
--            kind = c ->> 'kind', role = c ->> 'role', result_text = c ->> 'result_text',
--            placement = (c ->> 'placement')::smallint, note = c ->> 'note'
--      where id = p_entry_id and account_id = v_acct
--     returning * into e;
--     if not found then
--       raise exception 'That entry was not found.' using errcode = 'P0001', hint = 'not_found';
--     end if;
--     return app.seduh_entry_json(e);
--   end;
--   $$;
--   -- public.public_seduh_profile: the body from 20270123100000_seduh_cafe_links.sql, unchanged
--   create or replace function public.public_seduh_profile(p_handle text)
--   returns jsonb
--   language plpgsql
--   stable
--   security definer
--   set search_path = ''
--   as $$
--   declare
--     v_handle    text := lower(btrim(coalesce(p_handle, '')));
--     v_acc_id    uuid;
--     v_identity  uuid;
--     v_found     boolean := false;
--     v_name      text;
--     v_country   text;
--     v_founding  integer;
--     v_claimed   date;
--     v_vis_id    text;
--     v_vis_rec   text;
--     v_vis_ko    text;
--     v_vis_org   text;
--     v_vis_self  text;
--     v_vis_crs   text;
--     v_vis_caf   text;
--     v_photo     text;
--     v_orgrec    jsonb := '[]'::jsonb;
--     v_self      jsonb := '[]'::jsonb;
--     v_courses   jsonb := '[]'::jsonb;
--     v_cafes     jsonb := '[]'::jsonb;
--     v_ident     jsonb;
--     v_results   jsonb := '[]'::jsonb;
--     v_won       integer := 0;
--     v_lost      integer := 0;
--     v_opps      jsonb := '[]'::jsonb;
--     v_ko        jsonb;
--   begin
--     -- Input: the same SHAPE rule as the account table. The watch list is NOT consulted here (20261121100000): a handle is permanent, a
--     -- term added later must never unpublish an existing profile, and a blocked handle cannot have an account anyway. Anything else gets the empty shape below.
--     if v_handle ~ '^[a-z0-9](-?[a-z0-9])*$'
--        and char_length(v_handle) between 3 and 30 then
--       select a.id, a.identity_id, i.display_name, i.country_code, a.founding_number,
--              (a.claimed_at at time zone 'UTC')::date,
--              -- a missing settings row (the account trigger makes one) fails closed
--              coalesce(s.vis_identity, 'hidden'), coalesce(s.vis_recorded_results, 'hidden'),
--              coalesce(s.vis_knockout_record, 'hidden'),
--              coalesce(s.vis_organiser_results, 'hidden'), coalesce(s.vis_self_reported_results, 'hidden'),
--              coalesce(s.vis_courses, 'hidden'), coalesce(s.vis_cafe_affiliations, 'hidden'),
--              ph.photo_path
--         into v_acc_id, v_identity, v_name, v_country, v_founding, v_claimed, v_vis_id, v_vis_rec, v_vis_ko, v_vis_org, v_vis_self,
--              v_vis_crs, v_vis_caf, v_photo
--         from app.seduh_accounts a
--         join app.seduh_identities i on i.id = a.identity_id
--         left join app.seduh_profile_settings s on s.account_id = a.id
--         left join app.seduh_account_photos ph on ph.account_id = a.id
--        where a.handle = v_handle
--          and a.closed_at is null
--          and a.adult_attested_at is not null
--          and i.status = 'active';
--       v_found := found;
--     end if;
--
--     if not v_found then
--       return jsonb_build_object(
--         'has_profile', false,
--         'handle', null,
--         'identity', jsonb_build_object('display_name', null, 'country_code', null, 'founding_number', null,
--                                        'claimed_on', null, 'photo_url', null),
--         'recorded_results', '[]'::jsonb,
--         'knockout_record', jsonb_build_object('won', 0, 'lost', 0, 'opponents', '[]'::jsonb),
--         'organiser_records', '[]'::jsonb,
--         'self_reported', '[]'::jsonb,
--         'courses', '[]'::jsonb,
--         'judging_roles', '[]'::jsonb,
--         'cafe_affiliations', '[]'::jsonb);
--     end if;
--
--     -- Identity block: public or hidden. A hidden block has the same keys, all null.
--     if v_vis_id = 'public' then
--       v_ident := jsonb_build_object('display_name', v_name, 'country_code', v_country, 'founding_number', v_founding,
--                                     'claimed_on', v_claimed,
--                                     -- C2: a RELATIVE path under the project's public Storage; the page prefixes its own Supabase URL
--                                     'photo_url', case when v_photo is not null then app.seduh_photo_url(v_photo) end);
--     else
--       v_ident := jsonb_build_object('display_name', null, 'country_code', null, 'founding_number', null,
--                                     'claimed_on', null, 'photo_url', null);
--     end if;
--
--     -- ============ recorded results (Cup Taster and Throwdown, from the published payload) ============
--     -- The query is app.seduh_recorded_rows (the rule of the archive feed). A result the person disputed ("This isn't mine", T-ID2.NM)
--     -- is dropped here at once, whatever its status; the event's own results page is not affected.
--     if v_vis_rec = 'public' then
--       v_results := app.seduh_recorded_results(v_acc_id, v_identity, false);
--     end if;
--
--     -- ============ knockout record (Throwdown, from the published payload only) ============
--     -- app.seduh_knockout_record reads the `matches` of a published Throwdown payload (never td_matches), so the profile shows no more
--     -- than the public results already hold. A hidden setting (anything but 'public') keeps the zeros.
--     if v_vis_ko = 'public' then
--       v_ko := app.seduh_knockout_record(v_acc_id, v_identity);
--       v_won := (v_ko ->> 'won')::integer;
--       v_lost := (v_ko ->> 'lost')::integer;
--       v_opps := v_ko -> 'opponents';
--     end if;
--
--     -- ============ organiser records: the person's TEAM LINKS (20261122100000) ============
--     -- The team result is the organiser's ("organiser_archive"); the membership is the person's own claim until the owner confirms
--     -- it ('self_reported' or 'confirmed'). Only a LISTED team result shows (an unlisted row is a complete removal). 'organisers'
--     -- is hidden to an anonymous caller. No id, no internal key.
--     if v_vis_org = 'public' then
--       select coalesce(jsonb_agg(
--                jsonb_build_object(
--                  'competition', h.competition, 'competition_name', h.competition_name, 'edition_year', h.edition_year,
--                  'team_name', h.team_name, 'country_code', h.country_code, 'stage_reached', h.stage_reached,
--                  'placement', h.placement, 'role', m.role, 'membership', m.status, 'provenance', 'organiser_archive')
--                order by h.edition_year desc, h.competition, h.team_name), '[]'::jsonb)
--         into v_orgrec
--         from app.seduh_team_memberships m
--         join app.historical_results h on h.id = m.result_id
--        where m.account_id = v_acc_id and h.listed;
--     end if;
--
--     -- ============ self-reported entries (20261122100000): never "recorded", always labelled ============
--     if v_vis_self = 'public' then
--       select coalesce(jsonb_agg(
--                jsonb_build_object(
--                  'year', e.year, 'competition_name', e.competition_name, 'location', e.location, 'kind', e.kind,
--                  'role', e.role, 'result_text', e.result_text, 'placement', e.placement, 'note', e.note,
--                  'provenance', 'self_reported')
--                order by e.year desc, e.created_at desc, e.id desc), '[]'::jsonb)
--         into v_self
--         from app.seduh_self_reported_entries e
--        where e.account_id = v_acc_id;
--     end if;
--
--     -- ============ courses (this migration): only while vis_courses = 'public'; no id; `current` is decided here, in SQL ============
--     if v_vis_crs = 'public' then
--       select coalesce(jsonb_agg(
--                jsonb_build_object(
--                  'title', c.title, 'provider', c.provider, 'completed_year', c.completed_year,
--                  'valid_until_year', c.valid_until_year, 'level', c.level, 'note', c.note,
--                  'current', app.seduh_course_current(c.valid_until_year),
--                  -- the card's certificate: only one, only while current (the page draws the "Certified" line from this flag)
--                  'on_card', c.on_card and app.seduh_course_current(c.valid_until_year),
--                  'status', c.status, 'confirmed_by', c.confirmed_by, 'provenance', 'self_reported')
--                order by c.completed_year desc, c.created_at desc, c.id desc), '[]'::jsonb)
--         into v_courses
--         from app.seduh_courses c
--        where c.account_id = v_acc_id;
--     end if;
--
--     -- CAFE LINKS (T-ID2.CF1): shown only while the account is in the café pilot AND vis_cafe_affiliations is public. A café name is
--     -- the person's own words; `status` says whether the café has confirmed it (nothing writes 'confirmed' yet).
--     if v_vis_caf = 'public' and app.seduh_cafe_pilot_account(v_acc_id) then
--       select coalesce(jsonb_agg(jsonb_build_object('name', c.cafe_name, 'role', c.role, 'status', c.status)
--                                 order by c.created_at, c.id), '[]'::jsonb)
--         into v_cafes
--         from app.seduh_cafe_links c
--        where c.account_id = v_acc_id;
--     end if;
--
--     return jsonb_build_object(
--       'has_profile', true,
--       'handle', v_handle,
--       'identity', v_ident,
--       'recorded_results', v_results,
--       'knockout_record', jsonb_build_object('won', coalesce(v_won, 0), 'lost', coalesce(v_lost, 0), 'opponents', v_opps),
--       'organiser_records', v_orgrec,
--       'self_reported', v_self,
--       'courses', v_courses,
--       'judging_roles', '[]'::jsonb,       -- SEAM: needs a judge-to-identity link (BTC judges have no people row)
--       'cafe_affiliations', v_cafes);
--   end;
--   $$;
--   -- the columns go last, after the restored functions no longer name them
--   alter table app.seduh_self_reported_entries drop column if exists claim_id, drop column if exists source;
