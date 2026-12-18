# src/formats/btc/ — BTC (Barista Team Championship) format

Root non-negotiables apply here unconditionally — see
[the repo root CLAUDE.md](../../../CLAUDE.md) for the full list, especially the module
boundary: this directory may import from `src/core/`, never the reverse. Read
[src/formats/cup-taster/CLAUDE.md](../cup-taster/CLAUDE.md) first as the worked example
of what a format module actually looks like once built.

**Naming**: the format is **BTC**, not BBTC — BBTC is the Brunei-specific instance of the
BTC format, not the format's own name (directory renamed from `bbtc/` to `btc/` at the
start of Phase T-BTC.2, 2026-09-18; see the BTC Next Migration plan doc, §1, for the
full naming decision).

Before writing the first line of code here: check whether the thing you're about to
build already exists as a `core/` primitive (ranking, advancement, timeclamp, outbox,
viewer-shell, router, appShell, etc.) — reuse it unedited. If it _almost_ fits but not
quite, that's a signal to widen the `core/` primitive (with `module-boundary-checker`
sign-off) rather than fork a second implementation the way v4.x forked its timer.

Schema (Phase T-BTC.1, 2026-09-18): `btc_teams`, `btc_judges`, `btc_matches`,
`btc_match_judges`, `btc_cup_votes` (raw per-judge-per-cup vote fact — never
pre-aggregated), `btc_match_bonuses`, `btc_bracket_slots`, plus derived views
`btc_cup_totals`/`btc_match_totals`/`btc_standings`. See `supabase/migrations/
20260918090000_btc_tables.sql` and its sibling RLS/grants migrations for the full
account, including the schema-guardian review that caught and closed a
`correct`-is-a-count violation in an earlier draft.

**Published places (18 Dec 2026).** Rank quarter-final losers by their own confirmed match total, highest first. Exact ties share a place and leave a gap. Preliminary time never breaks these ties.

## Module history

`teams`, `judges` (T-BTC.2, 2026-09-18) — roster CRUD for a BTC event: list/create/remove
against `btc_teams`/`btc_judges`, following `core/registry.js`'s own idempotent
create-with-race-recovery shape (`UNIQUE_VIOLATION` on the `(event_id, name)` unique
index resolves to the existing row rather than surfacing a raw constraint error — same
pattern as `registerPerson`/`createStage`). `setupScreen` (T-BTC.2, same date) — the
organiser-facing screen combining both: event `is_test` banner, add/remove forms for
teams and judges, built on `core/dom.js`/`core/errors.js`/`core/timeout.js` exactly like
Cup Taster's `rosterScreen.js`/`setupScreen.js` (loading/error/retry states, a bounded
`raceTimeout` against a hung request, rebuild-then-refocus on every action,
`signal?.aborted` guard before any post-await DOM write). Not yet wired into
`main.js`/`core/router.js` — Cup Taster's own app-wiring pass happened only after its
format screens existed (2026-08-30, well after T4.1), and BTC follows the same
precedent: build the screens standalone with their own `.preview.html` harness first,
wire routing once enough of the format exists to be worth reaching.

**Three review rounds, real findings, same day**: `module-boundary-checker` passed clean
(confirmed the CSS-duplication-over-cross-format-import call below was correct, and that
`teams.js`/`judges.js` reusing `core/registry.js`'s race-recovery shape is legitimate
reuse, not a pattern that should have been extracted to `core/` first). `code-reviewer`
found two real issues, both fixed: the roster inputs' `aria-label` used the plural
section heading ("Teams name") while `validateRosterName`'s own error text used the
singular ("Team name is required.") — a screen-reader user moving between the two heard
two different names for the same field; and `setupScreen.css`'s header comment claimed
"copied verbatim from heatsScreen.css" while actually omitting `.card:focus-visible`
(the fix for a real previously-documented bug where a focused `.card`'s own border and
focus ring fuse into one indistinguishable band) — added. `ui-accessibility-reviewer`
found three blocking gaps, all fixed: nothing on the screen carried a `data-field`/
`data-focus-key` for `core/dom.js`'s `withFocusPreservation` to find, so every render
after typing a name, submitting, or removing a row dropped keyboard focus to `<body>`;
a successful load (initial or Retry) never moved focus to the heading, unlike a failed
one; and validation errors had no `role="alert"`/`aria-describedby` association to their
field, so a screen-reader user submitting a blank name got no indication anything
happened. Fixing the toast's own focus-move surfaced a real, separate bug: every handler
already ends with its own trailing `state.busy = false; render()` AFTER calling
`showToast()`, and `showToast()` used to render immediately itself — the second render
tore the toast-focused DOM back down with `pendingFocus` already consumed, silently
dropping focus to `<body>` a moment after it was set. Fixed by having `showToast()` only
set state; the caller's own trailing `render()` is now the single authoritative one.
4 new regression tests cover all of this (heading focus on load, input focus surviving a
validation-error re-render via `data-field`, the `aria-describedby`/`role="alert"`
association, and toast focus after a successful add) — 51 tests total, still 1270/1270
across the full suite.

**Known debt, not blocking** (reduced 2026-10-15): `shared.css` (see below) still duplicates the
`.stage-meta` and `.roster-list` rules that Cup Taster's
own screens build on via `heatsScreen.css` — a format cannot link another format's CSS. The
`.screen-container` (and its headings), `.card`, `.btn*`, `.form-field*`, `.field-input` and `.screen-feedback` shapes were extracted
into the format-agnostic `src/ui/tokens/components.css` (linked first by `app/index.html` and
every `*.preview.html`), and `src/ui/tokens/components.test.js` fails if a copy comes back. The
remaining two go the same way when someone next needs to change them.

