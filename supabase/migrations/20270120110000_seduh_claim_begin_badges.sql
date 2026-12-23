-- Seduh Score Next · Seduh ID badges, phase 2b: the claim teaser ("You have unlocked 3 badges. Claim your Seduh ID to show them.").
--
-- WHAT CHANGES. public.seduh_claim_begin (service role only, called by the `seduh-claim` Edge Function after the token passes)
-- now also returns `badge_count`: how many badges the identity has earned from recorded results. A COUNT ONLY, 0 to 40.
-- It is a copy of the function in 20261119100000_seduh_reclaim_after_close.sql with the count added; nothing else changes.
--
-- SECURITY NOTE FOR REVIEW. Phone numbers are not verified (claim-trust analysis, 2026-12-22), so whoever holds a claim link can
-- already read the person's display name from this same answer. The count adds one small number to that. It is never returned
-- before the token's status, expiry, use and send-limit checks, and no badge name, result or rarity is ever returned.
--
-- ROLLBACK: the previous body is pasted below.
-- rollback:
--   -- restore the previous body (from 20261119100000_seduh_reclaim_after_close.sql):
--   create or replace function public.seduh_claim_begin(p_token text)
--   returns jsonb
--   language plpgsql
--   security definer
--   set search_path = ''
--   as $$
--   declare
--     l     app.seduh_claim_links%rowtype;
--     v_st  text;
--     v_dn  text;
--   begin
--     if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
--       return jsonb_build_object('status', 'invalid');
--     end if;
--     select * into l from app.seduh_claim_links where token_hash = app.seduh_claim_token_hash(p_token) for update;
--     if not found then
--       return jsonb_build_object('status', 'invalid');
--     end if;
--     if l.used_at is not null then return jsonb_build_object('status', 'used'); end if;
--     if l.revoked_at is not null then return jsonb_build_object('status', 'revoked'); end if;
--     if l.expires_at <= now() then return jsonb_build_object('status', 'expired'); end if;
--   
--     select i.status, i.display_name into v_st, v_dn from app.seduh_identities i where i.id = l.identity_id;
--     if v_st is distinct from 'active'
--        or exists (select 1 from app.seduh_accounts a where a.identity_id = l.identity_id and a.closed_at is null) then
--       return jsonb_build_object('status', 'unavailable');
--     end if;
--     if l.code_sends >= 6 then
--       return jsonb_build_object('status', 'too_many');
--     end if;
--     update app.seduh_claim_links set code_sends = code_sends + 1, last_code_sent_at = now() where id = l.id;
--     return jsonb_build_object('status', 'ok', 'display_name', v_dn);
--   end;
--   $$;
--   revoke all on function public.seduh_claim_begin(text) from public, anon, authenticated, service_role;
--   grant execute on function public.seduh_claim_begin(text) to service_role;

create or replace function public.seduh_claim_begin(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  l     app.seduh_claim_links%rowtype;
  v_st  text;
  v_dn  text;
  v_bc  integer := 0;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    return jsonb_build_object('status', 'invalid');
  end if;
  select * into l from app.seduh_claim_links where token_hash = app.seduh_claim_token_hash(p_token) for update;
  if not found then
    return jsonb_build_object('status', 'invalid');
  end if;
  if l.used_at is not null then return jsonb_build_object('status', 'used'); end if;
  if l.revoked_at is not null then return jsonb_build_object('status', 'revoked'); end if;
  if l.expires_at <= now() then return jsonb_build_object('status', 'expired'); end if;

  select i.status, i.display_name into v_st, v_dn from app.seduh_identities i where i.id = l.identity_id;
  if v_st is distinct from 'active'
     or exists (select 1 from app.seduh_accounts a where a.identity_id = l.identity_id and a.closed_at is null) then
    return jsonb_build_object('status', 'unavailable');
  end if;
  if l.code_sends >= 6 then
    return jsonb_build_object('status', 'too_many');
  end if;
  update app.seduh_claim_links set code_sends = code_sends + 1, last_code_sent_at = now() where id = l.id;
  -- The teaser (owner-approved 2026-12-23): HOW MANY badges this person has already earned, a count only. Never a name, a
  -- result or a rarity. It is returned only after the token itself has passed every check above, to the service role (the
  -- Edge Function), and only counts RECORDED results (an unclaimed person has no account, so no derived badge applies).
  select jsonb_array_length(app.seduh_badge_state(null, l.identity_id, true) -> 'earned') into v_bc;
  return jsonb_build_object('status', 'ok', 'display_name', v_dn, 'badge_count', least(coalesce(v_bc, 0), 40));
end;
$$;

revoke all on function public.seduh_claim_begin(text) from public, anon, authenticated, service_role;
grant execute on function public.seduh_claim_begin(text) to service_role;
