# src/formats/liga-seduh/ — Liga Seduh format

**Stages 1 (pure rules) and 2 (database and doors) built, 2026-12-22; no screens or route yet in this directory's history, and the format is not offered to organisers.** Placeholder so a directory-scoped `CLAUDE.md` exists from this format's
first commit, rather than being retrofitted later.

Root non-negotiables apply here unconditionally — see
[the repo root CLAUDE.md](../../../CLAUDE.md) for the full list, especially the module
boundary: this directory may import from `src/core/`, never the reverse. Read
[src/formats/cup-taster/CLAUDE.md](../cup-taster/CLAUDE.md) first as the worked example
of what a format module actually looks like once built.

Before writing the first line of code here: check whether the thing you're about to
build already exists as a `core/` primitive (ranking, advancement, timeclamp, outbox,
viewer-shell, router, appShell, etc.) — reuse it unedited. If it _almost_ fits but not
quite, that's a signal to widen the `core/` primitive (with `module-boundary-checker`
sign-off) rather than fork a second implementation the way v4.x forked its timer.

## Module history

**Stage 1, pure modules (2026-12-22).** All pure (no DB, network, storage or DOM) and tested; nothing imports them yet.

- `resolveMatch.js`: votes in, placings and points out. Points 3/1/0 (duo 3/1). A revote only orders, never adds votes. Triad 2-1-0, sweep, 1-1-1 judge; duo 1-1 judge; Final of 5 votes (3 brewers + 2 judges), including the 3-1-1 split (the legacy app ordered the level pair by list position). `matchStage` says what is still missing, so Confirm shows only at `ready`. `WALKOVER_POINTS` is one constant (3) because the owner has not yet confirmed the value.
- `schedule.js`: groups of three, duos where the field needs them, nobody meets twice. Uses `core/seededShuffle`; the seed is returned to be stored. `validateSchedule` is the rule the server re-checks. `withdrawBrewer` changes only the groups holding the leaver (triad becomes duo, duo becomes walkover). `addLateBrewer` redraws unplayed rounds, or rests the newcomer. `maxRounds` is a ceiling, not a promise: small fields (5 to 7 brewers) cannot draw two rounds, so screens must use the draw's own answer.
- `standings.js`: table derived from confirmed regular matches (points, 1st places, votes; level brewers share a position via `core/ranking`). Final never feeds it. Withdrawn rows stay, flagged.
- `finalists.js`: locked-in brewers and the contested level group; tie settlement validation (method, who went through, recorder). Withdrawn brewers are skipped.
  Next stages: database and doors with security review, screens, audience, results publishing, demo data.

**Stage 2, database (2026-12-22).** Migrations `20270115100000` to `20270115140000`; pgTAP `135` to `137`.

- Nine tables (`liga_settings`, `liga_draws`, `liga_brewers`, `liga_matches`, `liga_seats`, `liga_vote_counts`, `liga_vote_log`, `liga_tie_settlements`, `liga_match_reopens`), read-only to API roles; every write is a `SECURITY DEFINER` door (`liga_*`, each with member, organisation, `events.format = 'liga_seduh'` and window-lock guards, a per-event advisory lock and `processed_operations` replay). Votes are a COUNT per cup, never per voter; every change is in `liga_vote_log`.
- Results and the league table are `security_invoker` views over `app.liga_resolve(match)`, which is held equal to `resolveMatch.js` by ONE fixture (`supabase/tests/fixtures/liga-parity.json`) played by both Vitest (`parityFixture.test.js`) and pgTAP `135`. After a rule change: `LIGA_PARITY_WRITE=1 npx vitest run parityFixture`, then paste the file into `135` between its markers.
- The walkover value (3 points, 0 votes) lives only in `app.liga_walkover_rule()`.
- A brewer who did not come to one group of three: `liga_mark_absent` sets `liga_matches.absent_entry_id` (only while no vote is in); the other two play a duo, the absent brewer scores 0 and the table counts a miss (`absences`), not a match played.
- Plan keys `liga_participants` (Community cap 8) and `liga_devices` (Per-event) ship dark. `load_liga_demo` / `clear_liga_demo` fill a TEST event for trying the screens.

**Stage 3, organiser screens (2026-12-22).** `eventScreen.js` mounts from the `liga_seduh` branch of the event-home dispatch in `main.js`; the format is not in the new-event list, so only an event made by hand or the demo reaches it.

- Data: `data.js` reads the tables and writes only through the doors (named arguments, `p_operation_id`, outbox for votes, judge pick, confirm, reopen, absent, withdraw, late arrival, Final). `words.js` words each refusal by the database's stable hint.
- Votes are counted per cup (`voteCounter.js`); a tap is laid over the server rows at once (`layPending`) so quick taps do not lose a vote. `matchCard.js` asks `resolveMatch` what is missing and previews the result; the database stays the authority.
- One brewer absent from ONE match: `resolveMatch.asPresent` turns the group of three into a duo of the two who came; the screen offers "Someone didn't come" until a vote is in.
- Before anything is scored a newcomer or a change of rounds is a REDRAW (the same button saves the rounds, then draws again: saving rounds does not redraw by itself); after the first confirmed match it is a late arrival. Withdrawal sends no draw: the database works out the changed groups.
- Setup wizard and plan card follow Throwdown's; the demo card is the shared `core/demoData` card on TEST events. Browser test: `tests/e2e/liga-event.spec.js` (demo to a finished Final; runs on the PC, project `dev-throwdown`).

