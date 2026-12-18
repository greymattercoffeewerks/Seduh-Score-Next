# Codex prompt: multi-device judging, phase J2 (pure logic and static screens)

You are building phase J2 of the multi-device judging framework in the repo `greymattercoffeewerks/Seduh-Score-Next`.
Read these first, in order, before writing code:

1. `STATUS.md`, then root `CLAUDE.md` (Non-negotiables: the module boundary, "trio" is banned, `is_test` renders unmistakably).
2. `src/core/CLAUDE.md` and `CONVENTIONS.md` (grep, do not read whole).
3. `docs/specs/MULTI-DEVICE-JUDGING-BRIEF.md`, the whole of it. It is the spec. Sections 2, 5, 6 and 8 matter most.
4. `src/core/scoresheet.js` and `src/core/scoresheet.test.js` (read only), `src/core/dom.js`, `src/core/tour.js` and its test (an example of a small pure-plus-DOM core module).

## Branch and PR

- `git fetch origin dev`, then branch `feat/judging-j2-core` from `origin/dev`. One PR into `dev`. Never push to `dev` or `main`, never merge, never enable auto-merge, never push an empty commit.
- Start the PR body with a "Testing" section (the exact commands and results) and an "Open questions" section. Do not edit the brief to change a decision: list gaps under "Open questions".
- When the PR is open, STOP. Do not start any other phase.

## Build only this (all new files; nothing else may change)

Folder `src/core/judging/`, format-agnostic (it may import from `src/core/`, never from `src/formats/`):

