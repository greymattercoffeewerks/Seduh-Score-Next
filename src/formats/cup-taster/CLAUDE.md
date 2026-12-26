# src/formats/cup-taster/ — Cup Taster format

Root non-negotiables apply here unconditionally. This module may freely import from
`src/core/`, but never the reverse — see
[the repo root CLAUDE.md](../../../CLAUDE.md) for the full non-negotiables list and the
delegation table. This is also the reference implementation for the module-boundary test
("can a future format reuse `src/core/` without editing it?") — BTC (built and shipped,
Phase T-BTC.1–2) already proved this in practice, reusing `core/dom.js`, `core/ranking.js`,
`core/timeout.js`, etc. unedited; Throwdown/Liga Seduh get held to the same standard once
they start, with this file as the worked example.

Scoring, timing-surface, entry-surface, viewer-body, analytics — Cup Taster-specific,
built on `core/`.

## Module history

`setupGuide`, `setupGuideCard`, `tours` (2026-12-25, unreleased, on the Cruise look): the organiser's setup path. `setupGuide.js` is pure (`deriveSetupSteps`: stages, competitors, first-stage heats, start; derived from the event's data, never stored); the dashboard shows it as a "Get ready to run" card (one line once done), and the setup and roster screens carry a Step n of 4 Back/Next strip. `tours.js` holds the first-visit tours for the dashboard, stage plan and roster (engine `core/tour.js`, ids `ct-*.v1`). Not yet: a tour for the heats page. Browser and 360px checks owed on the PC.

`setup`, `setupScreen` (T4.1) — `validateStagePlan` generalized to an arbitrary
stage-kind chain rather than two fixed sequences; `saveStagePlan` reconciles
add/remove/reorder/edit against what's persisted, refusing the whole save if it would
touch a stage that already has heats; the screen itself shipped 2026-08-27, closing
T4.1's own original no-UI gap. `rosterScreen` (also 2026-08-27, separate follow-up) —
closes T4.1's OTHER no-UI gap: register/list/withdraw cuppers, built on
`core/registry.js` unedited.

`heats`, `heatsScreen` (T4.2 — first real UI screen in the project). `heatsScreen` gained
a resumability follow-up (2026-08-29, closing a known ROADMAP.md gap) — `heats.js` itself
is untouched (`generateHeatsManual`/`buildHeatPlansFromAssignments` were already
idempotent and conflict-checked); `renderManualAssignmentForm` gained an optional
`existingAssignments` map (an already-placed cupper renders as fixed text, not an
editable input) and a new `buildManualForm` closure re-attaches each already-placed
cupper's real assignment before calling `generateHeatsManual`, so its "every stage entry
assigned exactly once" check still passes without asking the organiser to re-type
anything; the manual form is now also shown when generation is incomplete, closing the
"no repair path" gap purely as a UI-availability fix.

`timing`, `timingScreen` (T4.3 — first live/ticking screen); `timingManual`,
`timingManualScreen` (T4.4 — manual mode, `timing.js` exports shared helpers both timing
modes reuse); both were direct-write until a 2026-08-29 follow-up routed every write
(start a heat, a real tap, a manual entry/correction, an auto-max sweep) through the
outbox via three new RPCs (`start_heat`/`record_heat_time`/`auto_max_heat`, migration
`20260828150000`) mirroring `confirm_heat`'s idempotent, org-scoped shape — `timing.js`
gained a shared `timingHandlers(client)` map (used by every flush in both modules, since
`core/outbox.js` registers handlers per `flushOutbox()` call, not globally) and a
`buildRecordHeatTimePayload()` helper shared by `recordTap`/`recordManualTime`;
`timingScreen.js`/`timingManualScreen.js` gained a "ground truth over flush bookkeeping"
pattern (`pendingHeatCheck`/`pendingEntryCheck`) comparing a fresh reload against the
exact value a write attempted, not a bare null-check — a real concurrency bug (two
concurrent taps for a heat's last two entries could both miss the advance-to-scoring
flip; a first fix attempt then left a narrower stale-read gap under lock contention) was
found and closed during review, verified with real concurrent psql sessions, not just
pgTAP — see CHANGELOG.md/ROADMAP.md for the full account, including a related gap the
same review surfaced, closed in a separate 2026-08-29 follow-up — see
[src/core/CLAUDE.md](../../core/CLAUDE.md) (`outbox`) and `outboxHandlers` below for
`buildRpcHandler`/`cupTasterOutboxHandlers`.