`matches` (T-BTC.2, 2026-09-18) — preliminary match creation. `create_btc_match`
(`supabase/migrations/20260918100000_btc_create_match_rpc.sql`) atomically writes a
`btc_matches` row plus its exactly-3-judges assignment in one transaction, closing the
validation gap the T-BTC.1 schema deliberately deferred; `SECURITY INVOKER` (explicit),
relies entirely on the caller's own RLS rather than a bespoke membership check — for a
non-member, RLS on `btc_teams`/`btc_judges` hides the row before the function's own
"belongs to this event" validation ever gets far enough to distinguish "doesn't exist"
from "you can't see it" (no enumeration oracle). `matches.js` wraps it (`createMatch`),
plus `listMatches`/`listJudgeIdsForMatch` (mirrors `heats.js`'s `listHeatsForStage`'s own
`{heat, entries}` composition, not a PostgREST embedded-resource select — no other module
in this codebase uses that feature). `matchesScreen` — a create-match form (2 team
`<select>`s, a 3-judge `<fieldset>` of checkboxes with a live "X of 3 selected" count and
a hard cap at 3) plus the round's match list, scoped to `'preliminary'` only
(quarterfinal/semifinal/final matches come from bracket slots in a later step, a
different flow). `shared.css` extracted from `setupScreen.css` on this 2nd screen needing
the same base shapes (mirrors `src/community/guess-the-bean/shared.css`'s own precedent
for a directory-local shared stylesheet) — `setupScreen.css`/`matchesScreen.css` now hold
only their own screen-specific rules.

**`create_btc_match` has no idempotency key, deliberately** — unlike `createTeam`/
`createStage`'s own `UNIQUE_VIOLATION`-recovers-to-existing-row shape, there's no unique
constraint identifying "the same match," because two real matches between the same two
teams in a round isn't forbidden by this format (unlike a duplicate team/judge name, which
always is). `schema-guardian`'s review caught that this left a genuine gap: a dropped
response after a real write, followed by a natural resubmit, could create an
indistinguishable duplicate match with **no recovery path anywhere in the app** — no
`removeMatch`, no delete UI. Closed same-day with `matches.js`'s `removeMatch` (a plain
delete — no new migration needed, since `btc_matches_write`'s existing `FOR ALL` RLS
policy already covers `DELETE` and `btc_match_judges`/`btc_cup_votes`/`btc_match_bonuses`
all cascade on `match_id`) plus a `window.confirm`-gated Remove button per match row,
matching `src/community/guess-the-bean/setupScreen.js`'s own danger-zone pattern.

**Five review passes across two rounds, real findings both times.** First round
(schema-guardian, security-reviewer, module-boundary-checker, ui-accessibility-reviewer,
code-reviewer, all parallel): module-boundary-checker and ui-accessibility-reviewer passed
clean; security-reviewer passed clean after independently re-deriving that
`create_btc_match`'s reliance on RLS-filtered reads (rather than `confirm_heat`'s own
explicit `p_org_id` check) is sound here, not a deviation — `confirm_heat` needs that
extra check because it writes an `org_id` column `create_btc_match` has no equivalent of;
code-reviewer found one dead `id` attribute on a judge checkbox (removed, nothing
referenced it); schema-guardian found the duplicate-match gap above. Second round (a
targeted re-review of just the `removeMatch` fix, three reviewers): all passed clean,
one trivial finding (the toast-vs-inline-error choice in `handleRemoveMatch`'s catch
block looked incidental rather than intentional — a one-line comment now explains it).
Final: 1293/1293 tests (60 BTC-specific across `teams`/`judges`/`setupScreen`/`matches`/
`matchesScreen`, plus 34 pgTAP assertions across `012_btc_tables.sql`/
`013_btc_create_match_rpc.sql`), ESLint clean, migration applies cleanly from empty and
its rollback verified live in a transaction (twice — once before, once after the
`removeMatch` fix, since the fix also added `security invoker` explicitly to the RPC).

`scoring`, `scoringScreen`, `outboxHandlers` (T-BTC.2, 2026-09-22) — **Describes intermediate
per-judge voting design; see design correction below (2026-09-22) for the shipped per-cup-token
model.** Three migrations: `20260922090000_btc_bonuses_per_team_signature.sql`
(fixes T-BTC.1's single-column design where signature_beverage_team_id couldn't represent
per-team flags; replaces with team1_signature_beverage/team2_signature_beverage booleans,
recreates dependent views), `20260922091000_btc_confirm_match_rpc.sql` (atomic
`confirm_btc_match` enforcing exactly 3 judges + all cups voted, with `processed_operations`
idempotency key and optimistic concurrency lock on `btc_matches.updated_at` for edit-after-confirm
support), `20260922092000_btc_cross_event_integrity.sql` (triggers prevent matches/judges/
bracket_slots from referencing another event's rows; btc_teams/judges immutably scoped to
event). `scoring.js` — pure vote aggregation following the +5 formula (strict token plurality,
no shared bonus) + 2 fastest (exclusive) + 2 signature-bev (per-team, outside preliminary),
called by the UI preview to stay in sync with `btc_match_scores` view. `scoringScreen.js`
— per-match scoring form with live vote totals, locked states on incomplete/pending/confirmed
outcomes, baseUpdatedAt concurrency tracking, and local IndexedDB drafting (confirmOpId saved
BEFORE enqueue). `outboxHandlers.js` — `confirm_btc_match_operation` handler merged into
`main.js`'s `allOutboxHandlers` alongside Cup Taster's for cross-format reconnect flush.
UI/a11y: focus moves to live-region alert on locked outcomes; sr-only tap announcer; sticky
scoring legend; live regions collapsed with `:empty` (no spurious announcements). Design: draft
states (editing/pending w/ busy lock/dropped w/ discard-only); stale drafts (baseUpdatedAt !=
match.updated_at) locked for discard-only.

