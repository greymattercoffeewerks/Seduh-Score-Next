-- Seduh Score Next · the console's Approve button: a preview, and an Approve that only the Cloudflare Worker can reach
--
-- Owner decision, 2026-11-29: build the Approve button. The risk it carries: approving creates Seduh IDs from a podium an
-- organiser typed, so it must not be reachable by a stolen console login alone. Cloudflare Access already guards the /admin
-- PAGE (owner email only), but the browser talks to Supabase directly, so Access cannot guard the call itself. This closes that:
--
--   * Approve moves behind a Worker route (/admin/api/seduh-feed-approve, which Access also covers). The Worker checks the
--     Cloudflare Access token, then forwards the admin's own Supabase token PLUS a secret header (x-seduh-edge-key).
--   * The database checks that header against a hash the owner stored (app.seduh_feed_mode.console_gate_hash). A call
--     straight to Supabase (a stolen Supabase session, no Access session) has no such header and is refused: edge_gate_required.
--   * The existing gate stays too: a platform admin at aal2 with a TOTP in the last 60 minutes, a live session, AND the owner's
--     switch (console_actions, default false). So Approve needs ALL of: Access session, Supabase admin login with fresh MFA,
--     the edge key, the switch.
--   * Preview first: public.admin_seduh_feed_preview(id) says how many Seduh IDs a run would create and how many people it
--     would link, without writing. Approve takes those two numbers back and refuses if the plan changed since the preview
--     (feed_plan_changed), so what the admin confirmed is what runs.
--
--   * app.seduh_feed_mode.console_gate_hash   sha256 hex of the edge key; owner SQL only; null = Approve refused (edge_gate_unset).
--   * app.require_edge_gate()                 the header check (internal, no grant).
--   * app.admin_feed_preview_counts(uuid)     the plan as counts (internal, no grant).
--   * public.admin_seduh_feed_preview(uuid)   read: counts for one queued result (admin gate; no name, phone or id).
--   * public.admin_seduh_feed_approve(uuid, integer, integer)   replaces the one-argument version.
--
-- rollback (this order):
--   drop function if exists public.admin_seduh_feed_approve(uuid, integer, integer);
--   drop function if exists public.admin_seduh_feed_preview(uuid);
--   drop function if exists app.admin_feed_preview_counts(uuid);
--   drop function if exists app.require_edge_gate();
--   alter table app.seduh_feed_mode drop column console_gate_hash;
--   (then re-run the admin_seduh_feed_approve(uuid) definition of 20261202120000_admin_seduh_feed_queue.sql)

alter table app.seduh_feed_mode add column console_gate_hash text;
alter table app.seduh_feed_mode add constraint seduh_feed_mode_gate_hash_shape
  check (console_gate_hash is null or console_gate_hash ~ '^[0-9a-f]{64}$');

-- ============ the edge-key check ============

create or replace function app.require_edge_gate()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_hash    text := (select m.console_gate_hash from app.seduh_feed_mode m);
  v_headers jsonb;
  v_key     text;
begin
  if v_hash is null then
    raise exception 'the edge key is not set' using errcode = '42501', hint = 'edge_gate_unset';
  end if;
  -- PostgREST puts the request headers (lower-case names) in this setting; anything that is not a JSON object counts as none
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    v_headers := null;
  end;
  v_key := case when jsonb_typeof(v_headers) = 'object' then v_headers ->> 'x-seduh-edge-key' end;
  if v_key is null or v_key = ''
     or encode(sha256(convert_to(v_key, 'UTF8')), 'hex') is distinct from v_hash then
    raise exception 'this call must come through the console''s edge route'
      using errcode = '42501', hint = 'edge_gate_required';
  end if;
end;
$$;
revoke all on function app.require_edge_gate() from public, anon, authenticated, service_role;

-- ============ the plan as counts ============

