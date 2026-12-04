-- Seduh Score Next - the organiser's note on published results (spec: docs/specs/RESULTS-NOTE-SPEC.md, owner decisions 2026-11-29)
--
-- Why: "Note from the organisers" was only ever a key inside public_results.payload, and "Update published results"
-- rebuilds the payload, so the next republish silently deleted a note written by SQL (Throwdown Vol 3, 3-way final).
--
-- What changes:
--   * public_results gains organiser_note (1 to 300 characters), organiser_note_by and organiser_note_at.
--   * app.clean_results_note(text): the one cleaning rule, in SQL. Trims, turns runs of CR / LF / tab into one space, refuses
--     any other control character and the invisible text-direction characters (the set core/orgLabel.js removes, plus the
--     two line separators), refuses more than 300 characters (hint note_too_long, never cut silently). Empty means no note.
--   * app.stamp_public_results_org() (the existing BEFORE INSERT OR UPDATE trigger) now ALSO owns the note: it cleans
--     organiser_note, stamps who and when for an API caller, drops organiserNote and organiserNoteAt from the incoming
--     payload and puts them back from the columns. So a republish keeps the note, a publisher cannot plant a note by putting
--     it in the payload, and a member who writes the column directly gets the same cleaning as the RPC.
--   * public.set_results_note(p_org_id, p_event_id, p_note): the organiser's door. Same posture as publish_event_results
--     (SECURITY INVOKER, org check against the event's own organisation first, so a wrong organisation and a missing event
--     answer alike). No published row: P0001, hint results_not_published. It never changes published_at (a note is not a
--     republish). Answers { note, noteAt }.
--   * the payload gains organiserNoteAt next to organiserNote, so the public page can show "Updated <date>" (anon cannot read
--     the new columns: the anon column grant is unchanged and does not list them).
--   * backfill: an existing payload.organiserNote (the live Vol 3 note) moves into the column, by and at left null.
--
-- Not changed: unpublish_event_results (the row goes, and the note with it: owner decision 1), publish_event_results (its
-- on-conflict update never names the new columns), archive_tick (inserts only when no row exists).
--
-- rollback (run in this order; the stamp function goes back to its 20261011170000_tenancy_anon_expand.sql body):
--   drop function if exists public.set_results_note(uuid, uuid, text);
--   create or replace function app.stamp_public_results_org() returns trigger language plpgsql security definer set search_path = '' as $fn$
--   declare v_name text; v_slug text;
--   begin
--     if new.payload is null or jsonb_typeof(new.payload) <> 'object' then
--       raise exception 'public_results: the payload must be a JSON object' using errcode = '22023';
--     end if;
--     if octet_length((new.payload - 'org_name' - 'org_slug')::text) > 262144 then
--       raise exception 'public_results: the payload is too large (256 KB at most)' using errcode = '22023', hint = 'payload_too_large';
--     end if;
--     select o.name, o.slug into v_name, v_slug from public.orgs o where o.id = new.org_id;
--     new.payload := (new.payload - 'org_name' - 'org_slug') || jsonb_build_object('org_name', v_name, 'org_slug', v_slug);
--     return new;
--   end; $fn$;
--   drop function if exists app.clean_results_note(text);
--   alter table public_results drop constraint if exists public_results_organiser_note_len;
--   alter table public_results drop column if exists organiser_note_at;
--   alter table public_results drop column if exists organiser_note_by;
--   alter table public_results drop column if exists organiser_note;
--   (the payload keeps organiserNote / organiserNoteAt until the next republish, which is the behaviour before this migration)

alter table public_results
  add column organiser_note    text,
  add column organiser_note_by uuid references auth.users(id) on delete set null,
  add column organiser_note_at timestamptz;

alter table public_results
  add constraint public_results_organiser_note_len
  check (organiser_note is null or char_length(organiser_note) between 1 and 300);