**Two-round review with 5+ blocking findings fixed in round 1, zero blocking in round 2.**
Round 1 (all 8 reviewers parallel): offline-sync-auditor FAILED with 2 blocking (double-submit
on pending → fixed by ledger-first queue read, and outbox merge missing from main.js → fixed
by merging BTC handlers), ui-accessibility-reviewer 2 blocking (focus landing on empty region
→ fixed focus move, and dark-theme label contrast → fixed semantic token), schema-guardian
(fixed cross-event reference gap via migration C), security-reviewer (clean after schema fix),
scoring-auditor 1 blocking (SQL views counted stray votes unlike JS → fixed filter in migration
A), code-reviewer (clean), test-auditor (clean), module-boundary-checker (clean). Round 2:
delta re-review by schema-guardian + security-reviewer after migration changes (clean);
all others passed, zero blocking. 360 pgTAP total (60 scoring assertions + 14 cross-event in
new tests 014/015; was 286); 1408 JS tests (1293 + 115 new across scoring/scoringScreen/
outboxHandlers). Live rollback of all three migrations executed in a transaction and re-applied
forward with identical schema fingerprint. All 7 BTC migrations pushed to cloud project
2026-09-22. Definition of Done met.

**Design correction (2026-09-22): per-judge votes → per-cup tokens.** User caught a modelling
error before the first scoring PR merged by comparing against the legacy Seduh Score UI: a
cup's score should be a single 0–3 token count for team1 (team2 auto-balances), not split
per-judge. Judges stay assigned to a match (exactly 3, still validated) for record-only;
no vote is attributed to a judge. Two new forward-only migrations (never editing the three
above, per repo rule) supersede the vote-storage shape: `20260922100000_btc_cup_votes_per_cup_tokens.sql`
(drops judge_id/team_id from btc_cup_votes, adds team1_tokens 0–3, recreates views) and
`20260922101000_btc_confirm_match_rpc_per_cup_tokens.sql` (CREATE OR REPLACE confirm_btc_match
with per-cup-token param shape, completeness check `count(*) = cups` instead of `cups * 3`).
`scoring.js` rewritten: `draft.votes[cup]` is now a single 0–3 number. `scoringScreen.js`
rewritten: 4-button segmented control per cup (0/1/2/3) with live team2-balance text;
judges listed once for record, non-interactive. `supabase/tests/012_btc_tables.sql` (plan 23,
unchanged) and `014_btc_scoring.sql` (plan 60, rewritten for per-cup-token fixtures, same
parity: 37/15, 47/24, 32/30, 4/65, 0/50) updated; fixture counts mirrored between JS/SQL.
All 7 reviewers re-ran, all PASSED, zero blocking. Schema-guardian/security-reviewer verified
both new migrations live (rollback identical). Scoring-auditor/test-auditor confirmed fixture
parity and mutation-tested team2=3-team1 arithmetic both sides. Offline-sync/ui-accessibility/
code-reviewer passed clean. 360 pgTAP + 1411 JS tests (3 new in scoring.test.js). Both
migrations pushed to cloud project 2026-09-22. Definition of Done met.

