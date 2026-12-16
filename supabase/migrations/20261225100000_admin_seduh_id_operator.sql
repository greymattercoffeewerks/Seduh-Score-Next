-- Seduh Score Next · Admin World W7: the Seduh ID operator screens (database half)
--
-- WHY. The console could only show Seduh ID as counts (D-A4; decision 7a). Merges, unlinks, disputes and privacy
-- requests were hand-written owner SQL. Owner decision 2026-12-16 (Q1 = b) amends D-A4: the platform admin may see the
-- NAMES of people who are part of an OPEN ITEM (a possible duplicate, a privacy request, a disputed result), never a
-- phone number, a score or a placing, and may not browse or search everyone.
--
-- THE (b) RULE IS ENFORCED HERE, not in the page: app.seduh_open_identities() is the only set of people any read returns,
-- and every write on an identity is refused for one outside it.
--
-- What this adds:
--   * pg_trgm (in `extensions`), for the name part of the match score.
--   * app.seduh_not_duplicate_pairs, app.seduh_privacy_requests (platform tables: `app`, RLS on, no policy, no grant).
--   * app helpers that hold the bodies of the CONVENTIONS runbooks, so owner SQL and the console run the same code:
--     app.seduh_person_unlink, app.seduh_identity_merge_apply, app.seduh_identity_opt_out.
--   * reads (STABLE, gate first, no audit row): admin_identity_queue_counts, admin_identity_candidates,
--     admin_identity_register, admin_identity_person, admin_dispute_list, admin_privacy_request_list.
--   * writes (VOLATILE, gate first, one audit row in the same transaction): admin_identity_merge,
--     admin_identity_not_duplicate, admin_identity_unlink, admin_dispute_decide, admin_privacy_request_record,
--     admin_privacy_request_step.
--
-- HONEST LIMIT of (b): recording a privacy request by Seduh number makes that person an open item, so an admin could
-- learn the name behind a number that way. Each recording writes an audit row.
--
-- rollback: (merges, unlinks, opt-outs and recorded requests are NOT undone by this; once used, do not roll back)
--   drop function if exists public.admin_privacy_request_step(bigint, text, text);
--   drop function if exists public.admin_privacy_request_record(text, integer, date, text);
--   drop function if exists public.admin_dispute_decide(bigint, text, text);
--   drop function if exists public.admin_identity_unlink(uuid, text);
--   drop function if exists public.admin_identity_not_duplicate(uuid, uuid);
--   drop function if exists public.admin_identity_merge(uuid, uuid, text);
--   drop function if exists public.admin_privacy_request_list();
--   drop function if exists public.admin_dispute_list();
--   drop function if exists public.admin_identity_person(uuid);
--   drop function if exists public.admin_identity_register();
--   drop function if exists public.admin_identity_candidates();
--   drop function if exists public.admin_identity_queue_counts();
--   drop function if exists app.seduh_identity_opt_out(uuid);
--   drop function if exists app.seduh_identity_merge_apply(uuid, uuid, uuid, text);
--   drop function if exists app.seduh_person_unlink(uuid);
--   drop function if exists app.seduh_identity_summary(uuid);
--   drop function if exists app.seduh_open_identities();
--   drop function if exists app.seduh_candidate_pairs();
--   drop table if exists app.seduh_privacy_requests;
--   drop table if exists app.seduh_not_duplicate_pairs;

create extension if not exists pg_trgm with schema extensions;

-- ============ the two tables ============

create table app.seduh_not_duplicate_pairs (
  a_id       uuid not null references app.seduh_identities (id) on delete cascade,
  b_id       uuid not null references app.seduh_identities (id) on delete cascade,
  decided_by uuid not null,
  decided_at timestamptz not null default now(),
  primary key (a_id, b_id),
  constraint seduh_not_duplicate_pairs_ordered check (a_id < b_id)
);
alter table app.seduh_not_duplicate_pairs enable row level security;
revoke all on app.seduh_not_duplicate_pairs from public, anon, authenticated, service_role;

