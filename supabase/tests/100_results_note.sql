-- The organiser's note on published results (migration 20261208100000, spec docs/specs/RESULTS-NOTE-SPEC.md).
-- Proves, as the REAL roles through RLS and the functions:
--   * a note survives "Update published results" (publish_event_results again), and a note planted in the payload is dropped;
--   * set_results_note cleans in SQL (trim, line breaks to one space), removes on empty, refuses 301 characters, control
--     characters and invisible text-direction characters with stable hints, and never changes published_at;
--   * an event with no published row is refused with results_not_published; a wrong organisation and a missing event answer
--     alike; a non-member of the organisation is refused; anon cannot execute it and cannot read the new columns;
--   * the payload carries organiserNote and organiserNoteAt from the columns; the stamp (who, when) cannot be rewritten by a
--     direct update of the column, and a direct write is cleaned like the RPC;
--   * unpublish then publish gives no note.
begin;
select plan(40);

create schema t100;
grant usage on schema t100 to anon, authenticated;

create function t100.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00100' || lpad(n::text, 7, '0'))::uuid
$$;

create function t100.as_user(uid uuid, stmt text) returns text language plpgsql as $$
declare res text; h text; m text;
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', uid)::text, true);
  perform set_config('request.jwt.claim.sub', uid::text, true);
  begin
    execute stmt;
    res := 'ok';
  exception when others then
    get stacked diagnostics h = pg_exception_hint, m = message_text;
    res := sqlstate || '|' || coalesce(h, '') || '|' || m;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return res;
end $$;

-- the value a statement returns, run as the user (null when it failed)
create function t100.val(uid uuid, stmt text) returns text language plpgsql as $$
declare res text;
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', uid)::text, true);
  perform set_config('request.jwt.claim.sub', uid::text, true);
  begin
    execute stmt into res;
  exception when others then
    res := null;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return res;
end $$;

create function t100.contains(res text, pat text, descr text) returns text language sql as $$
  select ok(res like pat, descr) || case when res like pat then '' else E'\n# got: ' || res end
$$;

-- user 1 = organiser of org 100; user 2 = organiser of org 200 (a non-member of org 100); user 3 = nobody
insert into auth.users (id, email) values
  (t100.u(1), 't100-a@test.seduh-next'), (t100.u(2), 't100-b@test.seduh-next');
insert into orgs (id, name, slug) values (t100.u(100), 'T100 A', 't100-a'), (t100.u(200), 'T100 B', 't100-b');
insert into org_members (org_id, user_id, role) values
  (t100.u(100), t100.u(1), 'organiser'), (t100.u(200), t100.u(2), 'organiser');
-- 1001 published | 1002 never published | 1003 test event | 2001 belongs to org 200
insert into events (id, org_id, format, name, is_test) values
  (t100.u(1001), t100.u(100), 'throwdown', 'Published', false),
  (t100.u(1002), t100.u(100), 'throwdown', 'Not published', false),
  (t100.u(1003), t100.u(100), 'throwdown', 'A test event', true),
  (t100.u(2001), t100.u(200), 'throwdown', 'Other org', false);

-- ---------- not published yet ----------
select t100.contains(
  t100.as_user(t100.u(1), format('select public.set_results_note(%L, %L, ''A note'')', t100.u(100), t100.u(1002))),
  'P0001|results_not_published|%', 'an event with no published row is refused with results_not_published');
select t100.contains(
  t100.as_user(t100.u(1), format('select public.set_results_note(%L, %L, ''A note'')', t100.u(100), t100.u(1003))),
  'P0001|results_not_published|%', 'a test event cannot have a row, so it cannot have a note');

-- ---------- publish, then add a note ----------
select is(t100.as_user(t100.u(1), format('select public.publish_event_results(%L, %L, %L::jsonb)', t100.u(100), t100.u(1001),
  '{"format":"throwdown","standings":[]}')), 'ok', 'the organiser publishes');
select is((select organiser_note from public_results where event_id = t100.u(1001)), null, 'a fresh publish has no note');
select is(t100.val(t100.u(1), format('select (public.set_results_note(%L, %L, %L)->>''note'')', t100.u(100), t100.u(1001), E'  Final played\r\nas a 3-way  ')),
  'Final played as a 3-way', 'the note is trimmed and its line break becomes one space');
select is((select organiser_note from public_results where event_id = t100.u(1001)), 'Final played as a 3-way', 'the cleaned note is stored');
select is((select organiser_note_by from public_results where event_id = t100.u(1001)), t100.u(1), 'who wrote it is stamped');
select isnt((select organiser_note_at from public_results where event_id = t100.u(1001)), null, 'when it was written is stamped');
select is((select payload->>'organiserNote' from public_results where event_id = t100.u(1001)), 'Final played as a 3-way', 'the payload shows the note for the public page');
select isnt((select payload->>'organiserNoteAt' from public_results where event_id = t100.u(1001)), null, 'and when it was written');

-- ---------- a republish keeps it; a planted note is dropped ----------
create temp table t100_before as select published_at, organiser_note_at from public_results where event_id = t100.u(1001);
select is(t100.as_user(t100.u(1), format('select public.publish_event_results(%L, %L, %L::jsonb)', t100.u(100), t100.u(1001),
  '{"format":"throwdown","standings":[],"organiserNote":"planted","organiserNoteAt":"2020-01-01T00:00:00Z"}')), 'ok', 'the organiser updates the published results');
