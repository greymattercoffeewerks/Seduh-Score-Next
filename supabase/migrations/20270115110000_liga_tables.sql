-- Seduh Score Next - Liga Seduh stage 2.2: tables
--
-- liga_settings, liga_draws, liga_brewers, liga_matches, liga_seats, liga_vote_counts (a count per cup), liga_vote_log, liga_tie_settlements and
-- the audit record liga_match_reopens. Spec: Handoffs and Specs/LIGA-SEDUH-SPEC.md (local only), sections 3 to 9. Modelled on the
-- Throwdown tables (20261103111000).
--
-- A league inside ONE event: a day of blind brewing matches (groups of three, "triads", and duos where the field does not
-- divide by 3), a league table, and a Final.
--
--   * Every table is READ-ONLY to the API roles (SELECT to authenticated, nothing else). Every write goes through the
--     SECURITY DEFINER functions of 20270115130000, which open with a guard (member, this organisation's event, event
--     format 'liga_seduh', the Per-event window lock). A client therefore cannot insert a vote past a confirmed match,
--     move a seat, or write a result: there is no result to write.
--   * NOTHING DERIVED IS STORED. A vote count is a row (how many votes one cup got). Points, wins, positions, the votes a brewer
--     "received", who won a match and who is in the Final are computed from the raw votes by the views and functions of
--     20270115120000. The only stored result facts are: when a match was confirmed, the tiebreaker judge's pick (a raw
--     input, like a vote) and, for a Final, which tie settlement put brewers into it.
--   * A match is a row of liga_matches, its brewers are liga_seats (a walkover seat 1 is the brewer who came, seat 2 the
--     one who did not), and a Final is the one match with round 0 and is_final. Round numbers of regular matches start at 1.
--   * Withdrawn, rest and late brewers stay flagged and are never deleted (a later season can discount them, spec 11).
--   * The draw's seed is stored with the draw, so a draw can be replayed and explained (the legacy shuffle had no seed).
--   * Every parent column is frozen (SQLSTATE 23001); every cross-reference trigger opens with app.refuse_non_member.
--     RLS read policies are organisation-scoped through app.is_org_member. The Per-event window lock covers every table.
--
-- rollback:
--   drop table if exists liga_match_reopens;
--   drop table if exists liga_tie_settlements;
--   drop table if exists liga_vote_log;
--   drop table if exists liga_vote_counts;
--   drop table if exists liga_seats;
--   drop table if exists liga_matches;
--   drop table if exists liga_brewers;
--   drop table if exists liga_draws;
--   drop table if exists liga_settings;
--   drop function if exists app.check_liga_reopen();
--   drop function if exists app.check_liga_tie_settlement();
--   drop function if exists app.check_liga_vote_log();
--   drop function if exists app.check_liga_vote();
--   drop function if exists app.check_liga_seat();
--   drop function if exists app.check_liga_match();
--   drop function if exists app.check_liga_brewer();
--   drop function if exists app.liga_settings_locked();
--   drop function if exists app.liga_names_ok(text[], int, int);

-- A list of short, distinct, non-blank names (device labels, the two Final judges). Immutable so a check can use it.
create or replace function app.liga_names_ok(p_names text[], p_max_items int, p_max_len int)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_names is not null
     and coalesce(cardinality(p_names), 0) <= p_max_items
     and not exists (
       select 1 from unnest(p_names) n
        where n is null or btrim(n) = '' or n <> btrim(n) or length(n) > p_max_len)
     and (select count(distinct lower(n)) from unnest(p_names) n) = coalesce(cardinality(p_names), 0);
$$;
revoke all on function app.liga_names_ok(text[], int, int) from public, anon, authenticated, service_role;

-- ============ settings ============
-- rounds: chosen at setup; once any match is scored it can only be REDUCED (spec Q12). scoring_rule: the version of the
-- points rule this event was played under, so a later rule never re-scores an old event (spec 11). devices_enabled needs
-- the liga_devices plan key (checked by the door, which is where entitlements are decided).

