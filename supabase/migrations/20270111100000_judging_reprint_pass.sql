-- Seduh Score Next · multi-device judging, reprint a lost pass (coordinator task, 22 Dec 2026)
--
-- A judge who loses the QR (or whose page was reloaded and the token is gone) used to need a revoke and a new pass, and revoking a
-- pass supersedes that judge's submitted sheets in unconfirmed units. This adds the smallest safe fix: public.judge_reprint_pass
-- gives the SAME pass a NEW token. Everything that belongs to the pass stays: seat, role, name, submitted sheets, drafts, view and
-- reopen grants, audit history. Only the way in changes:
--   * the old token stops working at once (its hash is replaced, so the old QR is `pass_unavailable` like any unknown token);
--   * every phone of the pass is dropped (approved or pending), so the new QR needs a fresh scan and the organiser's approval
--     again, in person, exactly as for a first pass;
--   * the new token is returned ONCE (never stored in clear), like judge_issue_pass; a replay of the operation id returns
--     { replayed: true } and no token;
--   * one audit row `pass.reprint`.
-- Organiser function (authenticated, org members of the event's organisation, Per-event window not closed). No table or grant change.
--
-- rollback:
--   drop function if exists public.judge_reprint_pass(uuid, uuid, uuid);

create or replace function public.judge_reprint_pass(p_org_id uuid, p_operation_id uuid, p_pass_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_event uuid;
  v_token text;
  v_exp timestamptz;
begin
  v_event := app.judge_guard_pass('judge_reprint_pass', p_org_id, p_pass_id);
  perform pg_advisory_xact_lock(hashtext('judge:' || v_event::text));
  if exists (select 1 from public.processed_operations where id = p_operation_id) then
    -- a replay can never return the token (only its hash is kept): the caller already has it, or reprints again
    return jsonb_build_object('replayed', true);
  end if;
  select p.expires_at into v_exp from app.judge_passes p where p.id = p_pass_id and p.status <> 'revoked';
  if not found then
    raise exception 'judge_reprint_pass: pass not found' using errcode = 'P0001', hint = 'pass_not_found';
  end if;
  -- 32 random bytes, URL-safe, 43 characters (as judge_issue_pass)
  v_token := translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=' || chr(10), '-_');
  update app.judge_pass_secrets set token_hash = sha256(convert_to(v_token, 'UTF8')) where pass_id = p_pass_id;
  update app.judge_devices set state = 'dropped' where pass_id = p_pass_id and state in ('approved', 'pending');
  insert into public.processed_operations (id, org_id, kind) values (p_operation_id, p_org_id, 'judge_reprint_pass');
  perform app.judge_audit_add(p_org_id, v_event, p_pass_id, null, 'pass.reprint', '{}'::jsonb);
  return jsonb_build_object('pass_id', p_pass_id, 'token', v_token, 'url_fragment', '/' || v_token, 'expires_at', v_exp);
end;
$$;

revoke all on function public.judge_reprint_pass(uuid, uuid, uuid) from public, anon, service_role;
grant execute on function public.judge_reprint_pass(uuid, uuid, uuid) to authenticated;