create or replace function app.admin_feed_preview_counts(p_result_id uuid)
returns table (to_create integer, to_link integer, reused integer, already_linked integer, skipped integer)
language sql
stable
security definer
set search_path = ''
as $$
  select (count(distinct pl.phone) filter (where pl.class = 'eligible' and pl.identity_id is null and pl.linked_to is null))::integer,
         (count(*) filter (where pl.class = 'eligible' and pl.linked_to is null))::integer,
         (count(distinct pl.phone) filter (where pl.class = 'eligible' and pl.identity_id is not null and pl.linked_to is null))::integer,
         (count(*) filter (where pl.class = 'eligible' and pl.linked_to is not null))::integer,
         (count(*) filter (where pl.class <> 'eligible'))::integer
    from app.seduh_feed_plan_internal(array[p_result_id]) pl;
$$;
revoke all on function app.admin_feed_preview_counts(uuid) from public, anon, authenticated, service_role;

-- ============ preview (read only) ============

create or replace function public.admin_seduh_feed_preview(p_result_id uuid)
returns table (to_create integer, to_link integer, reused integer, already_linked integer, skipped integer, console_actions boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_platform_admin();
  if not exists (select 1 from app.seduh_feed_queue q where q.result_id = p_result_id and q.state = 'queued') then
    raise exception 'admin_seduh_feed_preview: nothing waiting for that result'
      using errcode = '22023', hint = 'feed_not_queued';
  end if;
  return query
  select c.to_create, c.to_link, c.reused, c.already_linked, c.skipped,
         coalesce((select m.console_actions from app.seduh_feed_mode m), false)
    from app.admin_feed_preview_counts(p_result_id) c;
end;
$$;
revoke all on function public.admin_seduh_feed_preview(uuid) from public, anon, authenticated, service_role;
grant execute on function public.admin_seduh_feed_preview(uuid) to authenticated;

-- ============ approve: the old one-argument version goes ============

drop function public.admin_seduh_feed_approve(uuid);

create or replace function public.admin_seduh_feed_approve(p_result_id uuid, p_expect_create integer, p_expect_link integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_mode   text;
  v_org    uuid;
  v_counts record;
  v_one    jsonb;
begin
  perform app.require_platform_admin();
  if not coalesce((select m.console_actions from app.seduh_feed_mode m), false) then
    raise exception 'approving from the console is switched off'
      using errcode = '42501', hint = 'seduh_feed_console_off';
  end if;
  perform app.require_edge_gate();
  select m.mode into v_mode from app.seduh_feed_mode m;
  if v_mode is distinct from 'queue' and v_mode is distinct from 'auto' then
    raise exception 'the Seduh ID feed is off' using errcode = 'P0001', hint = 'seduh_feed_mode_off';
  end if;
  select q.org_id into v_org from app.seduh_feed_queue q where q.result_id = p_result_id and q.state = 'queued';
  if v_org is null then
    raise exception 'admin_seduh_feed_approve: nothing waiting for that result'
      using errcode = '22023', hint = 'feed_not_queued';
  end if;

  -- what the admin confirmed must be what runs: a plan that moved since the preview (a person's phone or link changed) is refused
  select * into v_counts from app.admin_feed_preview_counts(p_result_id);
  if p_expect_create is distinct from v_counts.to_create or p_expect_link is distinct from v_counts.to_link then
    raise exception 'the plan changed since the preview' using errcode = '22023', hint = 'feed_plan_changed';
  end if;

  v_one := app.seduh_feed_apply(array[p_result_id], 'admin');
  -- a reject that committed between the read above and the locked re-check inside apply leaves nothing processed: say so, audit nothing
  if (v_one ->> 'processed')::integer = 0 then
    raise exception 'admin_seduh_feed_approve: nothing waiting for that result'
      using errcode = '22023', hint = 'feed_not_queued';
  end if;

  perform app.admin_audit('seduh_feed.approve', v_org, null, jsonb_build_object(
    'result_id', p_result_id,
    'identities_created', jsonb_array_length(v_one -> 'created_identity_ids'),
    'people_linked', jsonb_array_length(v_one -> 'linked_person_ids')));

  return jsonb_build_object(
    'identities_created', jsonb_array_length(v_one -> 'created_identity_ids'),
    'people_linked', jsonb_array_length(v_one -> 'linked_person_ids'));
end;
$$;
revoke all on function public.admin_seduh_feed_approve(uuid, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.admin_seduh_feed_approve(uuid, integer, integer) to authenticated;