**Stage 4, audience screens (2026-12-22).** The venue display and phone read ONE `live_sessions` row per organisation through the existing `publish_session` door (no new database door), like Throwdown.

- `liveSession.js`: pure `assembleLigaPayload` (names, places and points only; a match's places appear only once it is CONFIRMED, vote counts are never in the payload; the cut note carries how a tie was settled) and `publishLigaLive` (publish intent, op `publish_liga_live_session`). One unresolvable row reads "Being decided" rather than taking the display down.
- `projectorScreens.js` / `projectorBody.js`: a ten-second loop (the table, the round, latest results, the Final) and a champion screen, all core machinery. Four match cards a page, because wrapped long names pushed six under the footer. `viewerBody.js`: the phone cards. Both are registered in `src/liveSurfaces.js`; styles in `audience.css` (linked from `app/index.html`); harness `audience.preview.html` (`?s=<scenario>&view=phone&page=N`).
- The organiser screen shows the shared Live now card and republishes after each write while live. Decided 22 Dec: points only, and the tie-settlement line is shown; both are one line to change (`matchNode`/`cutWords` in `viewerBody.js`).
- Left to do: results publishing and the printed sheet (the standard pipeline), then the format may be offered to organisers. The projector table truncates a very long name with an ellipsis (core's table rule); the phone shows it in full.

**Stage 5, results publishing (2026-12-22).** On the standard pipeline: `resultsPublishing.js` (pure `buildLigaPayload`: the Final decides 1st to 3rd, everyone else is placed by the league table after the finalists, level brewers share a place; names, cafés, places and league `points` only, never votes, phone or email; a withdrawn brewer is left out and counted in `notListed`), `publishCard.js` (the Public results card, ported from Throwdown's: preview on a TEST event, publish/update/unpublish, note, link to the printable sheet) shown on the event screen once the Final is confirmed. The printed sheet is the public results sheet (`src/marketing/resultsSheet.js`, which already carries the organiser logo and sponsor footer); it gained a Liga table (Place, Competitor, Café, Points) and a placing note.

- The live publish is now queued BEFORE the write's flush: `data.js` has one after-enqueue hook (`setAfterEnqueueHook`), the event screen registers it, and it queues `publish_liga_live_session` behind any write the room can see (not a vote tap or a judge's pick), so a closed tab on a hanging connection cannot skip it (BTC's pattern).
- Seduh ID (T-ID2.LG, migration `20270118100000_seduh_liga_profile.sql`, pgTAP `140`): `app.seduh_recorded_rows` and `app.seduh_published_matches` (the two helpers behind a claimed person's profile and the discovery search) accept `liga_seduh` beside `cup_taster` and `throwdown`, so a published Liga result shows on a claimed profile as a PLACING only (a Liga payload has no stage, score or time, and league points are deliberately not carried to the profile). The feed that proposes names for new Seduh IDs (`app.seduh_feed_slots_internal`) never filtered by format. Same rules as the other formats: a test event, an unpublished event, a brewer missing from the payload and an ambiguous roster name never show, and "This isn't mine" hides a row. The migration is not in the cloud until the owner says so.

**Event dashboard (2026-12-23).** The event home is now a run-sheet dashboard (`eventDashboardScreen.js`, preview `eventDashboardScreen.preview.html`), like BTC's and Throwdown's; the console (brewers, setup wizard, rounds, votes, table, Final) moved to `#/events/:id/liga/matches`. `runSheet.js` is pure: `deriveLigaPhases` (Setup, Rounds, The cut, Final, Published) and `deriveLigaWarnings` (deadlock waiting for the judge, a revote, a walkover, a tie at the cut, Final judges not named, unsent writes), both from what `loadLiga` already reads, never stored; matchStage, standings and finalists answer every rule question. `standingsPreview.js` draws the table with the cut line and the tie note. "Published" comes from one advisory archive read (`published`: true, false or null); null never says "publish". No new read, door or migration. Design: `/mnt/project-files/design/liga-dashboard/` (project files, not in the repo).

**Guided tours (2026-12-23).** `tours.js` holds two: setup (`liga-setup.v1`, before the draw) and play (`liga-play.v1`, after it: rounds, votes per cup, a no-show, the table, the Final, publishing). The play steps anchor on `data-tour` attributes in `eventScreen.js` and on the classes `.liga-counter` and `.liga-absent` in `matchCard.js`; a step whose anchor is missing is skipped. Renaming either class breaks a step quietly, so `eventScreen.test.js` pins them.
