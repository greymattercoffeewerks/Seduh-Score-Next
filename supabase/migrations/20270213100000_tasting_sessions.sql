-- Seduh Score Next · Seduh Sessions, database part 1 (draft PR 851). NOT APPLIED TO THE CLOUD. Written in a container with
-- no Docker; the owner's PC has since run it (pgTAP 183 and the rollback block, local database only, 29 Dec to 31 Dec).
--
-- WHAT THIS ADDS  (a "tasting session": guests join by QR, taste, react; one host org runs it)
--   * Four tables in `app` (no API grant, RLS on, no policy, like every Seduh ID table): tasting_sessions, tasting_samples,
--     tasting_guests, tasting_answers. The name avoids Score's live_sessions and app.session_is_revealed on purpose.
--   * app.tasting_paid_orgs: the OWNER-ONLY allow-list for the paid tier (60 guests, 12 samples, own look), until billing
--     can say so. Same pattern as app.seduh_cafe_pilot: the database refuses, not the screen. Entitlements stay a stub.
--   * Host doors (authenticated, org members only): tasting_create, tasting_set_phase, tasting_host_view.
--   * Guest doors (anon allowed): tasting_join, tasting_answer, tasting_guest_view, tasting_projector_view. A guest is
--     known only by a secret token the join door returns once; the database keeps its sha256.
--
-- THE RULES THIS HOLDS (the same ones src/sessions/*.js holds, and the JS tests pin; keep them in step)
--   * Blind: before the reveal, NO view carries a name, a detail, a score, a tag or a buying answer (only counts of who has
--     locked). Open: the name and filled details of OPEN samples show while tasting; scores still wait for the reveal.
--   * Limits are the tier's (community 20 guests / 4 samples, session 60 / 12), enforced here under a row lock.
--   * A guest answers each open sample once; a locked answer stays. Named contact is stored only when the guest ticked
--     "share my details", and only the host door can read it.
--   * Nothing here writes public_results, and nothing here is read by Seduh ID yet.
--
-- ROLLBACK (loses every session; do not roll back a populated table):
-- rollback:
--   drop function if exists public.tasting_projector_view(text);
--   drop function if exists public.tasting_guest_view(text, text);
--   drop function if exists public.tasting_answer(text, text, text, text, text[], text);
--   drop function if exists public.tasting_join(text, text, boolean, text);
--   drop function if exists public.tasting_host_view(uuid);
--   drop function if exists public.tasting_set_phase(uuid, text);
--   drop function if exists public.tasting_create(uuid, text, text, text, boolean, text, text, jsonb, text[], boolean);
--   drop function if exists app.tasting_results(uuid);
--   drop function if exists app.tasting_info_lines(text, jsonb);
--   drop function if exists app.tasting_guest(uuid, text);
--   drop function if exists app.tasting_by_code(text);
--   drop function if exists app.tasting_limits(text);
--   drop table if exists app.tasting_answers;
--   drop table if exists app.tasting_guests;
--   drop table if exists app.tasting_samples;
--   drop table if exists app.tasting_sessions;
--   drop table if exists app.tasting_paid_orgs;

-- ============ tables ============

create table app.tasting_paid_orgs (
  org_id   uuid primary key references public.orgs (id) on delete cascade,
  added_at timestamptz not null default now()
);
alter table app.tasting_paid_orgs enable row level security;
revoke all on app.tasting_paid_orgs from public, anon, authenticated, service_role;

create table app.tasting_sessions (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.orgs (id) on delete cascade,
  name        text not null,
  tier        text not null default 'community',
  scale       text not null default 'reaction',
  ask_buy     boolean not null default false,
  pace        text not null default 'guided',
  mode        text not null default 'blind',
  descriptors text[] not null default '{}',
  phase       text not null default 'lobby',
  current_idx integer not null default -1,
  max_guests  integer not null,
  join_code   text not null,
  is_test     boolean not null default false,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  constraint tasting_sessions_name_length check (char_length(name) between 1 and 60 and app.seduh_text_ok(name)),
  constraint tasting_sessions_tier_vocab check (tier in ('community', 'session')),
  constraint tasting_sessions_scale_vocab check (scale in ('reaction', 'ten')),
  constraint tasting_sessions_pace_vocab check (pace in ('guided', 'open')),
  constraint tasting_sessions_mode_vocab check (mode in ('blind', 'open')),
  constraint tasting_sessions_phase_vocab check (phase in ('lobby', 'tasting', 'revealed', 'ended')),
  constraint tasting_sessions_guests_range check (max_guests between 1 and 500),
  constraint tasting_sessions_descriptors_size check (cardinality(descriptors) <= 30),
  constraint tasting_sessions_code_shape check (join_code ~ '^[A-HJ-NP-Z2-9]{8}$')
);
create unique index tasting_sessions_code_idx on app.tasting_sessions (join_code);
create index tasting_sessions_org_idx on app.tasting_sessions (org_id, created_at desc);
create trigger trg_tasting_sessions_parent_immutable
  before update of id, org_id on app.tasting_sessions
  for each row execute function app.forbid_parent_change('id', 'org_id');
alter table app.tasting_sessions enable row level security;
revoke all on app.tasting_sessions from public, anon, authenticated, service_role;

create table app.tasting_samples (
  session_id  uuid not null references app.tasting_sessions (id) on delete cascade,
  idx         integer not null,
  label       text not null,
  reveal_name text not null default '',
  reveal_note text not null default '',
  details     jsonb not null default '{}'::jsonb,
  primary key (session_id, idx),
  constraint tasting_samples_label_shape check (label ~ '^[A-Z]$'),
  constraint tasting_samples_text check (
    char_length(reveal_name) <= 80 and char_length(reveal_note) <= 160
    and app.seduh_text_ok(reveal_name) and app.seduh_text_ok(reveal_note)),
  constraint tasting_samples_details_shape check (jsonb_typeof(details) = 'object')
);
create unique index tasting_samples_label_idx on app.tasting_samples (session_id, label);
create trigger trg_tasting_samples_parent_immutable
  before update of session_id on app.tasting_samples
  for each row execute function app.forbid_parent_change('session_id');
alter table app.tasting_samples enable row level security;
revoke all on app.tasting_samples from public, anon, authenticated, service_role;

create table app.tasting_guests (
  id            uuid primary key default gen_random_uuid(),
  session_id    uuid not null references app.tasting_sessions (id) on delete cascade,
  nickname      text not null,
  share_contact boolean not null default false,
  contact       text not null default '',
  token_hash    bytea not null,
  joined_at     timestamptz not null default now(),
  constraint tasting_guests_nickname check (char_length(nickname) between 1 and 24 and app.seduh_text_ok(nickname)),
  constraint tasting_guests_token check (octet_length(token_hash) = 32),
  -- contact is kept only when the guest ticked the box
  constraint tasting_guests_contact_shape check (
    (share_contact and char_length(contact) <= 120 and app.seduh_text_ok(contact)) or (not share_contact and contact = ''))
);
create unique index tasting_guests_token_idx on app.tasting_guests (token_hash);
create index tasting_guests_session_idx on app.tasting_guests (session_id);
create trigger trg_tasting_guests_parent_immutable
  before update of id, session_id on app.tasting_guests
  for each row execute function app.forbid_parent_change('id', 'session_id');
alter table app.tasting_guests enable row level security;
revoke all on app.tasting_guests from public, anon, authenticated, service_role;

create table app.tasting_answers (
  session_id  uuid not null,
  guest_id    uuid not null references app.tasting_guests (id) on delete cascade,
  sample_idx  integer not null,
  score       text not null,
  tags        text[] not null default '{}',
  buy         text,
  answered_at timestamptz not null default now(),
  primary key (guest_id, sample_idx),
  foreign key (session_id, sample_idx) references app.tasting_samples (session_id, idx) on delete cascade,
  constraint tasting_answers_buy_vocab check (buy is null or buy in ('yes', 'maybe', 'no')),
  constraint tasting_answers_tags_size check (cardinality(tags) <= 8)
);
create trigger trg_tasting_answers_parent_immutable
  before update of session_id, guest_id, sample_idx on app.tasting_answers
  for each row execute function app.forbid_parent_change('session_id', 'guest_id', 'sample_idx');
alter table app.tasting_answers enable row level security;
revoke all on app.tasting_answers from public, anon, authenticated, service_role;

-- ============ helpers (owner-only: no API role) ============

create function app.tasting_limits(p_tier text)
returns table (guests integer, samples integer)
language sql
immutable
set search_path = ''
as $$
  select case p_tier when 'session' then 60 else 20 end, case p_tier when 'session' then 12 else 4 end;
$$;
revoke all on function app.tasting_limits(text) from public, anon, authenticated, service_role;

create function app.tasting_by_code(p_code text)
returns app.tasting_sessions
language sql
stable
security definer
set search_path = ''
as $$
  select s.* from app.tasting_sessions s where s.join_code = upper(btrim(coalesce(p_code, '')));
$$;
revoke all on function app.tasting_by_code(text) from public, anon, authenticated, service_role;

-- the guest a token names, within that session; null for a wrong token (callers answer one 'not_found' either way)
create function app.tasting_guest(p_session uuid, p_token text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select g.id from app.tasting_guests g
  where g.session_id = p_session
    and g.token_hash = sha256(convert_to(coalesce(p_token, ''), 'UTF8'));
$$;
revoke all on function app.tasting_guest(uuid, text) from public, anon, authenticated, service_role;

-- the lines a screen may print for one sample: the name, then each filled detail, in a fixed order (sampleInfo.js)
create function app.tasting_info_lines(p_name text, p_details jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('label', l.label, 'value', l.value) order by l.ord), '[]'::jsonb)
  from (values
    (1, 'Name', btrim(coalesce(p_name, ''))),
    (2, 'Maker or farm', btrim(coalesce(p_details ->> 'maker', ''))),
    (3, 'Origin', btrim(coalesce(p_details ->> 'origin', ''))),
    (4, 'Process', btrim(coalesce(p_details ->> 'method', '')))
  ) as l (ord, label, value)
  where l.value <> '';
$$;
revoke all on function app.tasting_info_lines(text, jsonb) from public, anon, authenticated, service_role;

-- counts per sample. Only ever returned once the session is revealed (or to the host).
create function app.tasting_results(p_session uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(r order by r.idx), '[]'::jsonb) from (
    select sm.idx,
           sm.label as id,
           sm.reveal_name as "revealName",
           sm.reveal_note as "revealNote",
           app.tasting_info_lines(sm.reveal_name, sm.details) as info,
           count(a.guest_id) as n,
           count(*) filter (where a.score = 'like') as "like",
           count(*) filter (where a.score = 'neutral') as neutral,
           count(*) filter (where a.score = 'dislike') as dislike,
           coalesce(sum(case when a.score ~ '^[0-9]+$' then a.score::integer end), 0) as "tenSum",
           count(*) filter (where a.buy = 'yes') as "buyYes",
           count(*) filter (where a.buy = 'maybe') as "buyMaybe",
           count(*) filter (where a.buy = 'no') as "buyNo"
    from app.tasting_samples sm
    left join app.tasting_answers a on a.session_id = sm.session_id and a.sample_idx = sm.idx
    where sm.session_id = p_session
    group by sm.idx, sm.label, sm.reveal_name, sm.reveal_note, sm.details
  ) r;
$$;
revoke all on function app.tasting_results(uuid) from public, anon, authenticated, service_role;

-- ============ host doors (signed-in organisation members) ============

create function public.tasting_create(
  p_org_id uuid, p_name text, p_tier text, p_scale text, p_ask_buy boolean, p_pace text, p_mode text,
  p_samples jsonb, p_descriptors text[], p_is_test boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lim record;
  v_id uuid;
  v_code text;
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  v_n integer;
  v_i integer;
  v_item jsonb;
begin
  -- members only; a non-member gets the standard refusal whatever org id they guess
  if auth.uid() is null or not app.is_org_member(p_org_id) then
    raise exception 'new row violates row-level security policy for table "tasting_sessions"' using errcode = '42501';
  end if;
  if p_tier not in ('community', 'session') then raise exception 'bad_tier' using errcode = '22023', hint = 'bad_tier'; end if;
  if p_tier = 'session' and not exists (select 1 from app.tasting_paid_orgs o where o.org_id = p_org_id) then
    raise exception 'not_available' using errcode = '42501', hint = 'not_available';
  end if;
  if p_tier = 'community' and (p_scale <> 'reaction' or coalesce(p_ask_buy, false)) then
    raise exception 'not_in_tier' using errcode = '42501', hint = 'not_in_tier';
  end if;
  select * into v_lim from app.tasting_limits(p_tier);
  if p_samples is null or jsonb_typeof(p_samples) <> 'array' or jsonb_array_length(p_samples) < 1
     or jsonb_array_length(p_samples) > least(v_lim.samples, 20) then
    raise exception 'bad_samples' using errcode = '22023', hint = 'bad_samples';
  end if;
  -- a short code, drawn from a 32 character alphabet with no look-alikes; retried on the (unlikely) clash
  for v_n in 1..5 loop
    v_bytes := extensions.gen_random_bytes(8);
    v_code := '';
    for v_i in 0..7 loop
      v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, v_i) % 32) + 1, 1);
    end loop;
    exit when not exists (select 1 from app.tasting_sessions s where s.join_code = v_code);
    v_code := null;
  end loop;
  if v_code is null then raise exception 'code_clash' using errcode = 'PT409', hint = 'code_clash'; end if;

  insert into app.tasting_sessions (org_id, name, tier, scale, ask_buy, pace, mode, descriptors, max_guests, join_code, is_test)
  values (p_org_id, btrim(p_name), p_tier, p_scale, coalesce(p_ask_buy, false), p_pace, p_mode,
          coalesce(p_descriptors, '{}'), v_lim.guests, v_code, coalesce(p_is_test, false))
  returning id into v_id;

  for v_i in 0..jsonb_array_length(p_samples) - 1 loop
    v_item := p_samples -> v_i;
    insert into app.tasting_samples (session_id, idx, label, reveal_name, reveal_note, details)
    values (v_id, v_i, chr(65 + v_i), btrim(coalesce(v_item ->> 'name', '')), btrim(coalesce(v_item ->> 'note', '')),
            jsonb_strip_nulls(jsonb_build_object(
              'maker', nullif(btrim(coalesce(v_item #>> '{details,maker}', '')), ''),
              'origin', nullif(btrim(coalesce(v_item #>> '{details,origin}', '')), ''),
              'method', nullif(btrim(coalesce(v_item #>> '{details,method}', '')), ''))));
  end loop;
  return jsonb_build_object('id', v_id, 'joinCode', v_code);
end;
$$;

create function public.tasting_set_phase(p_session_id uuid, p_action text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s app.tasting_sessions;
  v_count integer;
begin
  select * into s from app.tasting_sessions where id = p_session_id for update;
  if not found or auth.uid() is null or not app.is_org_member(s.org_id) then
    raise exception 'not_found' using errcode = '42501', hint = 'not_found'; -- the same answer for a missing session and someone else's
  end if;
  select count(*) into v_count from app.tasting_samples where session_id = s.id;
  if p_action = 'start' and s.phase = 'lobby' then
    update app.tasting_sessions set phase = 'tasting', current_idx = case when pace = 'open' then v_count - 1 else 0 end where id = s.id;
  elsif p_action = 'open_next' and s.phase = 'tasting' and s.pace = 'guided' and s.current_idx < v_count - 1 then
    update app.tasting_sessions set current_idx = current_idx + 1 where id = s.id;
  elsif p_action = 'reveal' and s.phase = 'tasting' and s.current_idx >= v_count - 1 then
    update app.tasting_sessions set phase = 'revealed' where id = s.id;
  elsif p_action = 'end' and s.phase = 'revealed' then
    update app.tasting_sessions set phase = 'ended' where id = s.id;
  else
    raise exception 'wrong_phase' using errcode = 'PT409', hint = 'wrong_phase';
  end if;
  return jsonb_build_object('phase', (select phase from app.tasting_sessions where id = s.id),
                            'current', (select current_idx from app.tasting_sessions where id = s.id));
end;
$$;

-- the host sees everything, except a guest's contact when they did not share (the column is '' then, by constraint)
create function public.tasting_host_view(p_session_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s app.tasting_sessions;
begin
  select * into s from app.tasting_sessions where id = p_session_id;
  if not found or auth.uid() is null or not app.is_org_member(s.org_id) then
    raise exception 'not_found' using errcode = '42501', hint = 'not_found';
  end if;
  return jsonb_build_object(
    'id', s.id, 'name', s.name, 'tier', s.tier, 'scale', s.scale, 'askBuy', s.ask_buy, 'pace', s.pace, 'mode', s.mode,
    'phase', s.phase, 'current', s.current_idx, 'maxGuests', s.max_guests, 'joinCode', s.join_code, 'isTest', s.is_test,
    'samples', (select coalesce(jsonb_agg(jsonb_build_object('id', sm.label, 'revealName', sm.reveal_name,
                  'revealNote', sm.reveal_note, 'details', sm.details) order by sm.idx), '[]'::jsonb)
                from app.tasting_samples sm where sm.session_id = s.id),
    'guests', (select coalesce(jsonb_agg(jsonb_build_object('nickname', g.nickname, 'shareContact', g.share_contact,
                  'contact', g.contact) order by g.joined_at), '[]'::jsonb)
               from app.tasting_guests g where g.session_id = s.id),
    'results', app.tasting_results(s.id));
end;
$$;

-- ============ guest doors (anyone with the code; the token names the guest) ============

create function public.tasting_join(p_code text, p_nickname text, p_share boolean, p_contact text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s app.tasting_sessions;
  v_nick text := btrim(regexp_replace(coalesce(p_nickname, ''), '\s+', ' ', 'g'));
  v_token text;
  v_share boolean := coalesce(p_share, false);
begin
  select * into s from app.tasting_by_code(p_code);
  if s.id is null then raise exception 'not_found' using errcode = 'PT404', hint = 'not_found'; end if;
  -- the row lock makes the guest cap exact when many scan at once
  perform 1 from app.tasting_sessions where id = s.id for update;
  select * into s from app.tasting_sessions where id = s.id;
  -- a burst limit per session (the code is on the projector, so anyone can try): at most 30 joins a minute
  if (select count(*) from app.tasting_guests where session_id = s.id and joined_at > now() - interval '1 minute') >= 30 then
    raise exception 'too_fast' using errcode = 'PT409', hint = 'too_fast';
  end if;
  if s.phase in ('revealed', 'ended') then raise exception 'session_ended' using errcode = 'PT409', hint = 'session_ended'; end if;
  if char_length(v_nick) not between 1 and 24 or not app.seduh_text_ok(v_nick) then
    raise exception 'nickname_required' using errcode = '22023', hint = 'nickname_required';
  end if;
  if (select count(*) from app.tasting_guests where session_id = s.id) >= s.max_guests then
    raise exception 'session_full' using errcode = 'PT409', hint = 'session_full';
  end if;
  v_token := translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=' || chr(10), '-_');
  insert into app.tasting_guests (session_id, nickname, share_contact, contact, token_hash)
  values (s.id, v_nick, v_share, case when v_share then btrim(left(btrim(coalesce(p_contact, '')), 120)) else '' end,
          sha256(convert_to(v_token, 'UTF8')));
  return jsonb_build_object('token', v_token, 'nickname', v_nick);
end;
$$;

create function public.tasting_answer(p_code text, p_token text, p_label text, p_score text, p_tags text[], p_buy text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s app.tasting_sessions;
  v_guest uuid;
  v_idx integer;
  v_tags text[];
begin
  select * into s from app.tasting_by_code(p_code);
  v_guest := case when s.id is null then null else app.tasting_guest(s.id, p_token) end;
  if v_guest is null then raise exception 'not_found' using errcode = 'PT404', hint = 'not_found'; end if;
  select * into s from app.tasting_sessions where id = s.id for share; -- a reveal cannot commit between this check and the insert
  if s.phase <> 'tasting' then raise exception 'wrong_phase' using errcode = 'PT409', hint = 'wrong_phase'; end if;
  select sm.idx into v_idx from app.tasting_samples sm where sm.session_id = s.id and sm.label = upper(coalesce(p_label, ''));
  if v_idx is null or v_idx > s.current_idx then raise exception 'sample_not_open' using errcode = 'PT409', hint = 'sample_not_open'; end if;
  if not coalesce((s.scale = 'reaction' and p_score in ('like', 'neutral', 'dislike'))
                  or (s.scale = 'ten' and p_score ~ '^([1-9]|10)$'), false) then
    raise exception 'bad_score' using errcode = '22023', hint = 'bad_score';
  end if;
  if p_buy is not null and (not s.ask_buy or p_buy not in ('yes', 'maybe', 'no')) then
    raise exception 'bad_buy' using errcode = '22023', hint = 'bad_buy';
  end if;
  -- tags: at most 8, each 1 to 24 characters of ordinary text
  select coalesce(array_agg(t), '{}') into v_tags
  from (select distinct btrim(left(btrim(x), 24)) as t from unnest(coalesce(p_tags, '{}')) x
        where btrim(x) <> '' and app.seduh_text_ok(btrim(x)) limit 8) q;
  insert into app.tasting_answers (session_id, guest_id, sample_idx, score, tags, buy)
  values (s.id, v_guest, v_idx, p_score, v_tags, p_buy)
  on conflict (guest_id, sample_idx) do nothing; -- a locked answer stays
  return jsonb_build_object('ok', true);
end;
$$;

create function public.tasting_guest_view(p_code text, p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s app.tasting_sessions;
  v_guest uuid;
  v_revealed boolean;
begin
  select * into s from app.tasting_by_code(p_code);
  v_guest := case when s.id is null then null else app.tasting_guest(s.id, p_token) end;
  if v_guest is null then raise exception 'not_found' using errcode = 'PT404', hint = 'not_found'; end if;
  v_revealed := s.phase in ('revealed', 'ended');
  return jsonb_build_object(
    'name', s.name, 'phase', s.phase, 'scale', s.scale, 'askBuy', s.ask_buy, 'pace', s.pace, 'mode', s.mode,
    'descriptors', to_jsonb(s.descriptors), 'current', s.current_idx,
    'nickname', (select g.nickname from app.tasting_guests g where g.id = v_guest),
    'samples', (select coalesce(jsonb_agg(sm.label order by sm.idx), '[]'::jsonb) from app.tasting_samples sm where sm.session_id = s.id),
    -- names and details of OPEN samples, only in an open session, only while tasting; blind sends none of it
    'info', case when s.mode = 'open' and s.phase = 'tasting' then
      (select coalesce(jsonb_object_agg(sm.label, app.tasting_info_lines(sm.reveal_name, sm.details)), '{}'::jsonb)
       from app.tasting_samples sm where sm.session_id = s.id and sm.idx <= s.current_idx)
      else '{}'::jsonb end,
    'mine', (select coalesce(jsonb_object_agg(sm.label, jsonb_build_object('score', a.score, 'tags', to_jsonb(a.tags), 'buy', a.buy)), '{}'::jsonb)
             from app.tasting_answers a join app.tasting_samples sm on sm.session_id = a.session_id and sm.idx = a.sample_idx
             where a.guest_id = v_guest),
    'results', case when v_revealed then app.tasting_results(s.id) else null end);
end;
$$;

create function public.tasting_projector_view(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s app.tasting_sessions;
  v_revealed boolean;
begin
  select * into s from app.tasting_by_code(p_code);
  if s.id is null then raise exception 'not_found' using errcode = 'PT404', hint = 'not_found'; end if;
  v_revealed := s.phase in ('revealed', 'ended');
  return jsonb_build_object(
    'name', s.name, 'phase', s.phase, 'scale', s.scale, 'askBuy', s.ask_buy, 'pace', s.pace, 'mode', s.mode,
    'current', s.current_idx,
    'guestCount', (select count(*) from app.tasting_guests g where g.session_id = s.id), 'guestLimit', s.max_guests,
    'nicknames', (select coalesce(jsonb_agg(g.nickname order by g.joined_at), '[]'::jsonb) from app.tasting_guests g where g.session_id = s.id),
    'samples', (select coalesce(jsonb_agg(sm.label order by sm.idx), '[]'::jsonb) from app.tasting_samples sm where sm.session_id = s.id),
    'locked', (select coalesce(jsonb_object_agg(q.label, q.n), '{}'::jsonb) from (
                 select sm.label, count(a.guest_id) as n from app.tasting_samples sm
                 left join app.tasting_answers a on a.session_id = sm.session_id and a.sample_idx = sm.idx
                 where sm.session_id = s.id group by sm.label) q),
    'info', case when s.mode = 'open' and s.phase = 'tasting' then
      (select coalesce(jsonb_object_agg(sm.label, app.tasting_info_lines(sm.reveal_name, sm.details)), '{}'::jsonb)
       from app.tasting_samples sm where sm.session_id = s.id and sm.idx <= s.current_idx)
      else '{}'::jsonb end,
    'results', case when v_revealed then app.tasting_results(s.id) else null end);
end;
$$;

-- ============ who may call what ============

revoke all on function public.tasting_create(uuid, text, text, text, boolean, text, text, jsonb, text[], boolean) from public, anon;
revoke all on function public.tasting_set_phase(uuid, text) from public, anon;
revoke all on function public.tasting_host_view(uuid) from public, anon;
grant execute on function public.tasting_create(uuid, text, text, text, boolean, text, text, jsonb, text[], boolean) to authenticated;
grant execute on function public.tasting_set_phase(uuid, text) to authenticated;
grant execute on function public.tasting_host_view(uuid) to authenticated;

revoke all on function public.tasting_join(text, text, boolean, text) from public;
revoke all on function public.tasting_answer(text, text, text, text, text[], text) from public;
revoke all on function public.tasting_guest_view(text, text) from public;
revoke all on function public.tasting_projector_view(text) from public;
grant execute on function public.tasting_join(text, text, boolean, text) to anon, authenticated;
grant execute on function public.tasting_answer(text, text, text, text, text[], text) to anon, authenticated;
grant execute on function public.tasting_guest_view(text, text) to anon, authenticated;
grant execute on function public.tasting_projector_view(text) to anon, authenticated;