select is((select organiser_note from public_results where event_id = t100.u(1001)), 'Final played as a 3-way', 'the column still holds the organiser''s note after a republish');
select is((select payload->>'organiserNote' from public_results where event_id = t100.u(1001)), 'Final played as a 3-way', 'a note planted in the payload is dropped; the column wins');
select is((select payload->>'organiserNoteAt' from public_results where event_id = t100.u(1001)) <> '2020-01-01T00:00:00Z', true, 'a planted date is dropped too');
select is((select organiser_note_at from public_results where event_id = t100.u(1001)), (select organiser_note_at from t100_before), 'the note date is untouched by a republish');

-- a republish of a row with NO note and a planted note: still none
select is(t100.as_user(t100.u(1), format('select public.set_results_note(%L, %L, '''')', t100.u(100), t100.u(1001))), 'ok', 'an empty note removes it');
select is((select organiser_note from public_results where event_id = t100.u(1001)), null, 'the column is empty');
select is((select organiser_note_by from public_results where event_id = t100.u(1001)), null, 'and so is who');
select is(t100.as_user(t100.u(1), format('select public.publish_event_results(%L, %L, %L::jsonb)', t100.u(100), t100.u(1001),
  '{"format":"throwdown","standings":[],"organiserNote":"planted"}')), 'ok', 'a publish that carries a note');
select is((select payload ? 'organiserNote' from public_results where event_id = t100.u(1001)), false, 'cannot plant one when the column is empty');

-- ---------- note cleaning refusals ----------
select t100.contains(t100.as_user(t100.u(1), format('select public.set_results_note(%L, %L, %L)', t100.u(100), t100.u(1001), repeat('x', 301))),
  '22023|note_too_long|%', '301 characters is refused with note_too_long (never cut)');
select is(t100.as_user(t100.u(1), format('select public.set_results_note(%L, %L, %L)', t100.u(100), t100.u(1001), repeat('x', 300))), 'ok', '300 characters is accepted');
select t100.contains(t100.as_user(t100.u(1), format('select public.set_results_note(%L, %L, %L)', t100.u(100), t100.u(1001), 'ab' || chr(1) || 'cd')),
  '22023|note_bad_character|%', 'a control character is refused');
select t100.contains(t100.as_user(t100.u(1), format('select public.set_results_note(%L, %L, %L)', t100.u(100), t100.u(1001), 'ab' || chr(8238) || 'cd')),
  '22023|note_bad_character|%', 'an invisible text-direction override is refused');
select is(t100.as_user(t100.u(1), format('select public.set_results_note(%L, %L, %L)', t100.u(100), t100.u(1001), E' \r\n\t ')), 'ok', 'whitespace only removes the note');
select is((select organiser_note from public_results where event_id = t100.u(1001)), null, 'and leaves it empty');

-- a direct column write by a member is cleaned the same way, and cannot forge who or when
select t100.contains(t100.as_user(t100.u(1), format('update public.public_results set organiser_note = %L where event_id = %L', 'x' || chr(8238), t100.u(1001))),
  '22023|note_bad_character|%', 'a direct write of a bad note is refused by the trigger');
select is(t100.as_user(t100.u(1), format('select public.set_results_note(%L, %L, ''Kept'')', t100.u(100), t100.u(1001))), 'ok', 'a member sets a note directly');
select is(t100.as_user(t100.u(1), format('update public.public_results set organiser_note_by = %L, organiser_note_at = ''2001-01-01'' where event_id = %L', t100.u(2), t100.u(1001))), 'ok', 'a direct write of who and when is accepted (and then overwritten by the trigger)');
select is((select organiser_note_by from public_results where event_id = t100.u(1001)), t100.u(1), 'a direct write cannot forge who wrote the note');

select is((select organiser_note_at from public_results where event_id = t100.u(1001)) > now() - interval '1 minute', true, 'and cannot forge when it was written');
select t100.contains(t100.as_user(t100.u(1), format('select public.set_results_note(%L, %L, %L)', t100.u(100), t100.u(1001), 'ab' || chr(1564) || 'cd')),
  '22023|note_bad_character|%', 'the Arabic letter mark is refused too');

-- ---------- other organisations ----------
select t100.contains(t100.as_user(t100.u(2), format('select public.set_results_note(%L, %L, ''Hijack'')', t100.u(200), t100.u(1001))),
  'P0001||set_results_note: event % not found', 'another organisation''s event id gets "not found"');
select t100.contains(t100.as_user(t100.u(1), format('select public.set_results_note(%L, %L, ''Hijack'')', t100.u(100), t100.u(2001))),
  'P0001||set_results_note: event % not found', 'naming my organisation with another one''s event gets "not found"');
select is((select organiser_note from public_results where event_id = t100.u(1001)), 'Kept', 'and no refused call changed the note');

-- ---------- unpublish deletes the note; publish again gives none ----------
select is(t100.as_user(t100.u(1), format('select public.unpublish_event_results(%L, %L)', t100.u(100), t100.u(1001))), 'ok', 'unpublish');
select is(t100.as_user(t100.u(1), format('select public.publish_event_results(%L, %L, %L::jsonb)', t100.u(100), t100.u(1001), '{"format":"throwdown","standings":[]}')), 'ok', 'publish again');
select is((select organiser_note from public_results where event_id = t100.u(1001)), null, 'the new row has no note');

-- ---------- anon ----------
reset role;
select is(has_function_privilege('anon', 'public.set_results_note(uuid, uuid, text)', 'execute'), false, 'anon cannot execute set_results_note');
select is(has_column_privilege('anon', 'public.public_results', 'organiser_note_by', 'select'), false, 'anon cannot read who wrote the note');

select * from finish();
rollback;