create table liga_settings (
  event_id         uuid primary key references events(id) on delete cascade,
  rounds           smallint not null default 2,
  scoring_rule     smallint not null default 1,
  devices_enabled  boolean not null default false,
  devices          text[] not null default '{}',
  final_judges     text[] not null default '{}',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint liga_settings_rounds_valid check (rounds between 1 and 15),
  constraint liga_settings_scoring_rule_valid check (scoring_rule = 1),
  constraint liga_settings_devices_valid check (app.liga_names_ok(devices, 12, 40)),
  constraint liga_settings_devices_listed check (not devices_enabled or cardinality(devices) > 0),
  constraint liga_settings_judges_valid check (app.liga_names_ok(final_judges, 2, 60))
);
alter table liga_settings enable row level security;
create trigger trg_liga_settings_set_updated_at
  before update on liga_settings
  for each row execute function app.set_updated_at();
create trigger trg_liga_settings_event_immutable
  before update on liga_settings
  for each row execute function app.forbid_parent_change('event_id');

-- The lock: once a match is confirmed the number of rounds can only go down and the scoring rule cannot change.
-- Defence in depth: the door checks first and gives the friendly refusal; this holds for any other writer.
create or replace function app.liga_settings_locked()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (select 1 from public.liga_matches m where m.event_id = new.event_id and m.confirmed_at is not null)
     and (new.rounds > old.rounds or new.scoring_rule <> old.scoring_rule) then
    raise exception 'liga setup is locked: scoring has started' using errcode = '23001', hint = 'liga_setup_locked';
  end if;
  return new;
end;
$$;
revoke all on function app.liga_settings_locked() from public, anon, authenticated, service_role;
create trigger trg_liga_settings_locked
  before update on liga_settings
  for each row execute function app.liga_settings_locked();

-- ============ the draws: one row per (re)draw, with the seed ============
-- seq counts the draws of an event from 1. reason: the first draw, a redraw before scoring started, or the redraw of the
-- unplayed rounds for a late arrival. field: the entry ids the draw was made for, so it can be replayed.

create table liga_draws (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references events(id) on delete cascade,
  seq         int not null,
  reason      text not null,
  from_round  smallint not null default 1,
  seed        text not null,
  field       uuid[] not null,
  created_at  timestamptz not null default now(),
  unique (event_id, seq),
  constraint liga_draws_seq_valid check (seq >= 1),
  constraint liga_draws_reason_valid check (reason in ('draw', 'redraw', 'late_arrival')),
  constraint liga_draws_from_round_valid check (from_round >= 1),
  constraint liga_draws_seed_valid check (length(seed) between 1 and 200),
  constraint liga_draws_field_valid check (cardinality(field) between 2 and 60)
);
alter table liga_draws enable row level security;
create trigger trg_liga_draws_event_immutable
  before update on liga_draws
  for each row execute function app.forbid_parent_change('event_id');

-- ============ brewers: who is in the league, and the flags a season would need ============
-- A brewer is an event_entries row (the roster the platform already has). joined_from_round > 1 marks a late arrival
-- (their earlier rounds are forfeited: no match, no points). withdrawn_after_round marks a brewer who left: their
-- confirmed matches and points stay and the row is shown greyed.

