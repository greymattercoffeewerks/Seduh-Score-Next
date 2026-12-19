# Codex prompt: results-only hosting, phase 1 (pure logic and screens)

You are building phase 1 (the browser side) of results-only hosting in `greymattercoffeewerks/Seduh-Score-Next`.
Read first, in order, before writing code:

1. `STATUS.md`, then root `CLAUDE.md` (Non-negotiables: the module boundary, "trio" is banned, `is_test` renders unmistakably).
2. `docs/specs/RESULTS-ONLY-HOSTING-BRIEF.md`, the whole of it. It is the contract, including the database door names you will call later.
3. `CONVENTIONS.md` (grep, do not read whole), `src/core/CLAUDE.md`, `src/core/dom.js`, `src/core/publishCardKit.js`, `src/formats/btc/CLAUDE.md` (an example of a format folder), and one existing small pure module with its test (for example `src/formats/btc/cutData.js` and `cutData.test.js`).

## Branch and PR

- `git fetch origin dev`, branch `feat/results-only-core` from `origin/dev`. One PR into `dev`. Never push to `dev` or `main`, never merge, never enable auto-merge, never push an empty commit.
- Start the PR body with a "Testing" section (exact commands and results) and an "Open questions" section. Do not edit the brief to change a decision: list gaps under "Open questions".
- When the PR is open, STOP. Do not start wiring or any other phase.

## Build only this (new files under `src/formats/results-only/`; nothing else may change except item 7)

1. `placings.js` (+ `.test.js`): `normalisePlacings(rows)` returns `{ ok, placings, problems: [{ code, row }] }`. A row is `{ place, name, team, country }`. Rules: 1 to 64 rows; `place` a whole number from 1 to 999; ties allowed (two rows may share a place) and gaps allowed (1, 2, 2, 4); `name` required, trimmed, at most 120 characters; `team` optional, at most 120; `country` optional, an ISO 3166-1 alpha-2 code, upper-cased (grep for an existing country list in `src/core` and reuse it; do not add one); invisible text-direction controls stripped from every text field (reuse `core/orgLabel.js` cleaning if it fits); output sorted by place then input order. Problem codes: `name_required`, `place_invalid`, `too_many`, `too_few`, `name_too_long`, `team_too_long`, `country_invalid`.
2. `csv.js` (+ test): `parseResultsCsv(text)` returns `{ rows, problems: [{ code, line }] }`. Accept a UTF-8 BOM, `\r\n` or `\n`, comma or semicolon separators, quoted fields with doubled quotes, a header row with any case of `place,name,team,country` in any order (also `position` for place, `cafe` for team); without a header assume that order. A cell starting with `=`, `+`, `-` or `@` is kept as text (never executed): this is a formula-injection guard for any later CSV export. Reject more than 200 lines with `too_many`. No network, no file API (it takes a string).
3. `payload.js` (+ test): `buildResultsOnlyPayload({ event, placings, now })` returns exactly the payload shape in the brief ("Payload"), with `source: 'organiser_reported'` and `format: 'results_only'`. `now` is an argument (never call `Date.now()` in pure modules). Never include phone, email or any key the brief does not list; a test asserts the exact key set. Export `isOrganiserReported(payload)`.
4. `words.js` (+ test): the fixed words. `LABEL_ORGANISER_REPORTED = 'Organiser-reported'`, `LABEL_VERIFIED = 'Verified'`, the exact consent sentence `I have the competitors' agreement to publish their names and results.`, status words for `submitted`, `approved`, `rejected`, `withdrawn`, and one plain sentence for each submit error hint in the brief (`consent_required`, `placings_invalid`, `placings_too_many`, `name_required`, anything else: a generic line). A test asserts every hint has words and the word "trio" appears nowhere.
5. `entryScreen.js` + `entryScreen.css` (+ test): the organiser's form, built only with `src/core/dom.js` (`el`, `textContent`; no `innerHTML` with data). `renderResultsOnlyEntry(root, { orgName, submit, now })` where `submit(event, placings, consent)` is an INJECTED async function (it will be wired to the database door in phase 2; do not import the Supabase client). Sections: event details (name, date, venue, city, competition name), placings table (add and remove rows; paste or choose a CSV, parsed with `csv.js`, problems listed by line), the consent checkbox with the exact sentence, a preview of how the public card will read (placings with the **Organiser-reported** label and the organiser named as the source), and the Submit button, disabled until the form is valid and the box is ticked. After submit it shows the status in words. Use the live-region pattern from `publishCardKit.js` (`createCardFeedback`); it must announce politely and not be rebuilt.
   Standards: 360px first (no horizontal scroll; the placings table becomes stacked cards on narrow widths), day and night through the existing tokens (no new colours), tap targets of at least 44px, visible focus, every input has a label, errors tied to their field, `prefers-reduced-motion` respected. Ship a `entryScreen.preview.html` beside it in the style of `src/formats/btc/bracketScreen.preview.html`.
6. `README` is not needed. Add a short `src/formats/results-only/CLAUDE.md` in the style of the other format folders (what it is, what it must not do, link to the brief).
7. The only existing file you may touch: `src/marketing/resultsScreen.js` (and its test, if one exists), to show a small **Organiser-reported** label on an archive row or sheet whose payload `isOrganiserReported`. Import the helper from the format folder only if the existing boundary rules allow it; if they do not, duplicate the one-line check and say so under "Open questions". Keep the change under 40 lines.

## Forbidden

- Nothing under `supabase/` (no SQL, no migrations, no Edge Functions, no pgTAP). Nothing in `src/main.js`, `src/liveSurfaces.js`, the router, `package.json` or lockfiles, any other existing source, test, fixture or doc.
- No network, no `localStorage`/IndexedDB, no new dependency, no secret or key. No `Date.now()` or `Math.random()` inside the pure modules.
- The word "trio" is banned (case-insensitive, even in comments). Do not guess a rule the brief does not state: choose the simplest behaviour and list it under "Open questions".
- Do not show a count of other events or any statistic. Do not describe organiser-reported results as verified anywhere.

## Tests (vitest, beside the code; assert the rule, not just that code runs)

Every rule and problem code above, both valid and invalid; ties and gaps accepted; 64 rows accepted and 65 refused; CSV with BOM, semicolons, quoted commas, doubled quotes, header in another order, and a `=cmd` cell; payload exact key set and no extra keys; the consent button disabled until the box is ticked and rows are valid; the submit function called with the exact normalised rows; the label text present on the preview.

## Commands to run and paste into the PR

`npx vitest run src/formats/results-only`, then `npm test`, `npm run lint`, `npm run format:check`, `npm run build`. Fix everything in your own files. If something fails that you did not touch, say so and stop.

## Done means

All new files only (plus item 7), every command green, a 360px screenshot of the preview page in day and night attached to the PR, and "Open questions" filled in honestly.