`standings`, `standingsScreen` (T-BTC.2, 2026-09-22) — read-only preliminary standings.
`standings.js` merges every registered `btc_teams` row with its row from the existing
`btc_standings` SQL view (built in T-BTC.1 schema, no new migration needed); unplayed teams
zero-filled to 0 played/wins/points. Reuses `core/ranking.js`'s `rank()` and `chainComparators()`
unedited: points desc, then wins desc, no name comparator (the test for reuse is "can a future
format reuse this?" — adding a name comparator would break that test, as it would make rank()
treat every team as distinct rather than sharing a position for genuine ties). Display order
among a genuine tie relies on the `btc_teams` query being ordered by name (Array#sort stable).
Deliberately does NOT reuse Cup Taster's `standingsScreen.js`'s tiebreak/coin-toss/advancement
state machine — that logic belongs to bracket generation (sub-step 5, a materially different,
later decision). `standingsScreen.css` duplicates Cup Taster's `.standings-table` shape rather
than importing it (module boundary: can't link to another format's own CSS file) — same known-debt
pattern as `shared.css`. Four reviewers (module-boundary-checker, ui-accessibility-reviewer,
test-auditor, code-reviewer; no schema/security/scoring/offline-sync review needed); two blocking
findings fixed: dark-mode contrast on pending-status text (swapped `--color-text-muted` to
`--color-text-secondary`, verified 6.73:1 on `.card`'s `--color-surface` dark), and test weakness
(fake client's `.order()` no-op with already-sorted fixture — fixed by making `.order()` really
sort and feeding non-alphabetical fixture, mutation-verified). 1424 JS tests total (13 new);
verified live at 360px light and dark modes. Definition of Done met.

`bracket`, `bracketScreen` (T-BTC.2, 2026-09-23, sub-step 6 of 6) — organiser-facing bracket
display and match-creation UI, closing out all of Phase T-BTC.2. Pure client-side, no migrations
— builds on sub-step 5's already-merged backend (generate_btc_bracket, create_btc_bracket_match,
confirm_btc_match's advancement). `bracket.js` — data layer: `generateBracket`/`createBracketMatch`
(thin RPC wrappers, unrouted), `fetchBracket` (composes btc_bracket_slots with each slot's own
btc_matches.status, sorted by BRACKET_ROUND_ORDER rather than alphabetical), `validateBracketMatchJudges`
(pure, mirrors matches.js validation). `bracketScreen.js` — organiser UI: "Generate bracket" action
until bracket exists; once generated, bracket tree grouped by round (Quarterfinals/Semifinals/Final/
Third Place), each slot showing "TeamA vs TeamB" (or "TBD"). Depending on state: status label
correctly distinguishing btc_matches.status's three values (pending→"Match scheduled", scoring→
"Scoring in progress", confirmed→"Confirmed"), inline 3-judge-picker form with capped validation,
or "Waiting on earlier round". Built on exact same loading/error/retry/toast/focus shape as
matchesScreen.js/standingsScreen.js; reuses shared.css and matchesScreen.css component shapes.

**Four-reviewer clean round, 4 findings fixed.** ui-accessibility-reviewer 1 blocking (open/cancel
form transitions dropped focus to <body>) — fixed with pendingFocus branches ('create-form'/
'create-button') matching 'heading'/'toast' pattern, verified via unit test + live trace. test-auditor
1 finding (4th-judge fixture gap on cap-at-3 test) — fixed by adding dedicated test with 4th judge.
code-reviewer 1 moderate (pending/scoring collapsed to same label, hiding mid-scoring state) — fixed
with third label branch + new test; 1 trivial (const vs let inconsistency) — fixed. module-boundary-checker
clean. 30 new JS tests (1455 total post-fixes). bracketScreen.preview.html — standalone demo harness.
Definition of Done met.

**All BTC screens wired into main.js (2026-09-23) — DONE.** The app-wiring pass routed all 5
screens (setup/matches/scoring/standings/bracket) with proper `allOutboxHandlers` threading.
New `mountEventHomeScreen` dispatcher in `main.js` reads `event.format` and mounts the right
per-event hub (Cup Taster or BTC). Organisers can create BTC events through the UI via new
`formatOptions` prop on `core/eventsScreen.js`. Cup Taster scoring route fixed to receive
`allOutboxHandlers`, closing the cross-format head-of-line blocker (BTC operations no longer
silently dropped when queued before Cup Taster ones). See CHANGELOG.md's "BTC app-wiring pass"
entry for full account.

`podium.js` and the knockout tie fix (T-HARDEN.btc-bracket-podium, 2026-10-09) — `derivePodium({ entries, scores, teams })` is the pure Champion / 1st runner-up / 3rd place rule (final winner, final loser, third-place winner), read from the CONFIRMED, bonus-inclusive totals in `btc_match_scores` (the same view the bracket advances from, so the two cannot disagree about a winner). States are decided / tied / pending: a level final with no recorded winner makes both its places tied, third place is independent, and an unconfirmed match is pending (its view row reads 0–0). `bracket.js`'s `bracketMatchIds` and `fetchBracketScores` are its one query (the same read feeds every slot's tie state). Nothing is stored. The podium is a `<dl>` card above the rounds on `bracketScreen.js`, and its placeholders are styled so they never read as a team name. The pure function is what the T-BTC.3 live surface reuses unedited; that surface needs its own `is_test` treatment. The same task fixed `confirm_btc_match` (migration `20261009100000`) for a knockout re-confirmed as a tie: the previous winner, and a semifinal's previous loser, stayed in the next round's seat because the tie branch did nothing. A tie now clears those seats, unless the downstream match already exists, in which case the confirm is refused (the guard a decisive change uses). A tie still advances nobody until the organiser records a winner (next paragraph). See ROADMAP's "Known open items from T-HARDEN.btc-bracket-podium" and CHANGELOG.md.

`tiebreak.js`, the knockout tie-break migration and the tie-break UI (T-BTC.knockout-tiebreak, 2026-10-09) — a knockout that ends level on bonus-inclusive totals is decided by the organiser, who records which team goes through and a reason. The app does not score a tie-break cup. Migration `20261009110000_btc_knockout_tiebreak.sql` adds `btc_matches.tiebreak_winner_team_id` and `tiebreak_reason` under a CHECK-guarded shape, moves advancement out of `confirm_btc_match` into `app.advance_btc_bracket` (the one place it is derived), and adds `record_btc_tiebreak` (SECURITY INVOKER; knockout only; the match must be confirmed and level). `tiebreak.js`'s `recordedWinnerId` is the one client rule for "a recorded winner counts", shared by the slot card and the podium so they cannot disagree. The recorded winner never touches the totals, and a decisive re-confirm clears it. `tiebreak.js` keys its error handling on the RPC's hint, never its message text. Recorded reasons are public (via `get_scoring_record`), so render them as plain text. See ROADMAP's "Known open items from T-BTC.knockout-tiebreak (2026-10-09)" and CHANGELOG.md.