create table liga_brewers (
  id                     uuid primary key default gen_random_uuid(),
  event_id               uuid not null references events(id) on delete cascade,
  -- NO ACTION on purpose: a roster entry in the league cannot be deleted (withdraw it)
  entry_id               uuid not null references event_entries(id),
  joined_from_round      smallint not null default 1,
  withdrawn_after_round  smallint,
  withdrawn_at           timestamptz,
  created_at             timestamptz not null default now(),
  unique (event_id, entry_id),
  constraint liga_brewers_joined_valid check (joined_from_round >= 1),
  constraint liga_brewers_withdrawn_valid check (withdrawn_after_round is null or withdrawn_after_round >= 0),
  constraint liga_brewers_withdrawn_together check ((withdrawn_after_round is null) = (withdrawn_at is null))
);
alter table liga_brewers enable row level security;
create index on liga_brewers (event_id);
create index on liga_brewers (entry_id);
create trigger trg_liga_brewers_parent_immutable
  before update on liga_brewers
  for each row execute function app.forbid_parent_change('event_id', 'entry_id');

create or replace function app.check_liga_brewer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.refuse_non_member(app.org_id_for_event_internal(new.event_id), 'liga_brewers');
  if (select e.event_id from public.event_entries e where e.id = new.entry_id) is distinct from new.event_id then
    raise exception 'liga_brewers.entry_id must belong to the same event';
  end if;
  return new;
end;
$$;
revoke all on function app.check_liga_brewer() from public, anon, authenticated, service_role;
create trigger trg_liga_brewers_xref
  before insert or update on liga_brewers
  for each row execute function app.check_liga_brewer();

-- ============ matches ============
-- type: triad (three brewers), duo (two), walkover (two: seat 1 came, seat 2 did not; the absent brewer scores 0 and the
-- other wins), rest (one brewer with no match: a late arrival in a round that cannot take them). A Final is round 0,
-- is_final, a triad (three brewers) or a duo (the rare Final of two). judge_vote_entry_id is the tiebreaker judge's pick
-- (a raw input like a vote). confirmed_at is the organiser pressing Confirm: the result itself is derived.

create table liga_matches (
  id                    uuid primary key default gen_random_uuid(),
  event_id              uuid not null references events(id) on delete cascade,
  round                 smallint not null,
  position              smallint not null,
  type                  text not null,
  is_final              boolean not null default false,
  judge_vote_entry_id   uuid references event_entries(id),
  -- a brewer of a regular group of three who did not come to THIS match: the other two play it as a duo (3 and 1 points,
  -- the judge on 1-1) and the absent brewer scores 0 and is counted as missed. Set by liga_mark_absent while no vote is in.
  absent_entry_id       uuid references event_entries(id),
  confirmed_at          timestamptz,
  created_at            timestamptz not null default now(),
  unique (event_id, round, position),
  constraint liga_matches_round_valid check (round between 0 and 15),
  constraint liga_matches_position_valid check (position >= 1),
  constraint liga_matches_type_valid check (type in ('triad', 'duo', 'walkover', 'rest')),
  constraint liga_matches_final_is_round_zero check (is_final = (round = 0)),
  constraint liga_matches_final_type check (not is_final or type in ('triad', 'duo')),
  constraint liga_matches_rest_unjudged check (type not in ('walkover', 'rest') or judge_vote_entry_id is null),
  constraint liga_matches_rest_unconfirmed check (type <> 'rest' or confirmed_at is null),
  constraint liga_matches_absent_valid check (absent_entry_id is null or (type = 'triad' and not is_final))
);
alter table liga_matches enable row level security;
create index on liga_matches (event_id);
create index on liga_matches (judge_vote_entry_id);
create index on liga_matches (absent_entry_id);
create unique index liga_matches_one_final on liga_matches (event_id) where is_final;
create trigger trg_liga_matches_parent_immutable
  before update on liga_matches
  for each row execute function app.forbid_parent_change('event_id');