create or replace function app.clean_results_note(p_note text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text;
begin
  if p_note is null then
    return null;
  end if;
  v := btrim(regexp_replace(p_note, '[\r\n\t]+', ' ', 'g'));
  if v = '' then
    return null;
  end if;
  -- C0 controls (CR / LF / tab are already spaces), DEL, C1 controls, the invisible text-direction characters and the
  -- two line separators: an unclosed override would make everything after the note render backwards.
  if v ~ '[\x01-\x1f\x7f]|[\u0080-\u009f]|[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u206a-\u206f\u2028\u2029]' then
    raise exception 'results note: the note has a character that cannot be shown'
      using errcode = '22023', hint = 'note_bad_character';
  end if;
  if char_length(v) > 300 then
    raise exception 'results note: the note is longer than 300 characters'
      using errcode = '22023', hint = 'note_too_long';
  end if;
  return v;
end;
$$;

revoke all on function app.clean_results_note(text) from public, anon, authenticated, service_role;

create or replace function app.stamp_public_results_org()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_slug text;
  v_note jsonb := '{}'::jsonb;
begin
  if new.payload is null or jsonb_typeof(new.payload) <> 'object' then
    raise exception 'public_results: the payload must be a JSON object'
      using errcode = '22023';
  end if;

  -- Measured WITHOUT the stamp keys, so a payload that fit the first time still fits when the row is
  -- written again (the stored copy already carries the stamp).
  if octet_length((new.payload - 'org_name' - 'org_slug' - 'organiserNote' - 'organiserNoteAt')::text) > 262144 then
    raise exception 'public_results: the payload is too large (256 KB at most)'
      using errcode = '22023', hint = 'payload_too_large';
  end if;

  -- The organiser's note lives in its own columns; the payload only ever shows a copy of them.
  if tg_op = 'INSERT' or new.organiser_note is distinct from old.organiser_note then
    new.organiser_note := app.clean_results_note(new.organiser_note);
    if new.organiser_note is null then
      new.organiser_note_by := null;
      new.organiser_note_at := null;
    elsif auth.uid() is not null then
      new.organiser_note_by := auth.uid();
      new.organiser_note_at := now();
    elsif tg_op = 'UPDATE' and new.organiser_note_at is not distinct from old.organiser_note_at then
      -- owner SQL / service role changed the text: the old author and date no longer describe it
      new.organiser_note_by := null;
      new.organiser_note_at := now();
    end if;
  elsif auth.uid() is not null then
    -- an API caller cannot rewrite who or when
    new.organiser_note_by := old.organiser_note_by;
    new.organiser_note_at := old.organiser_note_at;
  end if;

  if new.organiser_note is not null then
    v_note := jsonb_build_object('organiserNote', new.organiser_note);
    if new.organiser_note_at is not null then
      v_note := v_note || jsonb_build_object('organiserNoteAt', new.organiser_note_at);
    end if;
  end if;

  select o.name, o.slug into v_name, v_slug from public.orgs o where o.id = new.org_id;

  new.payload := (new.payload - 'org_name' - 'org_slug' - 'organiserNote' - 'organiserNoteAt')
                 || jsonb_build_object('org_name', v_name, 'org_slug', v_slug)
                 || v_note;
  return new;
end;
$$;

revoke all on function app.stamp_public_results_org() from public, anon, authenticated, service_role;

create or replace function public.set_results_note(p_org_id uuid, p_event_id uuid, p_note text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_note text;
  v_at   timestamptz;
begin
  if p_org_id is null or p_org_id is distinct from app.org_id_for_event(p_event_id) then
    raise exception 'set_results_note: event % not found', p_event_id;
  end if;

  -- The cleaning and its refusals (note_too_long, note_bad_character) run in the stamp trigger, which is SECURITY DEFINER:
  -- this function runs as the caller, who has no execute on app.clean_results_note and should not.
  update public.public_results
     set organiser_note = p_note
   where event_id = p_event_id and org_id = p_org_id
  returning organiser_note, organiser_note_at into v_note, v_at;

  if not found then
    raise exception 'set_results_note: results for event % are not published', p_event_id
      using errcode = 'P0001', hint = 'results_not_published';
  end if;

  return jsonb_build_object('note', v_note, 'noteAt', v_at);
end;
$$;

revoke execute on function public.set_results_note(uuid, uuid, text) from public, anon;
grant execute on function public.set_results_note(uuid, uuid, text) to authenticated, service_role;

-- Backfill: the live Vol 3 note moves from the payload into the column (by and at stay null). Only a note the cleaning
-- rule accepts is moved; the trigger then rewrites the payload from the column.
update public_results
   set organiser_note = payload->>'organiserNote'
 where jsonb_typeof(payload->'organiserNote') = 'string'
   and btrim(payload->>'organiserNote') <> ''
   and char_length(btrim(payload->>'organiserNote')) <= 300
   and payload->>'organiserNote' !~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]|[\u0080-\u009f]|[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u206a-\u206f\u2028\u2029]';
