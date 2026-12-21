# Codex prompt: results-only hosting, phase 2 (wiring and the admin review screen)

Phase 1 is merged: the pure logic and entry screen (`src/formats/results-only/`, PR 727) and the database (PR 728, in the cloud).
Read first, in order:

1. `STATUS.md`, root `CLAUDE.md` (module boundary, "trio" banned, `is_test` renders unmistakably, security review is a gate on RLS/RPC).
2. `docs/specs/RESULTS-ONLY-HOSTING-BRIEF.md`, then the header comment of `supabase/migrations/20261230100000_results_only_hosting.sql` (the real door signatures and error hints).
3. `src/formats/results-only/` (all of it), `src/formats/btc/CLAUDE.md` for how a format is wired, `src/main.js` (routes near `/events/new`, `FORMAT_OPTIONS`, `describeEventForHome`), `src/core/eventsScreen.js`, `src/admin/CLAUDE.md` and `src/admin/feedQueue.js` (the closest existing admin panel).

## Branch and PR

Branch `feat/results-only-wiring` from `origin/dev`. One PR into `dev`. Never push to `dev`/`main`, merge, enable auto-merge or push an empty commit. PR body starts with "Testing" (exact commands and results) and "Open questions". When it is open, STOP.

## Build (A: organiser side)

1. Wire `renderResultsOnlyEntry` to the real door in a new `src/formats/results-only/entryClient.js` (+ test): `submitResultsOnly(client, orgId, eventId, event, placings, consent)` calls `client.rpc('submit_results_only', { p_org_id, p_event_id, p_event, p_placings, p_consent })` and returns `{ eventId, status, published }`. Map the error hints (`consent_required`, `placings_invalid`, `placings_too_many`, `name_required`, `event_invalid`, `submission_locked`, `not_results_only`, `test_event`) to words in `words.js`. **Add the missing words for `event_invalid`** ("Check the event name, date and other details.") and for `submission_locked` and `not_results_only`, with tests; any other hint gets the generic line. A 42501 is one generic "organisation not found" line, never more detail.
2. A route `/events/new/results-only` (listed before `/events/:eventId`) in `src/main.js` mounting the entry screen for the active organisation, behind `requireAuth`, and an entry for it on the new-event screen: a "Results only (competition run elsewhere)" choice beside the formats. If `FORMAT_OPTIONS`/the new-event screen cannot hold it without editing `src/core`, add the smallest generic hook (an optional extra link list) and say so under "Open questions".
3. A results-only event's home: opening `#/events/<id>` for an event whose `format` is `results_only` must NOT open a format's event home. Mount a small status screen instead (`src/formats/results-only/statusScreen.js`): the event name, the submission's status in words (`statusWords`), the review note if rejected, the public results link when approved (`/results/` page for the event), an "Edit and resubmit" button when the status is `submitted` or `rejected` (or `approved` with no public row), and "Unpublish" for an approved one (calls the existing `unpublish_event_results`). It reads the organiser's own row from `results_only_submissions` (column-level select grant: `id, org_id, event_id, event_name, event_date, venue, city, competition_name, placings, consent_at, status, submitted_at, auto_approved, reviewed_at, review_note`; never ask for other columns) or `my_results_only_submissions(p_org_id)`.
4. `describeEventForHome` / the events list: a results-only event appears with the label "Results only" and no counts. Add `results_only` to `FORMAT_OPTIONS` only if that does not make it appear as a choice that creates a live event; otherwise use the format label lookup only.
5. Standards: 360px first, day and night tokens, 44px targets, visible focus, polite live regions, `prefers-reduced-motion`. Never `innerHTML` with data.

## Build (B: the owner's review screen in the admin console)

The admin side reads participant names for ONE reason only: the owner's review of an organiser's first upload (owner decision 2026-12-20). Record that in `src/admin/CLAUDE.md` as a new bullet under the D-A4 exception list (names and places of a submitted result, never a phone, email or person id). `src/admin/` must never import `src/formats/`: duplicate the few lines you need and keep them tiny. 6. The database door the screen needs does not exist yet and is built separately by Claude: `public.admin_list_results_only(p_status text default 'submitted')` returns rows `{submission_id, org_id, org_name, event_id, event_name, event_date, venue, city, competition_name, placings (jsonb [{place,name,team,country}]), consent_at, status, submitted_at (text, full microsecond precision, exactly as the database prints it), review_note}`. Code against that contract with an injected/mocked client; do not call it for real until the PR lands, and do not create any SQL. 7. `src/admin/resultsOnlyPanel.js` (+ css and tests): a list of pending submissions (organiser name, event, date, count of placings, submitted time) and a detail view showing the placings exactly as the public will see them. Approve and Reject buttons (Reject asks for a note) call `admin_review_results_only(p_submission_id, p_decision, p_note, p_expected_submitted_at)`. **Pass `p_expected_submitted_at` back as the exact string the database returned (microseconds); never through a JS `Date`.** On the hint `submission_changed`, reload the row and say "This submission changed since you opened it. Check it again." On `already_reviewed` and `submission_not_found` say so in plain words. Register the panel in `src/admin/console.js` like the Seduh ID feed queue, and add its call names and heading to the admin-bundle leak check list (`tools/check-admin-bundle-leak.mjs`) and to `admin-console-adversarial.spec.js` as the admin CLAUDE.md requires. Add the error hints to `src/admin/adminErrors.js` with tests.

## Forbidden

Nothing under `supabase/`. No change to `src/core/router.js` or the scoring/ranking modules. No new dependency, no network call other than the Supabase RPCs named here, no secret. No `Date.now()`/`Math.random()` in pure modules. "trio" banned. Do not show a count of other organisations' submissions to an organiser. Do not guess a rule the brief does not state: pick the simplest behaviour and list it under "Open questions".

## Tests and commands (paste results into the PR)

Unit tests for the client mapping (each hint), the status screen states, the panel states (list, empty, detail, approve, reject with note, `submission_changed`), the exact-string timestamp pass-through, and the boundary test (`src/admin` imports nothing from formats). Then `npx vitest run src/formats/results-only src/admin`, `npm test`, `npm run lint`, `npm run format:check`, `npm run build`, `npm run check:admin-leak`. If something fails that you did not touch, say so and stop. Run the Playwright suites you changed only as `npm run db:lock -- run -- npm run test:e2e` on your machine, or say you could not.

## Done means

All commands green, 360px screenshots (day and night) of the status screen and the review panel attached to the PR, "Open questions" filled in honestly.