create or replace function app.check_liga_match()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.refuse_non_member(app.org_id_for_event_internal(new.event_id), 'liga_matches');
  if new.judge_vote_entry_id is not null
     and not exists (select 1 from public.liga_seats s where s.match_id = new.id and s.entry_id = new.judge_vote_entry_id) then
    raise exception 'liga_matches.judge_vote_entry_id must be a brewer of the match' using hint = 'liga_judge_pick_invalid';
  end if;
  if new.absent_entry_id is not null then
    if not exists (select 1 from public.liga_seats s where s.match_id = new.id and s.entry_id = new.absent_entry_id) then
      raise exception 'liga_matches.absent_entry_id must be a brewer of the match' using hint = 'liga_seat_invalid';
    end if;
    if new.absent_entry_id is not distinct from new.judge_vote_entry_id then
      raise exception 'the absent brewer cannot be the tiebreaker pick' using hint = 'liga_judge_pick_invalid';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function app.check_liga_match() from public, anon, authenticated, service_role;
create trigger trg_liga_matches_xref
  before insert or update on liga_matches
  for each row execute function app.check_liga_match();

-- ============ seats ============

create table liga_seats (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references events(id) on delete cascade,
  match_id    uuid not null references liga_matches(id) on delete cascade,
  position    smallint not null,
  -- NO ACTION on purpose, like Throwdown's slots: a roster entry in a match cannot be deleted (withdraw it)
  entry_id    uuid not null references event_entries(id),
  -- the brewing device, optional, only when the event's setup lists devices (checked by the door)
  device      text,
  created_at  timestamptz not null default now(),
  unique (match_id, position),
  unique (match_id, entry_id),
  constraint liga_seats_position_valid check (position between 1 and 3),
  constraint liga_seats_device_valid check (device is null or (device = btrim(device) and length(device) between 1 and 40))
);
alter table liga_seats enable row level security;
create index on liga_seats (event_id);
create index on liga_seats (entry_id);
create trigger trg_liga_seats_parent_immutable
  before update on liga_seats
  for each row execute function app.forbid_parent_change('event_id', 'match_id', 'entry_id');

create or replace function app.check_liga_seat()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event uuid;
  v_type  text;
  v_max   int;
begin
  perform app.refuse_non_member(app.org_id_for_event_internal(new.event_id), 'liga_seats');
  select m.event_id, m.type into v_event, v_type from public.liga_matches m where m.id = new.match_id;
  if v_event is distinct from new.event_id then
    raise exception 'liga_seats.match_id must belong to the same event';
  end if;
  if (select e.event_id from public.event_entries e where e.id = new.entry_id) is distinct from new.event_id then
    raise exception 'liga_seats.entry_id must belong to the same event';
  end if;
  v_max := case v_type when 'triad' then 3 when 'rest' then 1 else 2 end;
  if new.position > v_max then
    raise exception 'a % has no seat %', v_type, new.position;
  end if;
  return new;
end;
$$;
revoke all on function app.check_liga_seat() from public, anon, authenticated, service_role;
create trigger trg_liga_seats_xref
  before insert or update on liga_seats
  for each row execute function app.check_liga_seat();

-- ============ votes: a COUNT per cup, never per voter (owner decision 2026-12-22) ============
-- The old app recorded whose cup each brewer voted for but only ever used the counts, and blind tasting is better served by
-- recording none: the Stage Manager taps a cup once per vote it received. One row per match, stage and cup holds how many
-- votes that cup got (a cup with none has no row). stage 'first' is the blind vote; 'revote' is the vote between the two
-- cups a first vote left level or unordered (it only ORDERS them: it never adds to the votes a brewer received). The voters
-- of a match are its brewers, plus the two external judges in a Final: a total above that number is refused, and Confirm
-- refuses unless the total is exact. A dispute is about how many votes a cup got, so EVERY change is kept in liga_vote_log.

create table liga_vote_counts (
  id            uuid primary key default gen_random_uuid(),
  event_id      uuid not null references events(id) on delete cascade,
  match_id      uuid not null references liga_matches(id) on delete cascade,
  stage         text not null default 'first',
  cup_entry_id  uuid not null references event_entries(id),
  votes         smallint not null,
  updated_at    timestamptz not null default now(),
  unique (match_id, stage, cup_entry_id),
  constraint liga_votes_stage_valid check (stage in ('first', 'revote')),
  constraint liga_votes_count_valid check (votes between 1 and 5)
);
alter table liga_vote_counts enable row level security;
create index on liga_vote_counts (event_id);
create index on liga_vote_counts (cup_entry_id);
create trigger trg_liga_votes_set_updated_at
  before update on liga_vote_counts
  for each row execute function app.set_updated_at();