`demo.js`, the demo-data migration and the setup-screen card (T-BTC.demo-data, 2026-10-09) — a "Demo data" card on test events only loads 8 fictional teams, 5 judges and, optionally, all 28 scored round-robin preliminaries, ready for the bracket. Migration `20261009120000_btc_load_demo.sql` adds `load_btc_demo(org, event, scored)`: SECURITY INVOKER, `search_path` pinned empty, refused unless the event is a BTC test event (hints `demo_not_btc`/`demo_not_test`), and it locks the event row so `is_test` cannot flip mid-call. It wipes the event's teams, judges, matches and bracket first and writes rows directly, without the change log (test events are not logged, D9). Results are deterministic, so a rehearsal repeats exactly. The team, judge and match counts derived in the migration and the `DEMO_*` constants in `demo.js` mirror each other; change both. `demo.js` keys its errors on hints, not wording. The `is_test` check is an accident-prevention rail, not an authorisation boundary; the open items are in ROADMAP's "Known open items from T-BTC.demo-data (2026-10-09)" and CHANGELOG.md.

**Live-surface routing (T-BTC.live-routing, 2026-10-09)** — the audience surfaces (`/live/projector`, `/live/phone`) now pick their body from the live row's own `format` (`core/formatBody.js`, composed in `src/liveSurfaces.js`). BTC's projector and phone bodies are both registered (next paragraphs). Winner logic stays `derivePodium` / `tieState` / `recordedWinnerId`, unedited. See CHANGELOG.md and ROADMAP's "Known open items from T-BTC.live-routing". The shared venue vocabulary BTC's screens will be built on is in `core/stageVocabulary.js` and `core/stagePageLoop.js` (T-BTC.venue-vocabulary).

**Automatic live publish (T-BTC.live-publish, 2026-10-09)** — `liveSession.js`: `assembleBtcLivePayload` (pure: rows in, payload out; winners come from `tiebreak.js`'s `winnerOfScore`, ties and the podium from `recordedWinnerId` / `derivePodium`, totals from the views, never recomputed; a result's bonus breakdown is shown only when it adds up to the total; ordering is deterministic), `buildBtcLivePayload` (the event's reads), `publishBtcLiveSessionHandlers` (the `publish_btc_live_session` outbox handler, on `core/publishIntent.js`), `enqueueBtcLive` (persist the intent only) and `publishBtcLive({ event, takeOver }, handlers)` (enqueue then flush; the composed handler map is required; a programming error rejects, so callers that do not await it catch and log). Payload: `eventName`, `phase`, `progress`, `standings`, `upNext`/`thenNext` (derived from match order: preliminary, quarterfinal, semifinal, third place, final; each team carries its standings `place` and, once a bracket exists, its `seed`: the one `generate_btc_bracket` gave it in the quarterfinals, from `btc_bracket_slots.seed_1`/`seed_2`, kept through the later rounds), `recentResults` (three newest, with the bonus breakdown, level/tie-break and `confirmedAt`), `bracket`, `podium`; a unit test pins the exact set of fields because everything in it is public. A confirm (its publish is queued right behind it, before the flush, via `submitConfirmMatch`'s `afterEnqueue`), a recorded tie-break and a demo load take the display over (`takeOver: true`); a match created or removed, the bracket generated, a bracket match created and a team added or removed republish only if this event is already live (decided at flush). See CHANGELOG.md and ROADMAP's "Known open items from T-BTC.live-publish".

**Projector screens (T-BTC.projector-screens, 2026-10-09)** — `projectorScreens.js` is `selectBtcScreen(payload)` (a decided champion, else the idle loop once there is an up-next match, a bracket or standings, else nothing) and the screens: the idle loop (up next, the bracket, the standings in pages of eight), the champion, and `btcBand`; `projectorMoments.js` is `detectBtcMoments(previous, next)` (a result is keyed by `matchId|confirmedAt`, so a re-score or a recorded tie-break is announced again; a rank screen follows a PRELIMINARY result only) and the two moment screens; `projectorBody.js` is one call to `core/stageBody.js`; `projectorScreens.css` holds the two-sided match card, the chips and the bracket (classes `btc-stage-*`). Everything a screen says about who won, who is level and who holds a place is read from the payload (the winner flag from `winnerOfScore`, the podium from `derivePodium`); the projector never recomputes one. Words carry the meaning: a side says Winner/Lost, Goes through/Out, "Plays for third place" (a semifinal's loser), Champion/Runner-up, Third place/Fourth place or Level, and a bracket slot says Through/Champion/Third/"Through · tie-break"/Level in its rows, never under them. A level preliminary has no organiser decision (a tie-break is knockout-only), so it says only that it is level. The standings footer says "top 8 qualify" (and "tie for 8th" when teams that have played share the cut-off), never "go through" while the round is open. A knockout team is introduced by its bracket seed ("Seed 1 meets seed 8"; `words.js`'s `knockoutTags`/`knockoutMeeting`), and by its place in the table ("3rd in the table") only when the payload has no seed for it: tied teams share a place but not a seed, so a place is never called a seed. `demoLivePayload.js` builds payloads through the real `assembleBtcLivePayload` for `projectorSurface.preview.html` and the tests (demo-only, not in the shipped module graph; `window.__demo` is exposed by the harness only). See CHANGELOG.md.