create table app.seduh_privacy_requests (
  id              bigint generated always as identity primary key,
  identity_id     uuid not null references app.seduh_identities (id) on delete restrict,
  kind            text not null,
  received_on     date not null,
  acknowledged_at timestamptz,
  completed_at    timestamptz,
  closed_at       timestamptz,
  closed_reason   text,
  note            text,
  created_by      uuid not null,
  created_at      timestamptz not null default now(),
  constraint seduh_privacy_requests_kind_vocab check (kind in ('erasure', 'objection', 'access', 'correction')),
  constraint seduh_privacy_requests_one_end check (completed_at is null or closed_at is null),
  constraint seduh_privacy_requests_closed_reason check ((closed_at is null) = (closed_reason is null)),
  -- the text rules themselves are applied by the writers (app.seduh_clean_text); the table holds the length
  constraint seduh_privacy_requests_text check (
    (note is null or char_length(note) <= 200) and (closed_reason is null or char_length(closed_reason) <= 200))
);
create index seduh_privacy_requests_identity_idx on app.seduh_privacy_requests (identity_id);
alter table app.seduh_privacy_requests enable row level security;
revoke all on app.seduh_privacy_requests from public, anon, authenticated, service_role;
revoke all on sequence app.seduh_privacy_requests_id_seq from public, anon, authenticated, service_role;

-- ============ the match score (spec 7.4.3) ============
-- name similarity up to 60, same cafe on a linked roster entry 20, same country 10; shown from 70. There is no email
-- signal: two logins cannot share an address. `cafe_match` / `country_match` are NULL when one side holds nothing.
-- The claimed side is kept; if both or neither are claimed, the older.