create trigger trg_liga_votes_parent_immutable
  before update on liga_vote_counts
  for each row execute function app.forbid_parent_change('event_id', 'match_id', 'cup_entry_id', 'stage');

-- A vote count needs a real cup of THIS match, on a match that takes votes and is not yet decided, and the total for the
-- stage can never exceed the voters of the match (3 for a triad, 2 for a duo, 5 for a Final, 4 for a two-brewer Final).
-- (The corrupt vote set that would make the rules throw is refused here, before it is stored.)
create or replace function app.check_liga_vote()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event     uuid;
  v_type      text;
  v_final     boolean;
  v_confirmed timestamptz;
  v_voters    int;
  v_others    int;
begin
  perform app.refuse_non_member(app.org_id_for_event_internal(new.event_id), 'liga_vote_counts');
  select m.event_id, m.type, m.is_final, m.confirmed_at into v_event, v_type, v_final, v_confirmed
    from public.liga_matches m where m.id = new.match_id;
  if v_event is distinct from new.event_id then
    raise exception 'liga_vote_counts.match_id must belong to the same event';
  end if;
  if v_type in ('walkover', 'rest') then
    raise exception 'liga_vote_counts: a % takes no votes', v_type using hint = 'liga_match_not_voted';
  end if;
  if v_confirmed is not null then
    raise exception 'liga_vote_counts: the match is already decided' using errcode = '23001', hint = 'liga_match_decided';
  end if;
  if not exists (select 1 from public.liga_seats s where s.match_id = new.match_id and s.entry_id = new.cup_entry_id)
     or exists (select 1 from public.liga_matches x where x.id = new.match_id and x.absent_entry_id = new.cup_entry_id) then
    raise exception 'liga_vote_counts: the cup is not a brewer of this match' using hint = 'liga_cup_invalid';
  end if;
  -- the brewers present vote (an absent brewer does not), and in a Final the two external judges as well
  v_voters := (select count(*) from public.liga_seats s where s.match_id = new.match_id)
              - (select count(*) from public.liga_matches x where x.id = new.match_id and x.absent_entry_id is not null)
              + case when v_final then 2 else 0 end;
  select coalesce(sum(v.votes), 0) into v_others from public.liga_vote_counts v
   where v.match_id = new.match_id and v.stage = new.stage and v.id <> new.id;
  if v_others + new.votes > v_voters then
    raise exception 'liga_vote_counts: more votes than voters (% in this match)', v_voters using hint = 'liga_votes_too_many';
  end if;
  return new;
end;
$$;
revoke all on function app.check_liga_vote() from public, anon, authenticated, service_role;
create trigger trg_liga_votes_xref
  before insert or update on liga_vote_counts
  for each row execute function app.check_liga_vote();

-- ============ the audit log of every vote change (kept for disputes) ============
-- One row per change a door made: the first or revote count of a cup (old and new count, null when there was none) or the
-- tiebreaker judge's pick (field 'tiebreak': old and new are the picked brewer's entry id, as text). Written by the doors
-- only (the API roles hold SELECT only), never updated or deleted by a door. match_id is plain (no foreign key) so the
-- record outlives a match a redraw removes.

