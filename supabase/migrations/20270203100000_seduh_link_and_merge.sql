-- Seduh Score Next · "Link my results" and merging two Seduh IDs (January 2027)
--
-- A person with a Seduh ID asks; a platform admin decides; nothing moves until then.
--   * results: "I competed under this phone number". The number is matched at once and never stored. The answer is the same
--     whether it matched or not, so the form cannot be used to find out who has a Seduh ID.
--   * account: "these two IDs are both me". The second ID is proved by a short-lived code made while signed in to it.
-- Approval of `results` is the existing identity merge (the phone identity must still be unclaimed). Approval of `account`
-- moves everything onto the kept account and closes the other, whose handle and number are never reused.
--
-- rollback:
--   drop function public.admin_link_request_decide(bigint, text, text);
--   drop function public.admin_link_requests();
--   drop function public.seduh_withdraw_link_request(bigint);
--   drop function public.seduh_my_link_requests();
--   drop function public.seduh_ask_merge(text);
--   drop function public.seduh_merge_code();
--   drop function public.seduh_ask_link_results(text);
--   drop function app.seduh_link_request_room(uuid);
--   drop function app.seduh_stricter(text, text);
--   drop function app.seduh_move_rows(regclass, text, uuid, uuid);
--   drop function app.seduh_account_merge_apply(uuid, uuid, uuid);
--   drop table app.seduh_merge_codes, app.seduh_link_requests;
--   (a merge already approved is data: it is not undone by dropping these)

create table app.seduh_link_requests (
  id                bigint generated always as identity primary key,
  account_id        uuid not null references app.seduh_accounts (id) on delete restrict,
  kind              text not null,
  other_identity_id uuid references app.seduh_identities (id) on delete restrict,
  -- `account` requests: the exact account the code proved (an identity can change hands through undo and re-claim)
  other_account_id  uuid references app.seduh_accounts (id) on delete restrict,
  status            text not null default 'pending',
  created_at        timestamptz not null default now(),
  decided_at        timestamptz,
  decided_by        uuid,
  constraint seduh_link_requests_kind_vocab check (kind in ('results', 'account')),
  constraint seduh_link_requests_status_vocab check (status in ('pending', 'approved', 'rejected', 'withdrawn')),
  constraint seduh_link_requests_decided_shape check ((status = 'pending') = (decided_at is null)),
  constraint seduh_link_requests_account_has_other
    check ((kind = 'account') = (other_account_id is not null) and (kind <> 'account' or other_identity_id is not null))
);
create unique index seduh_link_requests_one_pending_idx on app.seduh_link_requests (account_id) where status = 'pending';
create index seduh_link_requests_account_idx on app.seduh_link_requests (account_id, created_at desc);
create index seduh_link_requests_other_idx on app.seduh_link_requests (other_identity_id);
create trigger trg_seduh_link_requests_freeze before update of id, account_id, other_identity_id, other_account_id on app.seduh_link_requests
  for each row execute function app.forbid_parent_change('id', 'account_id', 'other_identity_id', 'other_account_id');
alter table app.seduh_link_requests enable row level security;
revoke all on app.seduh_link_requests from public, anon, authenticated, service_role;
revoke all on sequence app.seduh_link_requests_id_seq from public, anon, authenticated, service_role;

create table app.seduh_merge_codes (
  account_id uuid primary key references app.seduh_accounts (id) on delete cascade,
  digest     text not null,
  expires_at timestamptz not null
);
create index seduh_merge_codes_digest_idx on app.seduh_merge_codes (digest);
alter table app.seduh_merge_codes enable row level security;
revoke all on app.seduh_merge_codes from public, anon, authenticated, service_role;

-- at most one request waiting, and five in thirty days (each `results` request is a guess at a phone number)
create function app.seduh_link_request_room(p_account uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from app.seduh_link_requests r where r.account_id = p_account and r.status = 'pending') then
    raise exception 'You already have a request waiting.' using errcode = 'P0001', hint = 'link_request_waiting';
  end if;
  if (select count(*) from app.seduh_link_requests r
       where r.account_id = p_account and r.created_at > now() - interval '30 days') >= 5 then
    raise exception 'Too many requests. Please try again next month.' using errcode = 'P0001', hint = 'link_request_limit';
  end if;
