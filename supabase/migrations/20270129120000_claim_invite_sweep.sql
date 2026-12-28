-- Seduh ID: "Email me my Seduh ID link", the sweep (T-ID claim adoption, part 2b).
--
-- Why: a first-time competitor has no Seduh ID until the results feed is reviewed, so at publish time they are not on the
-- event claim page's list. This sweep, run every few minutes by the platform's scheduler (owner step, like billing-reconcile),
-- emails each ticked registrant their OWN one-time personal claim link as soon as their ID exists. Nothing is stored that
-- can be turned back into a link: the raw token is returned once to the Edge Function `claim-invite-sweep`, which emails it.
--
--   public.claim_invites_sweep_begin(limit)  SERVICE ROLE ONLY: for ticked, accepted, unwithdrawn, unsent registrations of a
--                                            published non-test event (published 10 minutes to 60 days ago) whose roster entry's
--                                            person has an ACTIVE identity that is not claimed, has no pending claim request and
--                                            NO open link of any kind (an organiser's link is never replaced), mints a 72 hour
--                                            personal link (issued_by null) and returns { registration id, email, token, link id,
--                                            names } once. It does NOT mark anything sent.
--   public.claim_invites_sweep_done(ids)     SERVICE ROLE ONLY: marks registrations sent, after Resend accepted the email.
--   public.claim_invites_sweep_revoke(ids)   SERVICE ROLE ONLY: revokes just-minted links whose email failed (they are then
--                                            re-minted on the next run). Only recent links with no issuer and no event link.
--
-- A crash between minting and emailing leaves an open link, so the person is skipped until it expires (72 hours) and then
-- re-minted. If the email DID go out but `done` was lost, that means at most one extra email after 72 hours. BTC teams are not swept (a team has several members; the event link covers them).
--
-- rollback:
--   drop function if exists public.claim_invites_sweep_revoke(uuid[]);
--   drop function if exists public.claim_invites_sweep_done(uuid[]);
--   drop function if exists public.claim_invites_sweep_begin(integer);

create function public.claim_invites_sweep_begin(p_limit integer default 50)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r        record;
  v_items  jsonb := '[]'::jsonb;
  v_token  text;
  v_link   uuid;
begin
  for r in
    select reg.id as reg_id, reg.email, e.name as event_name, e.org_id, o.name as org_name, i.id as identity_id
      from public.event_registrations reg
      join public.events e on e.id = reg.event_id and e.is_test is not true
      join public.orgs o on o.id = e.org_id
      join public.public_results pr on pr.event_id = e.id
                                   and pr.published_at < now() - interval '10 minutes'
                                   and pr.published_at > now() - interval '60 days'
      join public.event_entries en on en.id = reg.roster_ref and not en.withdrawn and en.event_id = e.id
      join public.people p on p.id = en.person_id
      join app.seduh_identities i on i.id = p.global_person_id and i.status = 'active'
     where reg.claim_invite_at is not null and reg.claim_invite_sent_at is null
       and reg.withdrawn_at is null and reg.on_roster_at is not null
       and nullif(btrim(reg.email), '') is not null
       -- skipped in the query, not after it, so the limit counts only people who can be emailed (a returning competitor
       -- who already has an account must never crowd a first-timer out of every run)
       and not exists (select 1 from app.seduh_accounts a where a.identity_id = i.id and a.closed_at is null)
       and not exists (select 1 from app.seduh_claim_requests q where q.identity_id = i.id and q.status = 'pending')
       and not exists (select 1 from app.seduh_claim_links x
                        where x.identity_id = i.id and x.used_at is null and x.revoked_at is null and x.expires_at > now())
     order by reg.registered_at
     limit least(greatest(coalesce(p_limit, 50), 1), 100)
       for update of reg skip locked
  loop
    perform 1 from app.seduh_identities x where x.id = r.identity_id for update;
    if exists (select 1 from app.seduh_accounts a where a.identity_id = r.identity_id and a.closed_at is null)
       or exists (select 1 from app.seduh_claim_requests q where q.identity_id = r.identity_id and q.status = 'pending')
       or exists (select 1 from app.seduh_claim_links x
                   where x.identity_id = r.identity_id and x.used_at is null and x.revoked_at is null and x.expires_at > now()) then
      continue;
    end if;
    v_token := translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=' || chr(10), '-_');
    insert into app.seduh_claim_links (identity_id, org_id, issued_by, token_hash, expires_at)
    values (r.identity_id, r.org_id, null, app.seduh_claim_token_hash(v_token), now() + interval '72 hours')
    returning id into v_link;
    perform app.seduh_claim_audit_write('claim_link.invite_mint', r.org_id, r.identity_id, v_link, null,
      jsonb_build_object('registration_id', r.reg_id));
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'id', r.reg_id, 'email', r.email, 'token', v_token, 'link_id', v_link,
      'event_name', left(r.event_name, 120), 'org_name', left(r.org_name, 120)));
  end loop;
  return jsonb_build_object('items', v_items);
end;
$$;

create function public.claim_invites_sweep_done(p_ids uuid[])
returns void
language sql
security definer
set search_path = ''
as $$
  update public.event_registrations r set claim_invite_sent_at = now()
   where r.id = any (coalesce(p_ids, '{}'::uuid[])) and r.claim_invite_at is not null and r.claim_invite_sent_at is null;
$$;

create function public.claim_invites_sweep_revoke(p_link_ids uuid[])
returns void
language sql
security definer
set search_path = ''
as $$
  update app.seduh_claim_links l set revoked_at = now()
   where l.id = any (coalesce(p_link_ids, '{}'::uuid[])) and l.used_at is null and l.revoked_at is null
     and l.issued_by is null and l.event_link_id is null and l.created_at > now() - interval '1 hour';
$$;

revoke all on function public.claim_invites_sweep_begin(integer) from public, anon, authenticated, service_role;
revoke all on function public.claim_invites_sweep_done(uuid[]) from public, anon, authenticated, service_role;
revoke all on function public.claim_invites_sweep_revoke(uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.claim_invites_sweep_begin(integer) to service_role;
grant execute on function public.claim_invites_sweep_done(uuid[]) to service_role;
grant execute on function public.claim_invites_sweep_revoke(uuid[]) to service_role;