create table liga_vote_log (
  id            uuid primary key default gen_random_uuid(),
  event_id      uuid not null references events(id) on delete cascade,
  match_id      uuid not null,
  field         text not null,
  cup_entry_id  uuid,
  old_value     text,
  new_value     text,
  changed_by    uuid,
  changed_at    timestamptz not null default clock_timestamp(),
  constraint liga_vote_log_field_valid check (field in ('first', 'revote', 'tiebreak'))
);
alter table liga_vote_log enable row level security;
create index on liga_vote_log (event_id, changed_at);
create index on liga_vote_log (match_id, changed_at);
create trigger trg_liga_vote_log_parent_immutable
  before update on liga_vote_log
  for each row execute function app.forbid_parent_change('event_id', 'match_id');

create or replace function app.check_liga_vote_log()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.refuse_non_member(app.org_id_for_event_internal(new.event_id), 'liga_vote_log');
  return new;
end;
$$;
revoke all on function app.check_liga_vote_log() from public, anon, authenticated, service_role;
create trigger trg_liga_vote_log_xref
  before insert or update on liga_vote_log
  for each row execute function app.check_liga_vote_log();

-- ============ how a tie at the cut was settled (spec 5) ============
-- One per event. tied: the brewers level on every table key across the cut line; through: the ones who went through, in
-- exactly the `places` the locked-in brewers left; recorded_by: the signed-in organiser. Shown on the Report and on
-- published results ("decided by rock-paper-scissors"). A one-off record: it is never folded into points.

create table liga_tie_settlements (
  id                 uuid primary key default gen_random_uuid(),
  event_id           uuid not null unique references events(id) on delete cascade,
  method             text not null,
  tied_entry_ids     uuid[] not null,
  through_entry_ids  uuid[] not null,
  places             smallint not null,
  recorded_by        uuid not null,
  created_at         timestamptz not null default now(),
  note               text,
  constraint liga_tie_method_valid check (method in ('rock_paper_scissors', 'coin_toss', 'play_off', 'organiser_call', 'other')),
  constraint liga_tie_places_valid check (places >= 1 and cardinality(through_entry_ids) = places),
  constraint liga_tie_through_in_tied check (through_entry_ids <@ tied_entry_ids and cardinality(tied_entry_ids) > places),
  constraint liga_tie_note_valid check (note is null or length(note) <= 500)
);
alter table liga_tie_settlements enable row level security;
create trigger trg_liga_tie_settlements_event_immutable
  before update on liga_tie_settlements
  for each row execute function app.forbid_parent_change('event_id');

create or replace function app.check_liga_tie_settlement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.refuse_non_member(app.org_id_for_event_internal(new.event_id), 'liga_tie_settlements');
  if exists (
       select 1 from unnest(new.tied_entry_ids) t(id)
        where not exists (select 1 from public.event_entries e where e.id = t.id and e.event_id = new.event_id)) then
    raise exception 'liga_tie_settlements: every tied brewer must belong to the same event';
  end if;
  return new;
end;
$$;
revoke all on function app.check_liga_tie_settlement() from public, anon, authenticated, service_role;
create trigger trg_liga_tie_settlements_xref
  before insert or update on liga_tie_settlements
  for each row execute function app.check_liga_tie_settlement();

-- ============ the record of each undo (spec Q7: every edit of a confirmed match is audit-logged) ============
-- Written by liga_reopen_match and liga_undo_final. The previous result is recorded as WHO WON and HOW (a fact about what
-- was undone), never as points or positions. match_id is set null when the Final's row is deleted by an undo; the round and
-- position say which match it was.

create table liga_match_reopens (
  id                        uuid primary key default gen_random_uuid(),
  event_id                  uuid not null references events(id) on delete cascade,
  match_id                  uuid references liga_matches(id) on delete set null,
  action                    text not null,
  round                     smallint not null,
  match_position            smallint not null,
  match_type                text not null,
  previous_kind             text,
  previous_winner_entry_id  uuid references event_entries(id) on delete set null,
  previous_confirmed_at     timestamptz,   -- null when an undone Final had not been confirmed yet
  reopened_by               uuid,
  reopened_at               timestamptz not null default now(),
  constraint liga_match_reopens_action_valid check (action in ('reopen', 'undo_final'))
);
alter table liga_match_reopens enable row level security;
create index on liga_match_reopens (event_id);
create index on liga_match_reopens (match_id);
create index on liga_match_reopens (previous_winner_entry_id);
create trigger trg_liga_match_reopens_parent_immutable
  before update on liga_match_reopens
  for each row execute function app.forbid_parent_change('event_id');