`timingScreen.js` gained a mid-heat manual-entry fallback, 2026-09-04 — closes
ROADMAP.md's own "no manual-entry fallback for a mid-heat device failure" entry (handoff
§7.1's own "a heat may mix tapped and hand-entered times if a stopwatch fails
mid-heat"). Each unstopped row now offers an opt-in "Enter time manually" toggle next to
Stop, a purely local DOM show/hide (no `render()`, so it never interrupts the live
countdown), revealing the same minutes/seconds pair `timingManualScreen.js` already
used and reusing `recordManualTime` plus the exact `pendingEntryCheck` machinery
`recordTap` already established. `parseElapsedInput`/`secsToParts` moved from
`timingManualScreen.js` into `timingManual.js` (pure logic, no DOM) so both screens can
import them without either importing from the other — `timingManualScreen.js` already
imports `renderTimingRows`/`buildScoringLink` from `timingScreen.js`, so the reverse
direction would have cycled. New shared `renderManualTimeFields()` lives in
`timingScreen.js` for the same reason `buildScoringLink` does (no DOM in
timing.js/timingManual.js). Verified live in a real browser: one cupper tapped, another
hand-entered, in the same still-running heat, matching the spec's own scenario exactly.
A 360px live-verification pass caught a real regression before ship — the row's
`justify-content: space-between` squeezed a long cupper name down to 2-3 characters once
the wider two-button actions area was added; fixed by letting `.timing-row` wrap so the
actions block drops to its own line instead of fighting the name for space.