end $$;
revoke all on function app.seduh_link_request_room(uuid) from public, anon, authenticated, service_role;

create function public.seduh_ask_link_results(p_phone text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_account uuid := app.seduh_my_account(true);
  v_phone   text := regexp_replace(coalesce(p_phone, ''), '[ ().-]', '', 'g');
  v_other   uuid;
begin
  if v_phone !~ '^\+[1-9][0-9]{7,14}$' then
    raise exception 'Enter the number with its country code, like +673 812 3456.' using errcode = 'P0001', hint = 'phone_invalid';
  end if;
  perform app.seduh_link_request_room(v_account);
  -- a number on an identity already merged away leads to the one that survived it
  select i.id into v_other from app.seduh_identities n
    join app.seduh_identities i on i.id = coalesce(n.merged_into, n.id)
   where n.phone_e164 = v_phone and i.status = 'active'
     and i.id <> (select a.identity_id from app.seduh_accounts a where a.id = v_account)
     and not exists (select 1 from app.seduh_accounts a where a.identity_id = i.id);
  insert into app.seduh_link_requests (account_id, kind, other_identity_id) values (v_account, 'results', v_other);
  return jsonb_build_object('status', 'sent');
end $$;

create function public.seduh_merge_code() returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_account uuid := app.seduh_my_account(true);
  v_code    text := upper(encode(extensions.gen_random_bytes(6), 'hex'));
begin
  insert into app.seduh_merge_codes (account_id, digest, expires_at)
  values (v_account, encode(sha256(convert_to('seduh-merge:' || v_code, 'UTF8')), 'hex'), now() + interval '30 minutes')
  on conflict (account_id) do update set digest = excluded.digest, expires_at = excluded.expires_at;
  return v_code;
end $$;

create function public.seduh_ask_merge(p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_account uuid := app.seduh_my_account(true);
  v_code    text := upper(regexp_replace(coalesce(p_code, ''), '[^0-9A-Za-z]', '', 'g'));
  v_digest  text;
  v_other   uuid;
  v_identity uuid;
begin
  perform app.seduh_link_request_room(v_account);
  v_digest := encode(sha256(convert_to('seduh-merge:' || v_code, 'UTF8')), 'hex');
  select c.account_id into v_other from app.seduh_merge_codes c where c.digest = v_digest and c.expires_at > now() for update;
  if v_other = v_account then
    raise exception 'That code is from this same Seduh ID. Make it on the other one.' using errcode = 'P0001', hint = 'merge_same_account';
  end if;
  select a.identity_id into v_identity from app.seduh_accounts a where a.id = v_other and a.closed_at is null;
  if v_identity is null then
    raise exception 'That code is not valid or has expired.' using errcode = 'P0001', hint = 'merge_code_invalid';
  end if;
  delete from app.seduh_merge_codes where account_id = v_other;
  insert into app.seduh_link_requests (account_id, kind, other_identity_id, other_account_id)
  values (v_account, 'account', v_identity, v_other);
  return jsonb_build_object('status', 'sent');
end $$;

create function public.seduh_my_link_requests() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_account uuid := app.seduh_my_account();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'kind', r.kind, 'status', r.status, 'created_at', r.created_at,
      -- only for `account`: the person proved they hold that one
      'other_handle', case when r.kind = 'account' then o.handle end
    ) order by r.created_at desc), '[]'::jsonb)
    from app.seduh_link_requests r
    left join app.seduh_accounts o on o.id = r.other_account_id
   where r.account_id = v_account);
end $$;