create or replace function app.check_liga_reopen()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.refuse_non_member(app.org_id_for_event_internal(new.event_id), 'liga_match_reopens');
  if new.match_id is not null
     and (select m.event_id from public.liga_matches m where m.id = new.match_id) is distinct from new.event_id then
    raise exception 'liga_match_reopens.match_id must belong to the same event';
  end if;
  return new;
end;
$$;
revoke all on function app.check_liga_reopen() from public, anon, authenticated, service_role;
create trigger trg_liga_match_reopens_xref
  before insert or update on liga_match_reopens
  for each row execute function app.check_liga_reopen();

-- ============ row-level security: org members read; nobody writes directly ============

create policy liga_settings_read on liga_settings for select using (app.is_org_member(app.org_id_for_event(event_id)));
create policy liga_draws_read on liga_draws for select using (app.is_org_member(app.org_id_for_event(event_id)));
create policy liga_brewers_read on liga_brewers for select using (app.is_org_member(app.org_id_for_event(event_id)));
create policy liga_matches_read on liga_matches for select using (app.is_org_member(app.org_id_for_event(event_id)));
create policy liga_seats_read on liga_seats for select using (app.is_org_member(app.org_id_for_event(event_id)));
create policy liga_votes_read on liga_vote_counts for select using (app.is_org_member(app.org_id_for_event(event_id)));
create policy liga_vote_log_read on liga_vote_log for select using (app.is_org_member(app.org_id_for_event(event_id)));
create policy liga_tie_settlements_read on liga_tie_settlements for select using (app.is_org_member(app.org_id_for_event(event_id)));
create policy liga_match_reopens_read on liga_match_reopens for select using (app.is_org_member(app.org_id_for_event(event_id)));

-- ============ the Per-event window lock (20261023140000; test 056): same restrictive policy text as Throwdown's ============

do $pol$
declare
  s record;
begin
  for s in select * from (values
    ('liga_settings',        'event_id'),
    ('liga_draws',           'event_id'),
    ('liga_brewers',         'event_id'),
    ('liga_matches',         'event_id'),
    ('liga_seats',           'event_id'),
    ('liga_vote_counts',           'event_id'),
    ('liga_vote_log',        'event_id'),
    ('liga_tie_settlements', 'event_id'),
    ('liga_match_reopens',   'event_id')
  ) as v(tbl, ev) loop
    execute format(
      'create policy %I on public.%I as restrictive for all to authenticated using (not (select app.window_lock_on()) or not coalesce((%s) in (select app.window_locked_events()), false)) with check (not (select app.window_lock_on()) or not coalesce((%s) in (select app.window_locked_events()), false))',
      s.tbl || '_window_lock', s.tbl, s.ev, s.ev);
  end loop;
end
$pol$;

-- ============ grants: SELECT only (every write is a SECURITY DEFINER function) ============

revoke all on liga_settings, liga_draws, liga_brewers, liga_matches, liga_seats, liga_vote_counts, liga_vote_log, liga_tie_settlements,
  liga_match_reopens from anon, authenticated;
grant select on liga_settings to authenticated;
grant select on liga_draws to authenticated;
grant select on liga_brewers to authenticated;
grant select on liga_matches to authenticated;
grant select on liga_seats to authenticated;
grant select on liga_vote_counts to authenticated;
grant select on liga_vote_log to authenticated;
grant select on liga_tie_settlements to authenticated;
grant select on liga_match_reopens to authenticated;