**Phone view (T-BTC.phone-view, 2026-10-10)** — `viewerBody.js` is `createBtcViewerBody()` (one body per event: `{ hasContent, renderBody }`, registered as `PHONE_BODIES.btc`), `viewerBody.css` its paper-theme cards (classes `btc-phone-*`; `.card`, `.stage-meta` and `.btn` are `shared.css`'s). `words.js` is what both BTC audience surfaces say (the band, `hasBtcPublicContent`, the up-next/judges/then/progress lines, `tiedSuffix`, `decidedPodiumPlaces`, `outcomeLine`/`slotOutcome`/`withTiebreak`, `finalScoreLine`, `qualifyingNote`): wording a fact lives there, never in one surface, and neither surface recomputes who won, who is level or who is on the podium (the payload's flags and `derivePodium` are the answer). The viewer's one choice, "show all" for the standings, lives in the body's closure and works in place (rows `hidden`, no rebuild: the shell's body is a polite live region); keyboard focus on the toggle is carried across the shell's per-update rebuild through the cleanup `renderBody` returns. `demoLivePayload.js` and `viewerBody.preview.html` are the demo/test harness. See CHANGELOG.md and ROADMAP's "Known open items from T-BTC.phone-view".

**Seeding ties (T-BTC.seeding-tiebreak, 2026-10-10)** — teams level on points are seeded by an order the organiser records (since Build C, below, wins no longer define a tie). The database owns the seed order: view `btc_seeding_order` (points desc, the recorded rank, then team id; never rank in JS), table `btc_seeding_tiebreaks` (one row per team of a decided group, a snapshot of the tied points and group size, so a decision only counts for exactly that tie), RPC `record_btc_seeding_tiebreak(org, event, team_ids[], reason)` (the array is the order; the group must be complete and level, the preliminary round confirmed, no bracket yet; refusals carry `hint`s), and `generate_btc_bracket` reads the view (only a tie across the 8th/9th places blocks it). `seeding.js` reads the view and groups level teams (`seedingTieGroups`, key `points-<n>`), checks a draft (`validateSeedingOrder`) and records it; `seedingCard.js` renders the "Teams level in the standings" card on `bracketScreen.js` (up/down buttons, a required reason, focus follows the pressed button, a live region says what a move did); a view that does not exist yet (front end ahead of its migration) shows nothing, any other failed read is shown with "Check again". Before the bracket exists only; afterwards `btc_bracket_slots.seed_1`/`seed_2` are authoritative. The decision is NOT in `score_change_log` (ROADMAP's "Known open items from T-BTC.seeding-tiebreak"). See CHANGELOG.md.

**Team and judge country (Build E, PR 1, 2026-11-08)** — `btc_teams.country_code`/`represents` and `btc_judges.country_code` (migration `20261108100000`; shape-only checks, the client checks the list in `core/country.js`, the one list the phone picker also uses). A judge or team with no country never conflicts, and a conflict is a warning, never a refusal: `countryConflicts.js`'s `judgeCountryConflicts` (pure; the draw reuses it) feeds the matches screen's warning. `words.js`'s `teamLabel` is the one place "Country · Name" is written (judges too). Only a TEAM's country reaches the audience, and only once PR 2 puts it in the payload; judge country stays organiser-only (it appears in `get_dispute_pack`, which is organiser-only). `createTeam`/`createJudge` take an options object before `client`. See CHANGELOG.md.

**Preliminary round number (Build A, 2026-11-08)** — `btc_matches.prelim_round` (migration `20261108200000`; spec `docs/specs/BTC-MARCH-2027-ENGINE-SPEC-DRAFT.md` section 3). Nullable smallint; only a `preliminary` match may carry it, and it must be `>= 1` (no upper bound). NULL means "not numbered" and reads as round 1 in the UI, so demo and older events keep working; nothing backfills it. It is a **logged** column (in `app.log_score_change`'s `btc_matches` key list and the `018` buckets): moving a match between rounds is an auditable change. `btc_standings` is unchanged and sums every confirmed preliminary match, so two rounds add up. `create_btc_match`'s signature is untouched; Build B (`create_btc_round`) is what writes the number. No UI reads it yet.

**Finish-time input check (Build D, 2026-11-09)** — front end only (spec section 6; no migration, no RPC change). `parseDuration` is in `src/core/duration.js` (pure, format-agnostic). The rules are in `scoring.js`: `checkFinishTime`, `finishTimeMessage` and `finishTimeProblems`. `maxTimeSecsForRound(round)` is the **single place to change the limits** (600 preliminary, 900 knockout; open question O6, pending the committee). The cap is `clampElapsed()` from `core/timeclamp.js`, never a second cap here; a time of exactly the limit is kept, not called capped. `scoringScreen.js` tidies a box on blur only if the scorer typed in it, and blocks Confirm on an invalid or 0:00 time in every round, and on a blank box in a preliminary match (knockout times stay optional). **The both-times rule for a preliminary match is client-side only**: `confirm_btc_match` does not enforce it, so a hardening option (refuse in the RPC, with a hint) is in spec section 6, to go through `scoring-auditor` first. `eventDashboardScreen.js` shows the advisory line "N preliminary matches have no times" (`countPreliminaryMatchesWithoutTimes`, `matches.js`; it fails open). The tie card's "both at the limit" wording is Build C's, not built here; no tie card shows times yet.

**Round draw engine, part 1 (Build B, 2026-11-09)** - spec section 4. `draw.js` is pure (no I/O): `drawRound1`, `drawRound2Random`, `drawRound2ByResults`, `assignJudges`, each returning pairs, the seed and `warnings`; refusals are `DrawError`s with a `code` (an odd team count is `odd_team_count`, open question O1). A draw is a function of the seed and the SET of teams (the list is sorted first), so a recorded seed reproduces it. `rounds.js` wraps `create_btc_round` (`createRound`, `buildRoundMatches`, refusals keyed on the hint). Migration `20261109100000`: `btc_round_draws` (insert, select and delete only, no UPDATE; organiser-asserted, not tamper-proof), `create_btc_round` (all-or-nothing, advisory lock shared with the bracket functions, `conflict_ticks` derived by the database with a 1-based `match`; a judge from a team's own country is recorded, never refused) and `create_btc_match`'s optional `p_prelim_round`. An unnumbered preliminary match counts as round 1; match order within a round is `created_at` order. The generic rematch-avoiding pairing could move to `core/` when a second format needs it (`docs/backlog/btc.md`). No screen and no `main.js` wiring yet: Build B part 2 is the Draw panel. See CHANGELOG.md.

**Draw a round panel, part 2 (Build B, 2026-11-09)** - spec 4.3. Front end only. `drawPlan.js` is the panel's pure state (`roundStatus`, `generateDraw`, `swapTeams`, `setJudge`, `setTick`, `drawIssues`, `recordMode`/`recordSeed`, `roundMatchesFor`); it only ever calls `draw.js` for who plays whom and applies the organiser's edits afterwards (the rematch recount after a swap is `draw.js`'s `describePairs`). `drawPanel.js` builds the DOM and holds no state; `matchesScreen.js` owns the state (panel state is not stored per event) and the one `createRound` call. Rules worth knowing: round 2 is offered only when round 1 exists and is fully confirmed (the RPC's rule); a pairing swap makes the draw `manual` with no seed, a judge change keeps mode and seed; an own-country judge blocks Create until changed or ticked for that match (the tick only gates the button, the RPC derives `conflict_ticks`); **Create is `aria-disabled`, never `disabled`**, so its reason stays reachable; the create call is bounded by `raceTimeout` and a timeout reloads the page's state. A draw record outlives its matches (Remove deletes only the match), so the panel reads `btc_round_draws` on load and refuses to offer a round whose record remains (`deadRounds`); **Redraw round N** (`redraw_btc_round`, migration `20261109110000`, part 3) clears it: matches and record in one transaction, only while nothing in the round is scored and no later round is drawn. The seed box is a row, not a form, and commits on Enter or **Use this seed**. `standings.js` returns `rank()` rows as `{ item, position }`; `loadPersisted` unwraps them. See CHANGELOG.md.

**Ties on points only, finish times on the tie card (Build C, 2026-11-10)** - spec section 5. A seeding tie is **equal points**; wins never define or order one (migration `20261110100000`: `btc_seeding_tiebreaks.wins` dropped, `btc_seeding_order`, `record_btc_seeding_tiebreak` and `generate_btc_bracket` compare points only; existing decisions were deleted, the cloud had none). `wins` stays in the view for display. New read-only view `btc_prelim_times` (`security_invoker`, `authenticated` only; confirmed preliminary matches, a NULL `prelim_round` reads as 1). `seeding.js`: `fetchPrelimTimes`, `teamTimeEvidence`, `groupTimeEvidence`. The card lists each team's round 1 and round 2 times as typed or "no time"; a sum of rounds 1 and 2 only when each has exactly one time and both parse (`parseDuration`), labelled "for guidance, you decide" (it never orders anyone: the organiser does); "both at the limit" is `maxTimeSecsForRound('preliminary')` in both rounds, and a group where every team is at the limit says the times cannot separate them. Times are fetched only when some team is level; a failed read shows "could not be loaded" and `prelimTimes` stays `null` through the load path (never `[]`, which would read as "no time"). `standings.js` gives equal points one shared position. Unordered ties that are not across the cut-off still seed by team id (the card labels them provisional). See CHANGELOG.md.

**Event dashboard as a run sheet (Organiser UX S2, 2026-11-10)** - mockup U1 and U4. `runSheet.js` is pure (`deriveBtcPhases`, `deriveBtcWarnings`, `btcLinks`, `setupState`): blocked means the organiser can fix it now, waiting means an earlier phase is not done, round 2 holds every preliminary round numbered 2 or more, and there is no stuck-in-scoring timer (Q4). `dashboardData.js` reads: required reads fail the screen, advisory reads (times, seeding order, bracket scores, queued confirms) go null and their warning stays silent. `eventDashboardScreen.js` is built on the S1 kit; `words.js` `teamLabelNode` gives a team its flag and code (judges stay plain). The cut phase's links go to Standings from S4 on (`links.cut`, label "Lock the top 8"). See CHANGELOG.md.

**Event dashboard, night edition (4.30.0, 2026-11-26)** - spec `docs/specs/BTC-NIGHT-DASHBOARD-SPEC.md`. `eventDashboardScreen.js` now puts a Night mode switch in a top strip and sets night on `<html>` (4.30.2: on the shell node alone the canvas and every inherited text colour stayed light; restored on unmount), a `.runsheet` strip, with the phase cards folded into "All phases, with their actions" (open when a phase is blocked), two columns (Needs you and Live now beside Standings), "Needs you" (`core/needsYou.js`) in place of the warnings card, and a freshness line: "Updated HH:MM" is the last successful LOAD (the page does not poll), and only the device going offline shows the "Connection lost" alert. `dashboardStandings.js` is a preview of the database's seed order (`seedingRows`, advisory, so a failed read says so and draws no order): the top 8 and two more, `.cutline` after 8th, labelled a draft. It never ranks or decides who qualifies. The database orders by POINTS; teams level on points are put in order by the organiser on Standings, who sees the finish times there (committee rule, owner 2026-11-26: if 8th and 9th have the same score, the shortest cumulative preliminary time goes through). The card flags a tie across the line, names that rule, and clears the note once the group is settled. Making the database apply the time rule would be a scoring change (`scoring-auditor`, a migration). The live "On stage" hero is NOT built (spec Phase 2).

**Matches screen grouped by round (Organiser UX S3, 2026-11-11, v4.3.0)** — spec U2. `matchesScreen.js` groups preliminary matches by `prelim_round` (null is round 1) through core's `groupedMatchList.js`; a finished round collapses to "Show N matches". `matchList.js` is pure: `matchStatusView`, `matchScoreText`, `missingTime`, and `canRemoveMatch` (Remove only when pending, no cup tokens and the scores could be read; a screen rule, the database refusal is the separate P1 task). The screen reads `btc_match_scores` as advisory (null on failure, Remove hidden) and `btc_round_draws` mode and seed. `drawSummary.js` replaces the full Draw panel with a compact card once rounds are drawn and nothing is drawable ("Open the draw panel" / "Close the draw panel"; `panelOpen` is the screen's own state). The hand-entry form sits in a collapsed `<details>` ("Add a match by hand (for corrections)"). No migration, no outbox change. See CHANGELOG.md.

**Cut to the top 8 and sign-off sheet (Organiser UX S4, 2026-11-11)** - spec U3, mockup Q8. The cut lives in Standings: a cut table (place, team, R1/R2 pts, total, R1/R2 time, time sum, a line after the 8th drawn by `core/cutLine.js`), the seeding card and "Lock the top 8". `seedingController.js` (extracted from `bracketScreen.js`, behaviour kept) owns the seeding card and `record_btc_seeding_tiebreak`. `cutData.js` is pure: `deriveCutRows` keeps rows in `btc_seeding_order` seed order (never re-sorted; qualifiers are seed <= 8; the time sum is a display aid, read advisory, and never orders anyone), and `lockState` refuses the lock in the browser with a worded reason (bracket exists, matches unreadable, round 1 or 2 undrawn or open, tie check failed, fewer than 8 results, form open, tie across 8th/9th unrecorded). That is a behaviour change: Generate after a failed last seed read is refused up front, not sent to the database. Once a bracket exists the cut and the sheet take the eight from the quarterfinal slots' `seed_1`/`seed_2` (authoritative) and say so when the live standings differ, because a preliminary match can still be re-confirmed after the lock. The bracket screen lost the tie card and Generate; with no bracket it says "Go to the cut in Standings". The sign-off page is `#/events/:id/btc/sign-off` (`signOffScreen.js`, `signOff.js`); it fails as a whole page when the seed-order view is missing, unlike Standings. The A4 sheet is `core/signOffSheet.js`, printed with the browser's Print to PDF. See CHANGELOG.md.

**Organiser copy (Organiser UX S5, 2026-11-11, v4.4.1)** — wording only, no hint key or behaviour change: refusal tables and screen strings are shortened to say what to do next, with one vocabulary (round 1/2, the cut, level, "lock the top 8"). Sign-off sheet rows B1 to B4 (`signOff.js`, `cutData.js`) were owner-approved and applied in `cd3c8aa`; the table is `docs/specs/ORGANISER-UX-S5-COPY-TABLE.md`.

**Void cup (2026-11-18, v4.18.0)** — committee rule: a cup where both teams failed to submit, or both submitted the wrong cup, gives 0 tokens to BOTH teams; per cup, and every bonus is decided as usual (a team can still send a cup that is later marked zero). Migration `20261125110000`: `btc_cup_votes.voided` (with `team1_tokens = 0`), team 2's share `case when voided then 0 else 3 - team1_tokens end` in the views, `confirm_btc_match` taking `"voided": true` per cup (a missing key is false, so old drafts and queued operations flush). `btc_match_totals`/`btc_match_scores` carry `cups_scored` and `cups_voided`; **completeness is `cups_scored = cups`, never tokens = cups x 3** (`btc_standings`, `cutData.js`, `matchList.js`). In the client, `draft.voids`, `team2Share` (the one JS derivation; the export uses it too), a fifth "Void (0–0)" button, and a "Void cup" CSV column. **Deploy order: push the migration before the frontend**, or an old RPC stores a void cup as 0-3 silently. Rollback runbook: the migration header and `supabase/tests/manual/btc-void-cup-rollback.sh`. See CHANGELOG.md.

**Guided tours (4.40.0, 2026-12-02)** — `tours.js` holds the words for two first-visit tours on the shared `core/tour.js` engine, exactly as `formats/throwdown/tours.js` does: setup (`btc-setup.v1`: demo data, teams, judges, next: the draw) and event dashboard (`btc-dashboard.v1`: next step, run strip, Needs you, standings and the cut, day/night switch). Anchors are `data-tour` attributes on `setupScreen.js` and `eventDashboardScreen.js` (`btc-demo`, `btc-teams`, `btc-judges`; `btc-next`, `btc-strip`, `btc-needs`, `btc-standings`, `btc-switch`); a step whose anchor is missing is skipped by the engine. Offered once per device after a successful first load (a Retry after a failed load does not re-offer it; the Take the tour button still works). Bump the `.vN` of an id when a tour changes enough to show it again. Not covered: Matches (the draw), Standings, sign-off. See CHANGELOG.md.