1. `sheetDefinition.js` (+ `.test.js`): `validateDefinition(def)` returns `{ ok, problems: [{ code, path }] }`. A definition has `key`, `version` (positive integer), `lines`, `cups` (1 to 3, default 1), `roles` (list of role keys that use the sheet), and optional `sections` (groups of line keys). Line kinds: `points` (`min`, `max`, `step`, all whole numbers, `max > min`, `step >= 1`), `choice` (a list of `{ key, label, points }`, at least two, unique keys), `flag` (yes or no, `points_if_yes` whole number, may be negative for a penalty), `note` (free text, never scored, `max_length` 1 to 500). Every line has `key` (1 to 40 chars, unique), `label`, `required` (default true). A line, a section or the sheet MAY carry `weight`, but it is **reserved: only an absent weight or the number 1 is accepted for now**; any other value is the problem code `weight_unsupported`. Never throw on garbage input; return problems.
2. `sheetAnswers.js` (+ test): `validateAnswers(def, answers)` (every required line answered, whole numbers inside `min..max` on the `step`, a choice key that exists, a flag that is `true` or `false`, a note within its length; per cup when `cups > 1`, answers shaped `{ "1": { <line key>: value } }`), and `rawTotal(def, answers)` that sums the scored lines (a `points` value, a chosen option's points, a flag's `points_if_yes` when true). The total is derived, never stored. Weights are always 1 for now; write the function so a weight can be multiplied in later (one place), but do not implement any rule beyond 1.
3. `panel.js` (+ test): a panel is `{ seats: [{ seat, role, name }] }`. `validatePanel(panel)`: 1 to 9 seats, seat numbers 1 to 9 and unique, role keys non-empty strings (never branch on a role's name), at most ONE seat with role key `head`, names non-empty and at most 80 characters. `seatProgress(panel, submittedSeats)` returns `{ done, total, complete, missing: [seat numbers] }` (`complete` only when `total > 0` and every seat is in; `submittedSeats` is a list of seat numbers; unknown or repeated seats are ignored). `sheetForRole(defs, role)` returns the one definition whose `roles` includes the role, or `null`; two definitions claiming one role is a problem code in `validateRoleMap(defs, panel)`.
4. `pass.js` (+ test): the pass status machine as pure functions. States `issued`, `claimed`, `revoked`; a pass also has `expiresAt`. `claim(pass, deviceId, now)`, `approveDevice(pass, deviceId)`, `revoke(pass)`, `canSubmit(pass, deviceId, now)`. Rules: a second device is NOT accepted until approved (and approving it drops the first); a revoked or expired pass can never submit; every refusal returns ONE shared code `pass_unavailable` (never say whether it was revoked, expired or the wrong device). Return new objects; never mutate the input.
5. `passLink.js` (+ test): `buildPassUrl(origin, token)` returns `<origin>/judge/#/<token>` (the token goes in the URL fragment ONLY, never a path or query); `parsePassFragment(hash)` returns the token or `null`; a token is valid only if it is 43 base64url characters. Never log or echo a token in an error.
6. `words.js` (+ test): the plain words for pass states and for the judge's own status ("Not started", "Draft", "Submitted"). The judge's phone must never show a count of how many OTHER judges have submitted; a test must fail if a function for the judge phone is given other seats' data and uses it.
7. Two static screens, built only with `src/core/dom.js` (`el`, `textContent`, never `innerHTML` with data): `judgePhone.js` (+ `judgePhone.css`) renders a plain view-model object: `{ isTest, judgeName, roleLabel, unitTitle, subjects: [{ key, label }], definition, answers, status }`, with one input per line kind, a Submit button, and a read-only "Submitted" state. `organiserPanel.js` (+ `organiserPanel.css`) renders `{ isTest, rows: [{ seat, name, roleLabel, passState, deviceState, submitted }], allIn }`, showing status only and NEVER any points (a test asserts no digit from an answer appears in the output). Both take callbacks (`onSubmit`, `onApprove`, `onRevoke`) as arguments and call nothing else: no `fetch`, no Supabase, no storage, no router, no `main.js` wiring. Provide `judging.preview.html` (like the other `*.preview.html` files in `src/core/`) that renders both screens with fake data, day and night, so a reviewer can open it.
   - Standards: 360px first (no horizontal scroll), day and night via the existing tokens, tap targets of at least 44px, visible focus, labels tied to inputs, errors announced politely, `prefers-reduced-motion` respected. When `isTest` is true, show an unmistakable "TEST EVENT" banner on both screens (D9).

## Forbidden (do not do any of these; if you think one is needed, stop and say so in "Open questions")

- Do not create or edit anything under `supabase/` (migrations, RLS, RPCs, Edge Functions, pgTAP, config). No SQL anywhere.
- Do not edit `src/core/scoresheet.js`, `src/core/outbox.js`, `src/main.js`, `src/liveSurfaces.js`, anything under `src/formats/`, any existing test or fixture, `package.json` or lockfiles, or any existing doc (including the brief).
- No network calls, no `localStorage`/IndexedDB, no new dependency, no secret or key of any kind, no real token in a fixture (use an obviously fake 43-character string).
- The word "trio" is banned (case-insensitive, even in comments). No `innerHTML` with interpolated data. Do not call `Date.now()` or `Math.random()` inside the pure modules; take `now` as an argument.
- Do not guess a rule the brief does not state. Where it is silent, pick the simplest behaviour and list it under "Open questions".

## Tests to add (beside the code, vitest; assert the rule, not just that code runs)

Every line kind valid and invalid (out of range, off-step, unknown choice, over-long note, missing required line); `weight` of 2 refused with `weight_unsupported`; panel of 9 accepted, 10 refused, two heads refused, duplicate seats refused; `seatProgress` with a missing seat, a repeated seat and an empty panel; pass: second device refused until approved, approving drops the first, revoked and expired both return the same `pass_unavailable`; link: token only in the fragment, a 42-character token rejected; the judge-phone and organiser-panel outputs never contain another seat's data or any points (organiser), and show the test banner when `isTest`.

## Commands you must run and paste the results of in the PR

`npx vitest run src/core/judging`, then `npm test`, `npm run lint`, `npm run format:check`, `npm run build`. Fix everything that fails in your own files. If something fails that you did not touch, say so and stop.

## Done means

All of the above in one PR into `dev`, every command green, the preview page opens, and the PR body lists: files added, the commands and results, "Open questions", and "Needs review by: module-boundary-checker, test-auditor, ui-accessibility-reviewer, code-reviewer". Then stop and wait.
