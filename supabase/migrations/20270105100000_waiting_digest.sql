-- The daily "what is waiting for you" notification: the database half.
--
-- A scheduled Cloudflare Worker (worker/waitingDigest.js, 08:00 Brunei) asks ONE door for counts and sends the owner a phone
-- notification (ntfy). The admin console cannot be that door: it needs a fresh authenticator code every 60 minutes, which a
-- scheduled job cannot give, and the gate is not loosened for it.
--
--   * app.waiting_digest_settings (one row): `enabled` (false until the owner switches it on) and `key_hash` (sha256 hex of the
--     secret the Worker sends in the header x-seduh-waiting-key). No policy and no API grant: owner SQL only.
--   * app.require_waiting_key(): the header check (internal, no grant). Refuses 42501 `waiting_key_required` unless the digest is
--     enabled, a hash is set and the header's hash matches; the same refusal for a wrong, an empty and a missing key, and for a
--     switched-off digest, so a caller learns nothing about which it was.
--   * public.waiting_digest(): ONE jsonb object of whole numbers, nothing else: how many Seduh ID claims, access requests, feed-queue podiums,
--     possible duplicates, open privacy requests, pending disputes and results-only submissions are waiting. No name, id, date,
--     organisation or person. Anon can call it (the Worker uses the public key); the header is the only thing that opens it.
--
-- The key is a long random secret (at least 32 characters), kept as a Worker secret; only its hash is stored. A guess cannot be
-- throttled here, so the secret must not be guessable: that is the owner's setup step in docs/runbooks/waiting-digest.md.
--
-- rollback:
--   drop function if exists public.waiting_digest();
--   drop function if exists app.require_waiting_key();
--   drop table if exists app.waiting_digest_settings;

create table app.waiting_digest_settings (
  singleton boolean primary key default true check (singleton),
  enabled   boolean not null default false,
  key_hash  text check (key_hash is null or key_hash ~ '^[0-9a-f]{64}$')
);
insert into app.waiting_digest_settings (singleton) values (true);
alter table app.waiting_digest_settings enable row level security;
revoke all on app.waiting_digest_settings from public, anon, authenticated, service_role;

create or replace function app.require_waiting_key()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_enabled boolean;
  v_hash    text;
  v_headers jsonb;
  v_key     text;
begin
  select s.enabled, s.key_hash into v_enabled, v_hash from app.waiting_digest_settings s;
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    v_headers := null;
  end;
  v_key := case when jsonb_typeof(v_headers) = 'object' then v_headers ->> 'x-seduh-waiting-key' end;
  if not coalesce(v_enabled, false) or v_hash is null or v_key is null or length(v_key) < 32
     or encode(sha256(convert_to(v_key, 'UTF8')), 'hex') is distinct from v_hash then
    raise exception 'the waiting digest needs its key' using errcode = '42501', hint = 'waiting_key_required';
  end if;
end;
$$;
revoke all on function app.require_waiting_key() from public, anon, authenticated, service_role;

create or replace function public.waiting_digest()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_waiting_key();
  return jsonb_build_object(
    'claims',             (select count(*)::int from app.seduh_claim_requests c where c.status = 'pending'),
    'access_requests',    (select count(*)::int from app.org_signup_requests r where r.status = 'pending' and r.expires_at > now()),
    'feed_queue',         (select count(*)::int from app.seduh_feed_queue q where q.state = 'queued'),
    'duplicates',         (select count(*)::int from app.seduh_candidate_pairs()),
    'privacy_requests',   (select count(*)::int from app.seduh_privacy_requests r where r.completed_at is null and r.closed_at is null),
    'disputes',           (select count(*)::int from app.seduh_result_disputes d join app.seduh_accounts a on a.id = d.account_id
                            where d.status = 'pending' and a.closed_at is null),
    'results_reviews',    (select count(*)::int from public.results_only_submissions s where s.status = 'submitted')
  );
end;
$$;
revoke all on function public.waiting_digest() from public, anon, authenticated, service_role;
grant execute on function public.waiting_digest() to anon;