create function app.seduh_candidate_pairs()
returns table (kept_id uuid, merged_id uuid, score integer, name_match text, cafe_match boolean, country_match boolean,
               both_claimed boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with ident as (
    select i.id, i.created_at,
           lower(regexp_replace(btrim(i.display_name), '\s+', ' ', 'g')) as nm,
           coalesce(i.country_code, upper(nullif(btrim(i.country), ''))) as country,
           exists (select 1 from app.seduh_accounts a where a.identity_id = i.id and a.closed_at is null) as claimed,
           exists (select 1 from app.seduh_accounts a where a.identity_id = i.id) as has_account,
           (select array_agg(distinct lower(btrim(en.cafe)))
              from public.people p join public.event_entries en on en.person_id = p.id
             where p.global_person_id = i.id and nullif(btrim(en.cafe), '') is not null) as cafes
      from app.seduh_identities i
     where i.status = 'active'
  ),
  pairs as (
    select x.id as x_id, y.id as y_id, x.created_at as x_at, y.created_at as y_at, x.claimed as x_claimed,
           y.claimed as y_claimed,
           x.has_account as x_has, y.has_account as y_has,
           extensions.similarity(x.nm, y.nm) as sim, x.nm = y.nm as same_name,
           x.cafes && y.cafes as cafe_match,
           case when x.country is null or y.country is null then null else x.country = y.country end as country_match
      from ident x join ident y on x.id < y.id and (x.country = y.country or x.cafes && y.cafes)
     where not exists (select 1 from app.seduh_not_duplicate_pairs d where d.a_id = x.id and d.b_id = y.id)
  ),
  scored as (
    select p.*, least(100, round(p.sim::numeric * 60)::integer
                    + case when p.cafe_match then 20 else 0 end
                    + case when p.country_match then 10 else 0 end) as score,
           -- x is kept when it alone has an account (a merged side may hold none), or else when it is the older
           case when p.x_has <> p.y_has then p.x_has else (p.x_at, p.x_id) <= (p.y_at, p.y_id) end as keep_x
      from pairs p
  )
  select case when s.keep_x then s.x_id else s.y_id end,
         case when s.keep_x then s.y_id else s.x_id end,
         s.score,
         case when s.same_name then 'same' when s.sim >= 0.4 then 'similar' else 'different' end,
         s.cafe_match, s.country_match, s.x_claimed and s.y_claimed
    from scored s
   where s.score >= 70
   order by s.score desc, s.x_id, s.y_id
   limit 50
$$;
revoke all on function app.seduh_candidate_pairs() from public, anon, authenticated, service_role;

-- THE (b) RULE: the only people the console may name.
create function app.seduh_open_identities()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  with pairs as materialized (select kept_id, merged_id from app.seduh_candidate_pairs())
  select kept_id from pairs
  union
  select merged_id from pairs
  union
  select r.identity_id from app.seduh_privacy_requests r where r.completed_at is null and r.closed_at is null
  union
  select a.identity_id from app.seduh_result_disputes d join app.seduh_accounts a on a.id = d.account_id
   where d.status = 'pending' and a.closed_at is null
$$;
revoke all on function app.seduh_open_identities() from public, anon, authenticated, service_role;

-- What the console draws about one person. Named fields only: no phone, no score, no placing, no event name.
create function app.seduh_identity_summary(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', i.id,
    'number', a.founding_number,
    'handle', a.handle,
    'name', i.display_name,
    'claimed', a.id is not null,
    'status', i.status,
    'country', coalesce(i.country_code, left(nullif(btrim(i.country), ''), 60)),
    'since', (i.created_at at time zone 'Asia/Brunei')::date,
    'organisations', coalesce((
      select jsonb_agg(distinct left(o.name, 120))
        from public.people p join public.orgs o on o.id = p.org_id
       where p.global_person_id = i.id), '[]'::jsonb),
    'entries', (select count(*)::integer
                  from public.people p
                  join public.event_entries en on en.person_id = p.id
                  join public.events e on e.id = en.event_id
                 where p.global_person_id = i.id and e.is_test is not true),
    'profile', case when i.status = 'opted_out' then 'opted_out'
                    when a.id is null then 'unclaimed'
                    when coalesce(s.vis_identity, 'hidden') = 'public' then 'public'
                    else 'hidden' end,
    'request_days_left', (
      select min(r.received_on + 30 - (now() at time zone 'Asia/Brunei')::date)
        from app.seduh_privacy_requests r
       where r.identity_id = i.id and r.completed_at is null and r.closed_at is null))
    from app.seduh_identities i
    left join app.seduh_accounts a on a.identity_id = i.id and a.closed_at is null
    left join app.seduh_profile_settings s on s.account_id = a.id
   where i.id = p_id
$$;
revoke all on function app.seduh_identity_summary(uuid) from public, anon, authenticated, service_role;

-- ============ the runbook bodies, shared by owner SQL and the console (CONVENTIONS rule 10) ============

-- Unlink ONE organisation's person, durably: the block lapses by itself if their phone changes.
create function app.seduh_person_unlink(p_person uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into app.person_link_blocks (person_id, phone_e164)
  select p.id, p.phone from public.people p where p.id = p_person and p.phone ~ '^\+[1-9][0-9]{7,14}$'
  on conflict (person_id) do update set phone_e164 = excluded.phone_e164, blocked_at = now();
  perform set_config('app.seduh_link_write', 'on', true);
  update public.people set global_person_id = null where id = p_person;
  perform set_config('app.seduh_link_write', '', true);
end;
$$;
revoke all on function app.seduh_person_unlink(uuid) from public, anon, authenticated, service_role;

-- Merge p_merged into p_kept. Every refusal has a stable hint; nothing is written before the last check.
create function app.seduh_identity_merge_apply(p_kept uuid, p_merged uuid, p_by uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kept   app.seduh_identities;
  v_merged app.seduh_identities;
begin
  if p_reason is null or p_reason not in ('duplicate_person', 'phone_changed', 'recycled_number', 'other') then
    raise exception 'a merge needs a reason from the list' using errcode = '22023', hint = 'reason_required';
  end if;
  if p_kept = p_merged then
    raise exception 'an identity cannot be merged into itself' using errcode = '22023', hint = 'identity_self_merge';
  end if;
  -- lock both, always in id order, so two merges cannot deadlock or cross
  perform 1 from app.seduh_identities i where i.id in (p_kept, p_merged) order by i.id for update;
  select * into v_kept from app.seduh_identities i where i.id = p_kept;
  if not found then
    raise exception 'no such identity' using errcode = '22023', hint = 'identity_not_found';
  end if;
  select * into v_merged from app.seduh_identities i where i.id = p_merged;
  if not found then
    raise exception 'no such identity' using errcode = '22023', hint = 'identity_not_found';
  end if;
  if v_kept.status = 'opted_out' or v_merged.status = 'opted_out' then
    raise exception 'an opted-out identity is never merged' using errcode = 'P0001', hint = 'identity_opted_out';
  end if;
  -- the kept side must be a live identity and the merged one not already a tombstone: with both active there is no cycle
  if v_kept.status <> 'active' or v_merged.status <> 'active' then
    raise exception 'one side is already merged' using errcode = 'P0001', hint = 'identity_cycle';
  end if;
  -- a claim in progress holds its link row: revoking waits for it, so the account check below sees its result
  update app.seduh_claim_links set revoked_at = now()
   where identity_id = p_merged and used_at is null and revoked_at is null;
  if exists (select 1 from app.seduh_accounts a where a.identity_id = p_merged) then
    if exists (select 1 from app.seduh_accounts a where a.identity_id = p_kept and a.closed_at is null)
       and exists (select 1 from app.seduh_accounts a where a.identity_id = p_merged and a.closed_at is null) then
      raise exception 'both identities are claimed accounts' using errcode = 'P0001', hint = 'identity_both_claimed';
    end if;
    raise exception 'the merged side holds an account' using errcode = 'P0001', hint = 'identity_merged_claimed';
  end if;
  if exists (select 1 from app.seduh_reserved_numbers n where n.identity_id = p_merged) then
    raise exception 'the merged side holds a reserved number' using errcode = 'P0001', hint = 'identity_merged_claimed';
  end if;
  if exists (select 1 from app.seduh_privacy_requests r
              where r.identity_id in (p_kept, p_merged) and r.completed_at is null and r.closed_at is null) then
    raise exception 'finish the privacy request first' using errcode = 'P0001', hint = 'identity_open_request';
  end if;

  perform set_config('app.seduh_link_write', 'on', true);
  update public.people set global_person_id = p_kept where global_person_id = p_merged;
  perform set_config('app.seduh_link_write', '', true);
  -- the tombstone keeps its name (a name is blanked only for an erasure or objection)
  update app.seduh_identities set status = 'merged', merged_into = p_kept where id = p_merged;
  insert into app.seduh_identity_merges (kept_id, merged_id, merged_by, reason_code) values (p_kept, p_merged, p_by, p_reason);
end;
$$;
revoke all on function app.seduh_identity_merge_apply(uuid, uuid, uuid, text) from public, anon, authenticated, service_role;

-- Erasure / objection (E1): the name is blanked everywhere in the directory, the phone stays as the suppression record.
create function app.seduh_identity_opt_out(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from app.seduh_identities i where i.id = p_id) then
    raise exception 'no such identity' using errcode = '22023', hint = 'identity_not_found';
  end if;
  update app.seduh_identities set status = 'opted_out', display_name = null
   where id = p_id and status in ('active', 'opted_out');
  update app.seduh_identities set display_name = null where id = p_id and status = 'merged';
  update app.seduh_claim_links set revoked_at = now() where identity_id = p_id and used_at is null and revoked_at is null;
  with recursive t as (
    select i.id from app.seduh_identities i where i.merged_into = p_id
    union
    select i.id from app.seduh_identities i join t on i.merged_into = t.id
  )
  update app.seduh_identities i set display_name = null from t where i.id = t.id;
end;
$$;
revoke all on function app.seduh_identity_opt_out(uuid) from public, anon, authenticated, service_role;

-- ============ reads ============

create function public.admin_identity_queue_counts()
returns table (candidates integer, candidates_strong integer, requests_open integer, oldest_days_left integer,
               disputes_pending integer, multi_org integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_platform_admin();
  return query
  with pairs as materialized (select p.score from app.seduh_candidate_pairs() p)
  select (select count(*)::integer from pairs),
         (select count(*)::integer from pairs c where c.score >= 90),
         (select count(*)::integer from app.seduh_privacy_requests r where r.completed_at is null and r.closed_at is null),
         (select min(r.received_on + 30 - (now() at time zone 'Asia/Brunei')::date)::integer
            from app.seduh_privacy_requests r where r.completed_at is null and r.closed_at is null),
         (select count(*)::integer from app.seduh_result_disputes d join app.seduh_accounts a on a.id = d.account_id
           where d.status = 'pending' and a.closed_at is null),
         -- identities linked from people in two or more organisations (a count; nobody is named)
         (select count(*)::integer from (select p.global_person_id from public.people p
            where p.global_person_id is not null group by p.global_person_id having count(distinct p.org_id) > 1) m);
end;
$$;

create function public.admin_identity_candidates()
returns table (kept jsonb, merged jsonb, score integer, name_match text, cafe_match boolean, country_match boolean,
               both_claimed boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_platform_admin();
  return query
  select app.seduh_identity_summary(c.kept_id), app.seduh_identity_summary(c.merged_id), c.score, c.name_match,
         c.cafe_match, c.country_match, c.both_claimed
    from app.seduh_candidate_pairs() c
   order by c.score desc, c.kept_id, c.merged_id;
end;
$$;

create function public.admin_identity_register()
returns table (person jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_platform_admin();
  return query
  select app.seduh_identity_summary(i.id)
    from app.seduh_identities i
   where i.id in (select o from app.seduh_open_identities() o)
   order by i.created_at desc, i.id
   limit 200;
end;
$$;

create function public.admin_identity_person(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_doc jsonb;
begin
  perform app.require_platform_admin();
  -- an id outside the open items is the same answer as one that does not exist
  if p_id is null or p_id not in (select o from app.seduh_open_identities() o) then
    raise exception 'admin_identity_person: no open item for that person'
      using errcode = '22023', hint = 'identity_not_found';
  end if;
  v_doc := app.seduh_identity_summary(p_id);
  return v_doc || jsonb_build_object('links', coalesce((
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

create function public.admin_dispute_list()
returns table (dispute_id bigint, identity_id uuid, number integer, handle text, name text, format text,
               event_date date, org_name text, reason text, opened_at timestamptz, still_matches boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_platform_admin();
  return query
  select d.id, a.identity_id, a.founding_number, a.handle, i.display_name, e.format::text, e.event_date,
         left(o.name, 120), d.reason, d.created_at,
         exists (select 1 from app.seduh_recorded_rows(a.id, a.identity_id) r
                  where r.event_id = d.event_id and r.result_key = d.result_key)
    from app.seduh_result_disputes d
    join app.seduh_accounts a on a.id = d.account_id
    join app.seduh_identities i on i.id = a.identity_id
    join public.events e on e.id = d.event_id
    join public.orgs o on o.id = e.org_id
   where d.status = 'pending' and a.closed_at is null
   order by d.created_at, d.id
   limit 100;
end;
$$;

create function public.admin_privacy_request_list()
returns table (request_id bigint, identity_id uuid, number integer, handle text, name text, kind text,
               received_on date, acknowledged_at timestamptz, ack_days_left integer, days_left integer, note text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_platform_admin();
  return query
  select r.id, r.identity_id, a.founding_number, a.handle, i.display_name, r.kind, r.received_on, r.acknowledged_at,
         (r.received_on + 10 - (now() at time zone 'Asia/Brunei')::date)::integer,
         (r.received_on + 30 - (now() at time zone 'Asia/Brunei')::date)::integer,
         r.note
    from app.seduh_privacy_requests r
    join app.seduh_identities i on i.id = r.identity_id
    left join app.seduh_accounts a on a.identity_id = i.id and a.closed_at is null
   where r.completed_at is null and r.closed_at is null
   order by r.received_on, r.id
   limit 100;
end;
$$;

-- ============ writes ============

create function public.admin_identity_merge(p_kept uuid, p_merged uuid, p_reason text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  -- only a pair the screen shows: anything else is owner SQL (the runbook)
  if p_kept is distinct from p_merged
     and not exists (select 1 from app.seduh_candidate_pairs() c
                      where (c.kept_id = p_kept and c.merged_id = p_merged)
                         or (c.kept_id = p_merged and c.merged_id = p_kept)) then
    raise exception 'admin_identity_merge: that pair is not a merge candidate'
      using errcode = '22023', hint = 'identity_not_candidate';
  end if;
  perform app.seduh_identity_merge_apply(p_kept, p_merged, auth.uid(), p_reason);
  perform app.admin_audit('identity.merge', null, null,
    jsonb_build_object('kept', p_kept, 'merged', p_merged, 'reason', p_reason));
end;
$$;

create function public.admin_identity_not_duplicate(p_a uuid, p_b uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  if not exists (select 1 from app.seduh_candidate_pairs() c
                  where (c.kept_id = p_a and c.merged_id = p_b) or (c.kept_id = p_b and c.merged_id = p_a)) then
    raise exception 'admin_identity_not_duplicate: that pair is not a merge candidate'
      using errcode = '22023', hint = 'identity_not_candidate';
  end if;
  insert into app.seduh_not_duplicate_pairs (a_id, b_id, decided_by)
  values (least(p_a, p_b), greatest(p_a, p_b), auth.uid())
  on conflict do nothing;
  perform app.admin_audit('identity.not_duplicate', null, null, jsonb_build_object('a', p_a, 'b', p_b));
end;
$$;

create function public.admin_identity_unlink(p_person uuid, p_reason text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_org      uuid;
  v_identity uuid;
begin
  perform app.require_platform_admin();
  if p_reason is null or p_reason not in ('duplicate_person', 'phone_changed', 'recycled_number', 'other') then
    raise exception 'an unlink needs a reason from the list' using errcode = '22023', hint = 'reason_required';
  end if;
  select p.org_id, p.global_person_id into v_org, v_identity from public.people p where p.id = p_person for update;
  -- a person outside the open items is the same answer as one that does not exist
  if not found or (v_identity is not null and v_identity not in (select o from app.seduh_open_identities() o)) then
    raise exception 'admin_identity_unlink: no open item for that person'
      using errcode = '22023', hint = 'person_not_found';
  end if;
  if v_identity is null then
    raise exception 'admin_identity_unlink: that person is not linked' using errcode = 'P0001', hint = 'not_linked';
  end if;
  perform app.seduh_person_unlink(p_person);
  perform app.admin_audit('identity.unlink', v_org, null, jsonb_build_object('person', p_person, 'reason', p_reason));
end;
$$;

create function public.admin_dispute_decide(p_id bigint, p_outcome text, p_note text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  d        app.seduh_result_disputes;
  v_org    uuid;
  v_person uuid;
  v_note   text;
begin
  perform app.require_platform_admin();
  if p_outcome is null or p_outcome not in ('stands', 'link_wrong') then
    raise exception 'admin_dispute_decide: unknown outcome' using errcode = '22023', hint = 'outcome_invalid';
  end if;
  v_note := app.seduh_clean_text(p_note, 200, true, 'reason_required');
  select * into d from app.seduh_result_disputes x where x.id = p_id for update;
  if not found then
    raise exception 'admin_dispute_decide: no such dispute' using errcode = '22023', hint = 'dispute_not_found';
  end if;
  if d.status <> 'pending' then
    raise exception 'admin_dispute_decide: already decided' using errcode = 'P0001', hint = 'dispute_closed';
  end if;
  -- a closed account's dispute is nobody's open item (the list leaves it out, so a write refuses it too)
  if exists (select 1 from app.seduh_accounts x where x.id = d.account_id and x.closed_at is not null) then
    raise exception 'admin_dispute_decide: no such dispute' using errcode = '22023', hint = 'dispute_not_found';
  end if;
  select e.org_id into v_org from public.events e where e.id = d.event_id;
  -- "The link is wrong": unlink every roster person this result came through (the runbook's first step)
  if p_outcome = 'link_wrong' then
    for v_person in
      select distinct en.person_id
        from app.seduh_accounts a
        join public.event_entries en on en.event_id = d.event_id
        join public.people pe on pe.id = en.person_id and pe.global_person_id = a.identity_id
       where a.id = d.account_id
         and app.seduh_result_key(en.event_id, btrim(en.display_name), coalesce(btrim(en.cafe), '')) = d.result_key
    loop
      perform app.seduh_person_unlink(v_person);
    end loop;
    -- the result may no longer match the roster (renamed since publishing): refuse while the identity is still linked
    -- to someone entered in that event, so the person is unlinked first (the person page does it)
    if exists (select 1 from app.seduh_accounts a
                 join public.people pe on pe.global_person_id = a.identity_id
                 join public.event_entries en on en.person_id = pe.id and en.event_id = d.event_id
                where a.id = d.account_id) then
      raise exception 'admin_dispute_decide: the link is still there'
        using errcode = 'P0001', hint = 'dispute_link_open';
    end if;
  end if;
  perform app.seduh_dispute_resolve(p_id, p_outcome, v_note);
  -- the note goes to the person's claim audit (above), never into the admin log
  perform app.admin_audit('dispute.decide', v_org, null, jsonb_build_object('dispute', p_id, 'outcome', p_outcome));
end;
$$;

-- By Seduh number only: there is no people search (Q1 = b). An unclaimed person's request stays owner SQL.
create function public.admin_privacy_request_record(p_kind text, p_number integer, p_received date, p_note text)
returns bigint
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_identity uuid;
  v_id       bigint;
  v_note     text;
begin
  perform app.require_platform_admin();
  if p_kind is null or p_kind not in ('erasure', 'objection', 'access', 'correction') then
    raise exception 'admin_privacy_request_record: unknown kind' using errcode = '22023', hint = 'kind_invalid';
  end if;
  if p_received is null or p_received > (now() at time zone 'Asia/Brunei')::date then
    raise exception 'admin_privacy_request_record: bad received date'
      using errcode = '22023', hint = 'received_in_future';
  end if;
  v_note := app.seduh_clean_text(p_note, 200, false, 'note_invalid');
  select a.identity_id into v_identity from app.seduh_accounts a where a.founding_number = p_number;
  if v_identity is null then
    raise exception 'admin_privacy_request_record: no such Seduh number'
      using errcode = '22023', hint = 'seduh_number_unknown';
  end if;
  insert into app.seduh_privacy_requests (identity_id, kind, received_on, note, created_by)
  values (v_identity, p_kind, p_received, v_note, auth.uid())
  returning id into v_id;
  perform app.admin_audit('privacy.request_record', null, null, jsonb_build_object('request', v_id, 'kind', p_kind));
  return v_id;
end;
$$;

create function public.admin_privacy_request_step(p_id bigint, p_step text, p_note text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r        app.seduh_privacy_requests;
  v_reason text;
begin
  perform app.require_platform_admin();
  if p_step is null or p_step not in ('acknowledge', 'complete', 'close') then
    raise exception 'admin_privacy_request_step: unknown step' using errcode = '22023', hint = 'step_invalid';
  end if;
  select * into r from app.seduh_privacy_requests x where x.id = p_id for update;
  if not found then
    raise exception 'admin_privacy_request_step: no such request' using errcode = '22023', hint = 'request_not_found';
  end if;
  if r.completed_at is not null or r.closed_at is not null then
    raise exception 'admin_privacy_request_step: already finished' using errcode = 'P0001', hint = 'request_closed';
  end if;

  if p_step = 'acknowledge' then
    if r.acknowledged_at is not null then
      return;                                  -- a no-op writes nothing
    end if;
    update app.seduh_privacy_requests set acknowledged_at = now() where id = p_id;
  elsif p_step = 'close' then
    v_reason := app.seduh_clean_text(p_note, 200, true, 'reason_required');
    update app.seduh_privacy_requests set closed_at = now(), closed_reason = v_reason where id = p_id;
  else
    if r.kind in ('erasure', 'objection') then
      -- a claimed person also has a login, entries and perhaps a photo: that is undone by owner SQL first
      -- (the identity is locked first, as a claim does, so one cannot slip in between)
      perform 1 from app.seduh_identities i where i.id = r.identity_id for update;
      if exists (select 1 from app.seduh_accounts a where a.identity_id = r.identity_id and a.closed_at is null) then
        raise exception 'admin_privacy_request_step: the account is still open'
          using errcode = 'P0001', hint = 'identity_account_open';
      end if;
      perform app.seduh_identity_opt_out(r.identity_id);
    end if;
    update app.seduh_privacy_requests set completed_at = now() where id = p_id;
  end if;

  perform app.admin_audit('privacy.request_' || p_step, null, null, jsonb_build_object('request', p_id, 'step', p_step));
end;
$$;

-- ============ grants ============

revoke all on function public.admin_identity_queue_counts() from public, anon, authenticated, service_role;
revoke all on function public.admin_identity_candidates() from public, anon, authenticated, service_role;
revoke all on function public.admin_identity_register() from public, anon, authenticated, service_role;
revoke all on function public.admin_identity_person(uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_dispute_list() from public, anon, authenticated, service_role;
revoke all on function public.admin_privacy_request_list() from public, anon, authenticated, service_role;
revoke all on function public.admin_identity_merge(uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.admin_identity_not_duplicate(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_identity_unlink(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.admin_dispute_decide(bigint, text, text) from public, anon, authenticated, service_role;
revoke all on function public.admin_privacy_request_record(text, integer, date, text) from public, anon, authenticated, service_role;
revoke all on function public.admin_privacy_request_step(bigint, text, text) from public, anon, authenticated, service_role;

grant execute on function public.admin_identity_queue_counts() to authenticated;
grant execute on function public.admin_identity_candidates() to authenticated;
grant execute on function public.admin_identity_register() to authenticated;
grant execute on function public.admin_identity_person(uuid) to authenticated;
grant execute on function public.admin_dispute_list() to authenticated;
grant execute on function public.admin_privacy_request_list() to authenticated;
grant execute on function public.admin_identity_merge(uuid, uuid, text) to authenticated;
grant execute on function public.admin_identity_not_duplicate(uuid, uuid) to authenticated;
grant execute on function public.admin_identity_unlink(uuid, text) to authenticated;
grant execute on function public.admin_dispute_decide(bigint, text, text) to authenticated;
grant execute on function public.admin_privacy_request_record(text, integer, date, text) to authenticated;
grant execute on function public.admin_privacy_request_step(bigint, text, text) to authenticated;