**Five parallel reviews then found one HIGH-severity data-corruption bug and several
real UX/accessibility gaps, all closed:** `scoring-auditor` found that
`record_heat_time`'s `'overwrite'` policy — safe only in its original context
(`timingManualScreen.js`, where nothing else could ever write that row) — let a
queued-offline tap and manual entry for the SAME cupper flush tap-then-manual and
silently clobber the real tapped time with no conflict; closed with migration
`20260904120000_record_heat_time_overwrite_scoped_to_manual.sql` (`schema-guardian`/
`security-reviewer` both clean). `ui-accessibility-reviewer` found the toggle moved
focus nowhere on open/Cancel and gave screen readers no signal at all (bypassing
`render()`'s own `aria-live` region entirely) — fixed with explicit
`focus()`/`aria-expanded`. `code-reviewer` found a validation error triggered a full
`render()`, discarding the toggle state and any correctly-typed sibling field — fixed
by validating locally, so only a real write ever calls `render()`. `test-auditor` found
several `toContain()` assertions couldn't distinguish a real time from a mislabeled
"Max time" (proven via mutation testing) — strengthened throughout. See CHANGELOG.md's
dated entry for the full seven-reviewer account.

`heats.js` gained a DB-level `unique(heat_id, station)` constraint follow-up (2026-08-29,
migration `20260829100000`) closing a known ROADMAP.md gap — `ensureHeatEntries`'s new
`isStationConflict()` helper distinguishes a station collision (two different cuppers
racing for the same station — fails fast, never retries) from an `entry_id` collision
(the pre-existing, safe-to-retry race recovery path, unchanged), told apart by matching
"station" in the Postgres error's DETAIL/message, verified against a real violation via
docker exec; `schema-guardian` caught the migration's own first version relying on a
plain unique alone, which gives zero protection when `station IS NULL` — the added
`alter column station set not null` is what actually closes the gap, fixed in the same
migration since it was still local-only and unpushed.

`scoring`, `scoringScreen` (T4.5) — three-state toggle + strict confirm; the whole heat
is submitted as ONE outbox operation through the existing `confirm_heat` RPC — first
format module to use `core/outbox.js`'s `.permanent` error-flag contract, and the pattern
T4.3/T4.4 followed above; gained an exported `confirmHandlers(client)`, 2026-08-29
follow-up, mirroring `timing.js`'s own `timingHandlers` — see `outboxHandlers` below.

`outboxHandlers` (2026-08-29) — the composition point closing the cross-module
handler-map gap: exports `cupTasterOutboxHandlers(client)`, spreading
`timingHandlers`/`confirmHandlers`/`publishLiveSessionHandlers`/`resolveStageHandlers`
into one map every real
screen call site now passes as an optional `handlers` override, so a flush triggered from
any of `timingScreen.js`/`timingManualScreen.js`/`scoringScreen.js` can process any of
the 5 queued Cup Taster operation types, not just its own; deliberately not imported back
into `timing.js`/`scoring.js` themselves, which would be circular — see
CHANGELOG.md/ROADMAP.md for the full four-reviewer account.

`standings`, `standingsScreen` (T4.6) — ranking/advancement/tiebreak/coin-toss, direct
writes like T4.2; `heats.js` gained a generalized `kind` parameter for tiebreak heat
creation.

`analytics`, `reportScreen` (T4.7) — per-stage difficulty/distribution, gated on the
whole event being complete; no partial-data report. `reportScreen.js` also gained T4.8's
export actions (CSV download + print).

**Since T-BTC.live-routing (2026-10-09) `projectorSurface.js` and `phoneSummary.js` are gone**: `/live/projector` and `/live/phone` mount through `src/liveSurfaces.js`, which registers this format's `createProjectorBody` and `viewerBody` for the `cup_taster` row and leaves other formats their own entries. The behaviours their tests pinned (band and countdown, no scaling, timer teardown on unmount, `is_test`, holding states) moved to `src/liveSurfaces.test.js`, and the preview harnesses mount `mountProjector`/`mountPhone`. The root `projector-surface` class is also gone; `projectorScreens.css` sizes its countdown under `[data-surface='stage']`.

`viewerBody`, `phoneSummary` (T5.4) — the shared `renderBody` `core/viewer-shell.js`
mounts once real content exists: standings table, active-heat panel with per-cupper
status chips, recent-results list; content shape ported from the legacy v4.x app's own
never-shipped-standalone audience view. Deliberately Cup-Taster-specific per the handoff's
own module table, meant to be shared unedited by T5.3's projector. `phoneSummary.js` is
the thin phone-specific composition, `showChrome: true`. `viewerBody` extended with a
live countdown for an active app-mode heat, T5.3 — `core/countdown.js` + `core/duration.js`,
mirroring `timingScreen.js`'s own tick pattern; reuses `core/ranking.js`'s
`chainComparators` for the recent-heats sort rather than hand-rolling one;
`mountViewerBody` returns an optional cleanup function per `viewer-shell.js`'s own
contract. `projectorSurface` (T5.3) — the thin projector-specific composition,
`showChrome: false`, `data-surface="stage"` set on the caller's own root; first reused
`viewerBody.js` unedited per the handoff's module table, and since 2026-10-08 has its own
body (see the projector redesign entry below).

`projectorScreens`, `projectorBody`, rewritten `projectorSurface` (T-HARDEN.projector-redesign, 2026-10-08, live-event finding #5) — the venue display is no longer the phone's `viewerBody` scaled to fit: `projectorScreens.js` is `selectProjectorScreen(payload)` (champion > heat timing > scoring > idle loop > none, from the payload alone) and the five screens (heat on stage with the shared countdown and a card per cupper, being scored, the idle loop of an up-next page and the standings in pages of 8 with a page-change ring, champion), built on `core/stageDisplay` and friends (see src/core/CLAUDE.md); `projectorBody.js` is a one-call binding to `core/stageBody.js`; `projectorSurface.js` is a one-call mount of it on `core/stageSurface` (its CSS moved to core). `viewerBody.js` is now only the PHONE's body (it still exports `cupperStatus`, `showsCountdown`, `isNoClockHeat`, `hasViewableContent`, which the projector reads so both apply the same rules) and its stage-mode CSS and the `projectorSurface.css` two-column layout are gone. `liveSession.js`'s payload gained `eventName`, `upNext` and `kind` on the heats (additive); `heats.js` gained `formatHeatName` and `byRunningOrder`, shared by the organiser's `heatsScreen` Up next and the payload so the two surfaces always name the same next heat (regular heats before tiebreaks). See CHANGELOG.md.

`projectorMoments` (T-HARDEN.projector-moments, 2026-10-09, the second half of finding #5) — `detectProjectorMoments(previous, next)` and the two moment screens built on `core/momentPlayer.js`: "Result recorded" (6s: the confirmed heat's cuppers placed with `core/ranking.js`'s `rank` and `viewerBody`'s `compareRecentHeatResults`, tally, time, "Max time", "Joint 1st") and "Rank impact" (8s: a headline and the top five places via `core/rankMovement` with New/Up/Down/Holds). A new result is a heat in `recentHeats` the previous snapshot lacked (keyed stage kind + heat kind + number, so a tiebreak "Heat 1" is distinct); nothing is detected across stages, with duplicate display names among ranked cuppers, with no earlier snapshot, or for a heat with no results; a tiebreak heat is announced but gets no rank screen. `projectorBody.js` passes the detector in. `liveSession.js`: `recentHeats` is now the three newest confirmed heats in running order (`byRunningOrder` descending — a tiebreak heat numbers from 1 again, so by number it never reached the window) and gains `kind` and `maxed`; `viewerBody.js`'s `compareRecentHeatResults` is exported and null-safe (the `Infinity - Infinity` NaN trap `standings.js` documents), and the phone's recent results name a tiebreak heat; `projectorScreens.js` exports `kicker`, `bigTitle`, `upNextLine`; `reportScreen`'s `ordinalLabel` moved to `core/ordinal.js`. See CHANGELOG.md.

`liveSession.js`'s publish machinery (the `publish_live_session` handler's read-failure classification, snapshot ordering and RPC error mapping, and `publishLiveSession`'s enqueue-then-flush) moved to `core/publishIntent.js` (T-BTC.live-publish, 2026-10-09) when BTC needed the same thing; only this format's own payload (`buildLiveSessionPayload`) stays here (the "test event gone is a no-op" rule moved to core too). Behaviour is unchanged (the 48 tests in `liveSession.test.js` pass untouched).

Since T-BTC.venue-vocabulary (2026-10-09) `projectorScreens.js` builds its standings pages, champion block, "being scored" support line and idle loop from `core/stageVocabulary.js` and `core/stagePageLoop.js` (classes `stage-*`). `projectorScreens.css` keeps the heat, station, clock, up-next and compact many-station rules (and the `.stage-title` refinements for them); the score and time columns' widths are set through the column spec in `projectorScreens.js`. `kicker`/`bigTitle` are no longer exported here (the line above that says so is history); `projectorMoments.js` uses `stageKicker`/`stageTitle`. Rendered output is the same apart from the class names, the value cells' shared class and their inline widths. The tie words (" (tied)", " (advancing)"), the station cards, the podium line and the heat and up-next screens stay here: their meaning is Cup Taster's, and BTC's screens differ.

`demoActiveHeatPayload` (2026-08-28, closing the handoff's cross-surface Playwright AC)
— `buildActiveHeatPayload()`, extracted from `phoneSummary.preview.html`/
`projectorSurface.preview.html`'s near-identical inline demo builders on its 2nd verbatim
use; demo-only, not part of the shipped module graph, imported only by those two
`*.preview.html` files and by nothing else.

`eventDashboardScreen` (2026-08-30 app-wiring pass) — per-event hub the organiser lands
on after picking an event: `is_test` banner, Setup/Roster/Report links, one card per
stage (labelled "Heats" or "Generate heats" per `stageHasHeats`, plus Standings), a
zero-stages empty state pointing at Setup. Lives here not `core/` — reads `ct_stages` via
`setup.js`, genuinely format-specific. `timingRouteScreen` (same pass) — thin dispatcher:
one route entry for "timing" but two real screens depending on the heat's own
`timing_mode` (not knowable from the URL alone), so every heat-timing link stays simple.
`heatsScreen.js` gained the fix for two real gaps found scoping this pass:
`mountHeatGenerationScreen` was missing its `unmount()` return entirely (every other
screen already had one), and its "generation complete" heats list had no links into
Timing/Scoring at all — new `heatActionLink()` closes both.

**The router/slow-screen DOM-write race found live-testing this same pass is CLOSED
(2026-09-04 follow-up)** — `core/router.js`'s `resolveSeq` staleness guard alone only
ever protected its own `current` bookkeeping; it couldn't stop a discarded-but-
still-in-flight screen's OWN internal DOM writes (every screen here's own
`attemptLoad()`/`render()` pattern) from landing after a newer navigation already
mounted something else — including during a screen's very FIRST mount, before it had
returned a handle the router could ever call `unmount()` on. Closed with an
`AbortController`/`signal` mechanism: `core/router.js`'s `resolve()` now aborts the
PREVIOUS navigation's controller synchronously the instant a newer one starts, and
every one of this format's 10 screens (`setupScreen`/`rosterScreen`/
`eventDashboardScreen`/`timingRouteScreen`/`timingScreen`/`timingManualScreen`/
`scoringScreen`/`heatsScreen`/`standingsScreen`/`reportScreen`) plus `core/eventsScreen`/
`splashScreen`/`loginScreen` now check `signal?.aborted` before writing to `root` in
their own post-await continuation. `timingRouteScreen.js`'s dispatcher gained an extra
guard right after its own `findHeatById()` resolves — not to prevent a DOM clobber (its
two inner screens already guard that themselves), but to skip a wasted network round
trip once the lookup is already known-stale.

Found genuinely mid-task, not scoped up front: `main.js`'s own `buildRoutes()` was
silently DROPPING `signal` before it ever reached a real screen (every route's lambda
reconstructs a narrower params object rather than forwarding the router's own params
wholesale) — router.js's fix alone was inert without this. `requireAuth()`'s own extra
async hop (`getSession()`) needed the identical check. `core/viewer-shell.js` (and its
two consumers, `projectorSurface.js`/`phoneSummary.js`) was initially scoped OUT,
reasoning its own local `mounted` flag already covered this — `code-reviewer` found
that reasoning was wrong (`mounted` is set `true` _before_ the initial `refresh()`'s own
network await, so it only protects a callback firing after a legitimate `unmount()`,
never the still-in-flight first load) and flagged a real, live asymmetry: `/live/splash`
shares `bareRoot` with `/live/projector`/`/live/phone`, and only splash had gotten the
fix. Closed in the same pass once confirmed real.

18 new regression tests across `router.test.js`, `main.test.js`, and one per screen —
each hand-mutation-tested (guard disabled, confirmed the exact right test failed,
restored). One real bug slipped through a first mutation-testing pass anyway: a guard in
`eventsScreen.js` was left disabled (a stray `// MUTATED-FOR-TEST if (false && ...)`)
after manual verification and never restored — caught independently by BOTH
`test-auditor` and `ui-accessibility-reviewer` in the same parallel review round (the
latter via its own focus-management angle: the disabled guard meant a superseded
Events-screen render could still yank keyboard focus back onto itself after clobbering
the current screen). `module-boundary-checker` came back clean (the `AbortController`
mechanism is a Web-standard primitive with zero format opinion; the repeated
`if (signal?.aborted) return;` one-liner across 13 files was assessed as reasonable
given each screen's differing render() shape, not a duplication smell worth extracting).
See ROADMAP.md's dated entry and CHANGELOG.md for the full four-reviewer account.

`timeCorrection`, `timeCorrectionEditor`, and heat-time corrections wired into timing/scoring screens (T-HARDEN.correct-heat-time, 2026-10-06) — any signed-in device may correct a recorded heat time by selecting a reason (Missed the stop / Manual timekeeper's time / Wrong cupper / Other) from timing or scoring screen. `timeCorrection.js` exports the logic layer (CorrectionInputError, attemptCorrection, isStillQueued via outbox read, loadPendingWork, resolveCorrection, MAX_RAW_SECS = one day); `timeCorrectionEditor.js` is the disclosure widget (minutes:seconds input, required reason chips, local validation, aria-invalid, draft capture/restore with focus restore and stale-time guard, Escape handling). Wired into `timingScreen.js` and `timingManualScreen.js` (each stopped row gets a correction disclosure) and `scoringScreen.js` (new Times card; Confirm held while a correction is queued, Edit withheld while confirm is queued). `timing.js`'s `timingHandlers` gained `correct_heat_time`. Real database race found in review (confirm_heat rewrote times without locking, letting a concurrent correction be silently undone): fixed with `for update` on the heat row in migration 20261006110000, verified against two concurrent psql sessions. Three review rounds found and closed: confirm/correct race, restored draft overwriting another device's correction, parked state derivation, scoring Save stuck on Saving, and 360px chip overflow. While a correction or confirm for the heat is queued the screens re-check every few seconds (`createPendingRecheck`), so a parked row and a held Confirm clear once it syncs. A final test-auditor pass reported after the PR was opened; its test gaps were closed in a follow-up commit.

`heatsScreen` (T-HARDEN.heats-roster-fold, 2026-10-08, live-event finding #3) — heats first: once every cupper has a heat the page is an Up next card (`renderUpNext`/`findUpNextHeat`, the first heat not confirmed, one button into its Timing or Scoring screen, or a link to the standings when all are confirmed), the heats list, then the roster as a closed `<details>` (`renderRosterFold`). Before heats exist the roster stays an open card (the seed flow's focus target); while generation is incomplete there is no Up next and the fold sits below the "Finish assigning" form. `heatName`/`heatHref` are shared by the cards, the per-heat links and Up next (a tiebreak heat is "Heat N (tiebreak)"). After generating, focus goes to Up next (`FIRST_HEATS_TARGET`). See CHANGELOG.md.

`rosterScreen` gained per-cupper Edit (T-HARDEN.roster-edit, 2026-10-07) — each row shows the phone and email on file and opens an inline form (Name, Phone, Email, Cafe, Bib) saved through one atomic `update_roster_entry` RPC that corrects the person's shared profile and this event's entry together, leaving other events' snapshots alone. Exported pure helpers: `initialEditDraft`, `validateEditDraft`, `buildEditFields`, `describeRosterEditError`. The open form's text lives in `editing.draft`, mutated synchronously by each field's input handler, so a withdraw/register elsewhere re-renders without wiping it. The saved confirmation is rendered inside the edited row (`#roster-saved-<id>`) and takes focus there, not in the feedback line below the list. The contact-details read is non-fatal; field length caps (`FIELD_LIMITS`) match the RPC and apply to registration too. See CHANGELOG.md for the six-reviewer account.