create function public.seduh_withdraw_link_request(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_account uuid := app.seduh_my_account(true);
begin
  update app.seduh_link_requests set status = 'withdrawn', decided_at = now()
   where id = p_id and account_id = v_account and status = 'pending';
  if not found then
    raise exception 'That request is no longer waiting.' using errcode = 'P0001', hint = 'link_request_closed';
  end if;
end $$;

-- Two claimed Seduh IDs into one. The account tables freeze account_id, so rows are copied to the kept account and the
-- originals deleted. The kept account's handle, number, settings and photo win.
create function app.seduh_stricter(p_a text, p_b text) returns text
language sql immutable set search_path = '' as $$
  select case when 'hidden' in (p_a, p_b) then 'hidden' when p_a <> 'public' then p_a else p_b end
$$;
revoke all on function app.seduh_stricter(text, text) from public, anon, authenticated, service_role;

-- Moves a holder's rows to another, every column with them. The key column is frozen on these tables, so a row is deleted and
-- written again under its own id. A row the new holder already has (a unique clash) is dropped.
create function app.seduh_move_rows(p_table regclass, p_key text, p_from uuid, p_to uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_cols text;
  v_rows jsonb;
begin
  select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into v_cols
    from pg_catalog.pg_attribute a
   where a.attrelid = p_table and a.attnum > 0 and not a.attisdropped and a.attgenerated = '';
  execute format('with gone as (delete from %s where %I = $1 returning *)
                  select coalesce(jsonb_agg(to_jsonb(gone) || jsonb_build_object(%L, $2)), ''[]''::jsonb) from gone',
                 p_table, p_key, p_key) into v_rows using p_from, p_to;
  execute format('insert into %s (%s) overriding system value select %s from jsonb_populate_recordset(null::%s, $1)
                  on conflict do nothing', p_table, v_cols, v_cols, p_table) using v_rows;
end $$;
revoke all on function app.seduh_move_rows(regclass, text, uuid, uuid) from public, anon, authenticated, service_role;

create function app.seduh_account_merge_apply(p_kept uuid, p_merged uuid, p_by uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_kept   uuid;  -- identities
  v_merged uuid;
begin
  if p_kept = p_merged then
    raise exception 'an account cannot be merged into itself' using errcode = '22023', hint = 'identity_self_merge';
  end if;
  perform 1 from app.seduh_identities i
    where i.id in (select a.identity_id from app.seduh_accounts a where a.id in (p_kept, p_merged)) order by i.id for update;
  perform 1 from app.seduh_accounts a where a.id in (p_kept, p_merged) order by a.id for update;
  select a.identity_id into v_kept from app.seduh_accounts a
    join app.seduh_identities i on i.id = a.identity_id and i.status = 'active'
   where a.id = p_kept and a.closed_at is null;
  select a.identity_id into v_merged from app.seduh_accounts a
    join app.seduh_identities i on i.id = a.identity_id and i.status = 'active'
   where a.id = p_merged and a.closed_at is null;
  if v_kept is null or v_merged is null then
    raise exception 'both Seduh IDs must be open' using errcode = 'P0001', hint = 'link_request_closed';
  end if;
  if exists (select 1 from app.seduh_privacy_requests r
              where r.identity_id in (v_kept, v_merged) and r.completed_at is null and r.closed_at is null) then
    raise exception 'finish the privacy request first' using errcode = 'P0001', hint = 'identity_open_request';
  end if;
  if exists (select 1 from app.seduh_result_disputes d where d.account_id in (p_kept, p_merged) and d.status = 'pending') then
    raise exception 'decide the open dispute first' using errcode = 'P0001', hint = 'identity_open_dispute';
  end if;

  -- Rows move WHOLE (app.seduh_move_rows), so a column added by a later or earlier migration is never dropped here.
  perform app.seduh_move_rows('app.seduh_self_reported_entries', 'account_id', p_merged, p_kept);

  update app.seduh_courses set on_card = false
   where account_id = p_merged and on_card
     and exists (select 1 from app.seduh_courses k where k.account_id = p_kept and k.on_card);
  perform app.seduh_move_rows('app.seduh_courses', 'account_id', p_merged, p_kept);

  -- one row per team: the kept account's own row wins. A confirmation by the kept account itself cannot confirm its holder.
  update app.seduh_team_memberships set status = 'self_reported', confirmed_via = null, confirmed_by_account = null, confirmed_at = null
   where account_id = p_merged and confirmed_by_account = p_kept;
  update app.seduh_team_memberships k
     set status = m.status, confirmed_via = m.confirmed_via, confirmed_by_account = m.confirmed_by_account, confirmed_at = m.confirmed_at
    from app.seduh_team_memberships m
   where k.account_id = p_kept and m.account_id = p_merged and m.result_id = k.result_id
     and k.status = 'self_reported' and m.status = 'confirmed';
  perform app.seduh_move_rows('app.seduh_team_memberships', 'account_id', p_merged, p_kept);

  perform app.seduh_move_rows('app.seduh_cafe_links', 'account_id', p_merged, p_kept);
  perform app.seduh_move_rows('app.seduh_result_disputes', 'account_id', p_merged, p_kept);
  perform app.seduh_move_rows('app.seduh_badge_grants', 'identity_id', v_merged, v_kept);

  -- claim links for sent-in results (20270128120000), present only once that migration is in: the placing follows its holder.
  -- Deleting the old entry row cleared `entry_id`; a second placing of one result stays recorded on the closed account.
  if to_regclass('app.results_public_claims') is not null then
    execute 'update app.results_public_claims c set entry_id = e.id from app.seduh_self_reported_entries e
              where e.claim_id = c.id and e.account_id = $1' using p_kept;
    execute 'update app.results_public_claims c set claimed_account_id = $1
              where c.claimed_account_id = $2 and not exists (select 1 from app.results_public_claims k
                    where k.submission_id = c.submission_id and k.claimed_account_id = $1)' using p_kept, p_merged;
  end if;

  -- the closed account's picture is a public object: remove the files, not only the row
  perform app.seduh_photo_purge_folder((select a.handle from app.seduh_accounts a where a.id = p_merged), null);
  delete from app.seduh_account_photos where account_id = p_merged;
  delete from app.seduh_merge_codes where account_id = p_merged;
  -- joining never shows more than either account showed: each setting takes the stricter value
  update app.seduh_profile_settings k set
    vis_identity = app.seduh_stricter(k.vis_identity, m.vis_identity),
    vis_recorded_results = app.seduh_stricter(k.vis_recorded_results, m.vis_recorded_results),
    vis_organiser_results = app.seduh_stricter(k.vis_organiser_results, m.vis_organiser_results),
    vis_self_reported_results = app.seduh_stricter(k.vis_self_reported_results, m.vis_self_reported_results),
    vis_judging_roles = app.seduh_stricter(k.vis_judging_roles, m.vis_judging_roles),
    vis_cafe_affiliations = app.seduh_stricter(k.vis_cafe_affiliations, m.vis_cafe_affiliations),
    vis_knockout_record = app.seduh_stricter(k.vis_knockout_record, m.vis_knockout_record),
    vis_courses = app.seduh_stricter(k.vis_courses, m.vis_courses),
    listed_on_country_pages = k.listed_on_country_pages and m.listed_on_country_pages,
    listed_in_search = k.listed_in_search and m.listed_in_search
    from app.seduh_profile_settings m
   where k.account_id = p_kept and m.account_id = p_merged;
  perform app.seduh_move_rows('app.seduh_cafe_pilot', 'account_id', p_merged, p_kept);
  update app.seduh_link_requests set status = 'withdrawn', decided_at = now() where account_id = p_merged and status = 'pending';
  update app.seduh_accounts set closed_at = now() where id = p_merged;

  update app.seduh_claim_links set revoked_at = now() where identity_id = v_merged and used_at is null and revoked_at is null;
  perform set_config('app.seduh_link_write', 'on', true);
  update public.people set global_person_id = v_kept where global_person_id = v_merged;
  perform set_config('app.seduh_link_write', '', true);
  update app.seduh_identities set status = 'merged', merged_into = v_kept where id = v_merged;
  insert into app.seduh_identity_merges (kept_id, merged_id, merged_by, reason_code)
  values (v_kept, v_merged, p_by, 'duplicate_person');
end $$;
revoke all on function app.seduh_account_merge_apply(uuid, uuid, uuid) from public, anon, authenticated, service_role;

-- Open requests only (names on open items: D-A4, W7). Never a phone.
create function public.admin_link_requests() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_platform_admin();
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'kind', r.kind, 'created_at', r.created_at,
      'requester', app.seduh_identity_summary(a.identity_id),
      'other', case when r.other_identity_id is not null then app.seduh_identity_summary(r.other_identity_id) end
    ) order by r.created_at), '[]'::jsonb)
    from app.seduh_link_requests r
    join app.seduh_accounts a on a.id = r.account_id and a.closed_at is null
   where r.status = 'pending');
end $$;

-- p_decision: 'approve' | 'reject'. p_keep (account requests only): 'requester' | 'other'.
create function public.admin_link_request_decide(p_id bigint, p_decision text, p_keep text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r          app.seduh_link_requests;
  v_identity uuid;
begin
  perform app.require_platform_admin();
  if p_decision is null or p_decision not in ('approve', 'reject') then
    raise exception 'approve or reject' using errcode = '22023', hint = 'bad_request';
  end if;
  -- the account before the request, the order the person's own doors take them
  perform 1 from app.seduh_accounts a
   where a.id = (select l.account_id from app.seduh_link_requests l where l.id = p_id) for update;
  select * into r from app.seduh_link_requests l where l.id = p_id for update;
  if not found or r.status <> 'pending' then
    raise exception 'That request is no longer waiting.' using errcode = 'P0001', hint = 'link_request_closed';
  end if;
  select a.identity_id into v_identity from app.seduh_accounts a where a.id = r.account_id and a.closed_at is null;
  if p_decision = 'approve' then
    if v_identity is null or r.other_identity_id is null then
      raise exception 'There is nothing to join. Reject this request.' using errcode = 'P0001', hint = 'link_request_empty';
    end if;
    -- nobody decides a request that concerns their own login
    if exists (select 1 from app.seduh_accounts a
                where a.identity_id in (v_identity, r.other_identity_id) and a.user_id = auth.uid()) then
      raise exception 'You cannot decide your own request.' using errcode = 'P0001', hint = 'admin_self_target';
    end if;
    if r.kind = 'results' then
      if exists (select 1 from app.seduh_claim_requests c
                  where c.identity_id = r.other_identity_id and c.status = 'pending') then
        raise exception 'Somebody else is waiting to claim these results.' using errcode = 'P0001', hint = 'identity_claim_waiting';
      end if;
      perform app.seduh_identity_merge_apply(v_identity, r.other_identity_id, auth.uid(), 'duplicate_person');
    else
      if p_keep is null or p_keep not in ('requester', 'other') then
        raise exception 'say which Seduh ID to keep' using errcode = '22023', hint = 'bad_request';
      end if;
      perform app.seduh_account_merge_apply(
        case when p_keep = 'requester' then r.account_id else r.other_account_id end,
        case when p_keep = 'requester' then r.other_account_id else r.account_id end,
        auth.uid());
    end if;
  end if;
  -- (merging away the requester's account withdraws its pending rows, this one included: the decision is written last)
  update app.seduh_link_requests
     set status = case when p_decision = 'approve' then 'approved' else 'rejected' end, decided_at = now(), decided_by = auth.uid()
   where id = p_id;
  perform app.admin_audit(case when p_decision = 'approve' then 'identity.merge' else 'identity.link_reject' end, null, null,
    jsonb_build_object('request_id', p_id, 'kind', r.kind, 'keep', p_keep));
end $$;

revoke all on function public.seduh_ask_link_results(text) from public, anon, authenticated, service_role;
grant execute on function public.seduh_ask_link_results(text) to authenticated;
revoke all on function public.seduh_merge_code() from public, anon, authenticated, service_role;
grant execute on function public.seduh_merge_code() to authenticated;
revoke all on function public.seduh_ask_merge(text) from public, anon, authenticated, service_role;
grant execute on function public.seduh_ask_merge(text) to authenticated;
revoke all on function public.seduh_my_link_requests() from public, anon, authenticated, service_role;
grant execute on function public.seduh_my_link_requests() to authenticated;
revoke all on function public.seduh_withdraw_link_request(bigint) from public, anon, authenticated, service_role;
grant execute on function public.seduh_withdraw_link_request(bigint) to authenticated;
revoke all on function public.admin_link_requests() from public, anon, authenticated, service_role;
grant execute on function public.admin_link_requests() to authenticated;
revoke all on function public.admin_link_request_decide(bigint, text, text) from public, anon, authenticated, service_role;
grant execute on function public.admin_link_request_decide(bigint, text, text) to authenticated;
