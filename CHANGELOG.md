# Changelog — Seduh Score Next

Newest first. **This file holds only the last ~two weeks.** Older entries are moved verbatim to `docs/archive/changelog/<period>.md`; find one by task id or title in
[`CHANGELOG-INDEX.md`](CHANGELOG-INDEX.md) (one line per archived entry), or `grep -r` the directory.
A new entry goes at the top of this file. When it passes ~200 KB, move the oldest entries to the
archive and add them to the index (CI's `check:docs` enforces the budget).

---

## Release 5.17.0 (Menglait), minor · 2026-12-22

Carries PRs 754, 755, 756, 757 and 758 from `dev` (cut at 164f9a1).

- **Reprint a judge's lost QR (PR 756), the minor:** an organiser can give the same judge pass a new QR; submitted sheets stay, the old QR stops, the judge's phone needs approving again. **Needs migration `20270111100000_judging_reprint_pass`**; until it is in the button fails.
- **Seed all ready (PR 755) and the 20-team registration test (754):** one button moves every ready registration to the roster. Screens only, no database change.
- **Payment safety nets (PR 757):** a late payment writes an audit row and queues an operator email; stuck refund reservations settle themselves. Hidden payments page only. **Needs migration `20270112100000_billing_safety_nets`, then a redeploy of `billing-reconcile`** (and the `BILLING_ALERT_EMAIL` secret for the email).
- **Report and analytics plan checks (PR 758):** both keys stay off, so nothing changes for anyone. **Needs migration `20270114100000_report_analytics_plan_checks` BEFORE this release is live**: the analytics screen now reads through its new door and fails without it.

---

## Server-side plan checks for the report and analytics · unreleased · 2026-12-22

Status: PR into `dev`; not released. Migration `20270114100000_report_analytics_plan_checks` is NOT yet in the cloud. Both keys stay `enforced = false`, so every organisation behaves exactly as before.

Two narrow `authenticated` doors: `public.cup_taster_require_report(p_event_id)` (key `cup_taster_report`, called once when the report screen loads, so the report, its CSV and print are covered) and `public.cup_taster_analytics_rows(p_stage_id)` (key `cup_taster_analytics`, returns the normal-heat entries and results the analytics are computed from; `analytics.js` now fetches them through it, one call instead of three table reads). Both derive the organisation from the event or stage, give a non-member or unknown id the same 42501 with no plan hint, and a missing plan 42501 / `entitlement_required` with the key as detail (the organiser copy already existed in `errors.js`). The archive snapshot calls `computeStageReport(..., { withAnalytics: false })`, so results publishing never depends on the analytics plan.

Known limit, on purpose: the raw `ct_*` tables stay readable by members (the scoring screens need them), so this stops the product path, not a determined member computing figures by hand. Turning a key on also needs the existing organisations' grants first (owner, by hand).

Tests: pgTAP `133`, `134`, matrix `041` (two rows); vitest `analytics`, `reportScreen`, `archiveSnapshot`. Reviews: see the PR.

---

## Payment safety nets · unreleased · 2026-12-22

Status: unreleased, no version bump (hidden payments page only). Migration `20270112100000_billing_safety_nets` (not yet in the cloud), pgTAP `130`, `reconcileSafety.test.js`. A late payment (provider took money for an order already closed) now writes one `billing.late_payment` audit row and queues one operator email, grants nothing and changes no status; reconcile re-checks recently closed orders. A void reservation stuck over 10 minutes is settled by reconcile from the provider's own status, and the provider's void is never called again. Receipt, failed and reminder emails already existed (5.13.2). Not built: releasing a founding code on a resolved dispute (no resolve action exists yet; backlog). New secret `BILLING_ALERT_EMAIL`. Reviews: security-reviewer, no blocking findings; nits fixed (rollback clears unsent operator mail; comments). Open: pgTAP 130 and the e2e suite not run here (no Docker); the stuck-void settle assumes a voided Pocket order reads as not paid, to be checked in the sandbox.

---

## Release 5.16.0 (Menglait), minor · 2026-12-22

Carries PRs 747, 748, 750, 751 and 752 from `dev` (cut at 57a1a1e).

- **Multi-device judging screens (PR 750), the minor:** organisers connect judge phones, see who has submitted, and the head judge can reopen a sheet. Needs migration `20270102100000_judging_head_reopen` and the `judge-door` redeploy in the cloud; until then the reopen control and the judge door changes do not work.
- **Judging replay safety and pass list (PR 752):** replaying a judge's write after a reopen is safe; a pending phone and the grant id show in the pass list. Needs migration `20270109100000_judging_replay_and_list_reads`.
- **One email, several BTC teams (PR 751):** registration accepts one email on more than one team. Needs migration `20270108100000_registration_same_email_other_team`; until it is applied the second team is still refused.
- **Claim approval hint (PR 748):** the admin screen says where a waiting claim's email appears. Needs `20270107100000_admin_claim_email_hint`.
- **Daily waiting notification (PR 747):** switched off; needs `20270105100000_waiting_digest` and `20270106100000_admin_attention_claims`, and the owner's runbook steps to switch on.

---

## Daily phone notification of what is waiting · unreleased · 2026-12-22

Status: PR into `dev`; not released, switched off. Migration `20270105100000_waiting_digest` is NOT yet in the cloud.

A Cloudflare Cron Trigger (00:00 UTC = 08:00 Brunei) asks a new database door, `public.waiting_digest()`, for seven counts (Seduh ID claims, access requests, Seduh ID podiums to review, possible duplicates, privacy requests, disputes, results submissions) and posts one ntfy notification when any is above zero; a tap opens the admin overview. Numbers only. The door is anon-callable but answers only with a secret key header whose hash the owner stores, and only while the owner has set `enabled`; the admin gate is untouched. Switching it on (key, topic, secrets, phone app): `docs/runbooks/waiting-digest.md`.

The overview's "Needs your decision" list also gains waiting claims (migration `20270106100000_admin_attention_claims`: a count and the oldest request date, a button to `#/seduh-id`).

Tests: pgTAP `126` and `127`; vitest `worker/waitingDigest.test.js` and `overviewPanel.test.js`.

---

## Release 5.15.0 (Menglait), minor · 2026-12-22

Carries PRs 738, 740, 741, 742, 743, 745 and 746 from `dev` (cut at c85c33d).

- **Claim approval (PR 738), the minor:** a Seduh ID claim that nothing independent backs now waits for the operator, who approves or rejects it in the admin console. The claimant sees a "waiting for approval" screen. **Needs migration `20270103100000_seduh_claim_operator_approval` in the cloud straight AFTER this release, never before** (the old claim page cannot read a waiting answer and would show an error).
- **Judging weights (PR 740), night mode gaps (741), Throwdown wizard later rounds (742), Behind the Seduh accessibility (743), Brunei time on the registration form (746):** screens and copy only, no database change.
- **Results reviews in the admin list (PR 745):** needs migration `20270104100000_admin_attention_results_review`; until it is applied the list simply lacks the new line.

Not in this release: PR 736's cloud migration `20270102100000_judging_head_reopen` and the `judge-door` redeploy (still on hold), and PR 747.

---

## Admin World: results reviews in "Needs your decision" · unreleased · 2026-12-22

Status: PR into `dev`; not released. Migration `20270104100000_admin_attention_results_review` is NOT yet in the cloud (apply after merge, then check the cloud list).

The overview's "Needs your decision" list (and its "Needs you" figure) already showed access requests, the Seduh ID feed queue, possible duplicates, open privacy requests, disputes and Per-event windows ending. It now also shows results-only submissions waiting for review: "N results submissions waiting for review", how long the oldest has waited, and a Review button to `#/results-review`. `admin_attention_list()` gains the kind `results_review`: a count and the oldest submitted time, no organisation, event, placing or person. Everything else in the list is unchanged. The claims waiting for approval (PR 738) join the list once that PR is in.

Tests: pgTAP `125` (gate, count, oldest date, keys, no names, reviewed ones not counted, no audit row); vitest `overviewPanel.test.js`.
---

## Release 5.14.0 (Menglait), minor · 2026-12-22

Carries PR 730 and PR 736 from `dev`.

- **Results-only hosting (PR 730), the minor:** organisers can now create a results-only event, submit final placings from a status screen, and the owner reviews them in a new admin panel; the printed sheet and archive row say Organiser-reported. No database change in this release: migrations `results_only_hosting` and `admin_list_results_only` are already in the cloud.
- **Head-judge reopen (PR 736):** groundwork only. Migration `20270102100000_judging_head_reopen` and the `judge-door` change are NOT in the cloud and the `judge-door` function is not redeployed; no screen reaches them, so nothing changes for anyone. Nothing in this release depends on it.

Left out on purpose: claim approval (PR 738) and Codex PRs 740 to 743.

---

## Multi-device judging: head-judge reopen · unreleased · 2026-12-21

Status: unreleased, not in the cloud. Migration `20270102100000_judging_head_reopen` is new (the judging migrations 105000 to 120000 are already in the cloud and untouched). Nothing is wired to a screen, and the `judge-door` function is not deployed yet.

Why: owner decision, 19 Dec. The head judge may reopen a sheet once every judge has scored every subject, for the recalibration conference; before that an organiser unlocks it with a logged, revocable grant.

What: `app.judge_reopen_grants`, `app.judge_event_scored` (the finish line: every live seat has submitted every subject of every unit at least once, so a reopen does not move it), organiser doors `judge_grant_head_reopen` / `judge_revoke_head_reopen`, phone door `judge_door_reopen_seat` (service role only) and a `reopen` action in `judge-door`. One sheet is superseded (kept), a locked unit opens again, the judge's own answers are seeded into their draft, and one `seat.reopen` audit row names the head judge. A non-head pass and a head before the finish line get the same `grant_required`. A confirmed unit is never reopened.

Tests: pgTAP `123` (66), `041` (84 RPCs) and `050` updated; 57 handler tests. Rollback run and re-applied on a scratch Postgres 16.

Reviews: security-reviewer clean; schema-guardian clean (one observation: revoking a pass leaves its reopen grant row, harmless because a revoked pass cannot reach the door); code-reviewer five nits, all fixed (device-approval test, replay-by-another-pass test, boundary tests, a comment, the spec's grant signature).

Open: PC checks (`npm run db:test`, e2e), then the cloud push of this migration on the owner's word.

---

## Release 5.13.3 (Menglait), patch · 2026-12-22

Carries PR 737 only. The first Pocket Pay sandbox checkout failed because Pocket's hosted payment page is on `payv2.threeg.asia`, not the API host: the adapter and the Billing screen's redirect check now accept that one exact host (https, trailing slash, lookalikes refused). A patch: no new capability, no migration. Edge Functions `billing-checkout`, `billing-callback`, `billing-refund` and `billing-reconcile` are redeployed from the same code. Reviews: security-reviewer, no findings. The production payment page host is not yet confirmed; if it differs, live checkout fails closed.

---

## Release 5.13.2 (Menglait), patch · 2026-12-21

Carries PRs 726 to 734 from `dev`. Nothing here is a new capability anyone can use yet, so a patch:

- **Billing, Pocket Pay (PRs 732, 734):** the Pocket Pay adapter, the hidden sandbox page at `#/billing-test` (linked from nowhere; checkout is still refused by the database unless the organisation is in `billing_config.test_orgs`), and branded receipt, failed-payment and Annual-reminder emails on the shared email frame. No plan or price is switched on. Runbook: `docs/runbooks/billing.md`.
- **Seduh ID claim-link fix (PR 733):** a claim link can no longer be taken over by the organisation that issued it; migration `seduh_claim_claimant_binding`.
- **Results-only hosting (PRs 726 to 731):** the database part, the entry validation and the printed sheet, with the admin review list door. Not routed to organisers yet.

Migrations in this release, all already in the cloud project (checked against the cloud list 2026-12-21): `results_only_hosting`, `admin_list_results_only`, `seduh_claim_claimant_binding`. Edge Functions `billing-checkout`, `billing-callback`, `billing-refund` and `billing-reconcile` are deployed from `dev`; `billing-reconcile` needs a redeploy for the new email layout. Reviews: security-reviewer on PRs 732 and 734, no blocking findings.

---

## Results-only hosting, phase 1 · unreleased · 2026-12-20

Status: unreleased. No version bump; the owner decides the release. Not final: the clean-DB e2e run (§11) is outstanding, see Open below. Phase 2 (screens and the admin review panel) is in flight on `claude/results-only-phase2`.

Why: an organiser who ran a competition elsewhere wants the final placings on the public archive, with no roster, scoring or live surface. The placings are the organiser's word, so they are labelled **Organiser-reported** and never mixed with scored-live ("Verified") results. Brief: `docs/specs/RESULTS-ONLY-HOSTING-BRIEF.md` (owner-approved 2026-12-20).

What shipped, all merged into `dev` except the last item:

- **PR 726, docs:** the brief and the Codex prompt.
- **PR 727 (Codex):** `src/formats/results-only/` (placings validation with ties and gaps kept, CSV parsing, payload, fixed wording, entry screen with 360px day and night previews). An Organiser-reported label on the archive row (`src/marketing/resultsScreen.js`). Not yet routed or connected to the database.
- **PR 728, database:** `supabase/migrations/20261230100000_results_only_hosting.sql` (with a rollback block). Table `results_only_submissions`: members read their own organisation's rows, nobody writes it directly, and it keeps the event details as submitted. Doors: `submit_results_only`, `my_results_only_submissions`, `admin_review_results_only` (platform-admin gate, audited; takes the `submitted_at` the admin opened and refuses `submission_changed` if the row changed since). Guard trigger on `public_results`: a results-only event publishes only through the doors. The archive tick skips results-only events. Plan key `results_only_hosting` (free, unenforced). Names are always published; the organiser ticks a consent sentence, stored with who and when. Trust is per organisation: the first upload goes to the owner, and an organisation with one human-approved submission auto-publishes later ones. A rejection is not sticky. No notes on a results-only row in phase 1. Small edits outside `supabase/`, forced by existing contract tests: `src/admin/planFormat.js`, `src/admin/adminErrors*.js`.
- **This branch, unmerged:** the printed results sheet (`src/marketing/resultsSheet.js`) prints an Organiser-reported sheet: a placings table (place, competitor, team, country), the kicker "Seduh Score · Organiser-reported results", and a note that placings were not scored on Seduh Score. Tests in `resultsSheet.test.js`. Phase 2 Codex prompt: `docs/specs/RESULTS-ONLY-HOSTING-CODEX-PROMPT-P2.md`.
- **Docs (this entry):** `STATUS.md`, the root `CLAUDE.md` map and format link, `CONVENTIONS.md` ("Results-only hosting"), `docs/backlog/results-only.md`.

Cloud: the migration was applied 2026-12-20 (owner report) as version `20261220040012`. The file name carries `20261230100000`. Do not rename the file (a pushed migration is never edited); confirm the cloud list shows the version above.

Files touched (this entry, on `claude/results-only-phase2`): `src/marketing/resultsSheet.js`, `src/marketing/resultsSheet.test.js`, `docs/specs/RESULTS-ONLY-HOSTING-CODEX-PROMPT-P2.md`, `CHANGELOG.md`, `STATUS.md`, `CLAUDE.md`, `CONVENTIONS.md`, `docs/backlog/results-only.md`, `docs/backlog/README.md`. From PR 726 to 728: `docs/specs/RESULTS-ONLY-HOSTING-*.md`, `src/formats/results-only/*`, `src/marketing/resultsScreen.js`, `supabase/migrations/20261230100000_results_only_hosting.sql`, `supabase/tests/120_results_only_hosting.sql` plus matrix entries in `037`, `040`, `041`, `050`, `052`, `056`, `069`, `src/admin/planFormat.js`, `src/admin/adminErrors*.js` (and `adminErrors.test.js`).

Decisions (the reasoning is in the migration header): trust is per organisation and "approved once", so a rejected submission can be resubmitted unchanged once the organisation has one human approval; an organiser may resubmit once their approved result has been unpublished. The `payload.format` and `payload.source` labels are written by the database only for a results-only event. `publish_event_results` accepts any payload for an ordinary event, so readers must key on the event's format, never on `payload.format` (CONVENTIONS).

**Reviews** — `schema-guardian`: nothing blocking. `security-reviewer`, round 1: two real bugs, both fixed. The archive tick would stub an unreviewed results-only event after 24 hours; a placing with no `place` key was accepted. A fresh-context re-check (independent of the authors, gate findings): no blocking items; three nits, all fixed (approve could publish resubmitted content; a weaker text cleaner; an approved result unpublished by the organiser could not be resubmitted). The fix diff was checked again: clean. No reviewer has run on this branch's `resultsSheet.js` change; the owed reviews are `code-reviewer`, `test-auditor` and a 360px `ui-accessibility-reviewer` pass on the printed sheet. Local check on 2026-12-20: `vitest` on `resultsSheet.test.js` and `src/formats/results-only/`, 6 files, 101 tests, all pass.

Open:

- **Clean-DB e2e (DoD §11, not yet run):** the local run under the DB lock had one failure, `admin-console-seduh-id.spec.js:90` (merge-candidate order). The shared local DB held 17 leftover candidates; the same test fails on plain `dev` in that database. An earlier run on a clean DB passed all 246. A clean-DB run before any later merge settles it.
- **Phase 2:** the organiser entry route and results-only event home; the admin review screen (needs a new `admin_list_results_only` door, not built); a line in the words file for the hint code `event_invalid` (bad date or over-long event field), which falls back to a generic message until then.
- **Phase 3:** Seduh ID claim links and badge.
- **D-A4 amendment:** the owner approved the owner's review of a first upload showing names and placings. Record it in `src/admin/CLAUDE.md` when the admin panel lands.
- **Brief:** `docs/specs/RESULTS-ONLY-HOSTING-BRIEF.md` line 31 still shows the old 3-argument `submit_results_only` signature.

---

## Behind the Seduh brought up to 5.13.0, README current · no version change · 2026-12-19

Status: released as 5.13.1 (patch, because an `.html` file changed).

`/bts/` stopped at v5.4.0. Four new Menglait chapters, newest first: "Seduh ID on the operator side, and a nudge to claim" (5.10.0 to 5.13.0), "Results sheets for BTC, and one pipeline for every format" (5.7.0 to 5.12.0), "A front door for organisers: requests, prices and billing" (5.8.0 to 5.11.0) and "Your name, logo and sponsors on the screens" (5.5.0 to 5.6.0). Scoreboard v5.13.0, 107 log entries, 6 Menglait chapters. Billing is shown as not live (a test checkout only); the judging groundwork is left out (no screen). README: current release v5.13.0, route and surface rows for `/start/` and branding, and the Edge Function line.

No package bump: a PR into `dev` has no version gate. The release PR that carries it needs a patch (5.13.1), because an `.html` file changed. Reviews: `btsPage.test.js` (25) and `check:docs`; copy only.

---

## Admin World: Seduh ID claim rate per organisation · 5.13.0 · 2026-12-19

Status: released in 5.13.0 (with PRs 718 to 722; the judging groundwork is not wired to any screen). Migration `20261229100000_admin_seduh_claim_rates` applied to the cloud 2026-12-19 and checked (admin-only, anon refused). The three judging migrations and the judge-door function stay off the cloud. Minor bump: the operator gains a view.

The Seduh ID screen has a new fold, "Claim rate by organisation": for each organisation, how many of its people linked to a Seduh ID have claimed it and how many have not, with the percentage, most unclaimed first, and a total line. Numbers only: the database function `admin_seduh_claim_rates()` returns the organisation (its own name, as every admin list does) and two counts, never a person, number, handle, phone or event. A person is counted once per organisation (and in each organisation they appear in); an identity whose account was closed counts as unclaimed again; opted-out and merged identities are not counted. Gate, STABLE, no audit row, like the other admin reads. This is the shared function the organiser-side claim nudge work can rely on for the platform view.

Tests: pgTAP `119` (gate, shape, counts, once per organisation, closed account, opted-out, no names, no audit row); `050` list updated; vitest `claimRates.test.js`; the adversarial list gains the function.

---

## Seduh ID claim nudge, organiser side · 2026-12-19

People screen: one line with the claim rate ("1 of 3 with a Seduh ID has claimed it") and a tick box "Show only people who have not claimed". Registration thank-you screen and email: one line about claiming a free Seduh ID after the event (18+, you choose what is shown, nothing shared with third parties; no link, since the identity does not exist until a result is reviewed). No migration. The Admin World per-organisation claim rate is a separate PC thread. Reviews: not run in the cloud session (UI at 360px and e2e to be run on the PC before merge).

## BTC quarter-final placings · 5.12.0 · 2026-12-18

Published results and printed sheets now rank teams in 5th to 8th by their own quarter-final score, highest first. Equal scores share a place.

## T-ID2.C3 — Story card download test · 2026-12-18

`seduh-profile-page-live.spec.js` now gives Chromium a private temporary download folder and checks both 1080 × 1920 PNGs before comparing their bytes. A browser fixture reproduced cancellation with an unwritable download folder and passed 10/10 after the change. The Windows trigger remains unconfirmed. Live e2e verification is pending because Docker ran out of space starting Supabase.

**Reviews** — `code-reviewer` and `test-auditor` found no issues.

## Admin World W8: Seduh ID in the decision list, and search by Seduh number · 5.12.0 · 2026-12-18

Status: merged to `dev` (#708). Migration `20261228100000_admin_world_w8` is in the cloud (applied 2026-12-18, cloud version `20261218044106`; grants checked: authenticated only). Minor bump: the operator gains two capabilities.

The overview's "Needs your decision" list now shows three Seduh ID lines: possible duplicates (with how many are strong), open privacy requests (with when the oldest 30-day clock ends) and disputed results (with how long the oldest has waited). Each is a count and a date, never a name, and its button opens the Seduh ID screen. The top-bar search also takes a Seduh number (digits, Enter only): it opens that person only while they have an open item; any other number gets the same "No open item" answer as one that does not exist, so the box cannot be used to find out who has a Seduh ID (D-A4 as amended 2026-12-16). Both reads are STABLE, behind `app.require_platform_admin()`, and write no audit row. Admin World (W1 to W8) is now complete; the Approve button stays hidden and account merge stays owner SQL.

Reviews: `security-reviewer` clean (one cosmetic nit left, a redundant null test). `code-reviewer` found two issues, both fixed: the 30-day count was rolling 24-hour blocks instead of Brunei days, and a number matching an organisation's name could not be looked up. `ui-accessibility-reviewer` clean on a static read; the 360px, wide-screen and screen-reader pass is still owed on a device.

Tests: pgTAP `117` (gate for both reads, counts, keys pinned, no name or phone, number found only for an open item, no audit row); `050` list updated; vitest for the readers, rows and search; adversarial list gains `admin_identity_find_number`.

---

## Test and record fixes: pgTAP 096 solo cases, Country history PENDING guard · no version change · 2026-12-17

Status: PR into `dev`. Tests and docs only; no migration, no app code.

- **pgTAP `096` plays the solo round (bye style) against the preview.** The shared fixture gains 18 solo cases (odd sizes 3 to 40, with and without the 3rd place match, three with elimination on; the organiser sends each solo brewer through, so nobody fails). The test now plays 98 events, so it sets its own 600 s `statement_timeout` (the per-worktree database default is 120 s). Solo rounds are not counted as matches, as in the preview. **Owed:** a `npm run db:test -- supabase/tests/096_td_bracket_preview_parity.sql` run on the PC (no Docker in the cloud session); `bracketPreview.test.js` keeps the fixture, the preview and the SQL copy equal and passes.
- **Country history importer refuses a `PENDING` permission.** The checker still accepts it (to check a batch early), but `toSql` and `--write-sql` now stop. Closes the backlog item in `docs/backlog/public-site.md`.
- **STATUS.md caught up** (results pipeline, results note migration, cloud database check against the cloud list).
- **Reviews:** `test-auditor` and `code-reviewer` not run in this session.

## Throwdown: confirming the Final ends the event · 5.11.1 · 2026-12-17

Patch (database only, no screen change). Confirming the Final now ends the event (`ended_at`), so results auto-publish as for the other formats. Migration `20261227100000_td_final_ends_event` is in the cloud; pgTAP `116`. Shipped from PR #704. Open: what an organiser can do after the Final (reopen to correct a result, or stay ended) is the owner's call.

## Billing and test checkout · 5.11.0 · 2026-12-16

Minor for organiser Billing, printable receipts and console payment controls. Phase 3a uses the fake adapter only. Orders use server prices, verified status, single-use founding codes and sequential receipts. The existing USD estimate is display only. Manual payments stay available. No live provider, auto-renewals or plan flips. Added pgTAP 115, matrix checks, a reservation race, Vitest coverage and mobile Playwright flows. Security and independent money review required before merge. See [Billing](docs/runbooks/billing.md).

## USD estimate beside BND prices on /pricing/ · 5.11.0 · 2026-12-16

Status: released to `main` in 5.11.0 (PR #700 into `dev`). No migration. Owner ask: an "about USD X" estimate for estimating only; charges stay in BND.

New same-origin Worker route `/api/fx` (`worker/fxRoute.js`, in `run_worker_first`) reads the free keyless open.er-api.com BND rate, checks it is sane, caches it a day at the edge, and answers 503 on any failure. `src/marketing/fxEstimate.js` and the pricing screen fill "about USD N" under each BND price and the founding rate; on any failure nothing shows. CSP unchanged (the browser only calls its own origin). Reviews: only the unit tests so far; code-reviewer and module-boundary-checker owed.

## Admin Seduh ID page made readable, and the Requests badge · 5.10.1 · 2026-12-16

Status: released to `main` with 5.10.0. No migration; presentation only.

The owner found the Seduh ID page hard to read and "Requests0" broken. The page now leads with what needs a decision (most urgent first), draws only sections that have something in them, shows two summary cards in place of the wall of numbers, and keeps podiums and the full counts in folds. The Requests badge is hidden at zero and spaced otherwise.

Reviews: `code-reviewer` and `ui-accessibility-reviewer` both found one Important issue, a `hidden` block still drawn after a failed refresh (the class sets `display`); fixed. Nits fixed: typed values lost on a redraw, a queue error hidden in a closed fold, a stale figure, dead CSS, the fold reopening. `test-auditor` found four Important test gaps; closed. The module boundary (only `core` and `admin` imported) was checked by `code-reviewer`; `module-boundary-checker` was not run separately. Not checked: dark surface contrast and a screen reader pass.

---

## Admin World W7: Seduh ID operator screens · 5.10.0 · 2026-12-16

Status: released to `main` in 5.10.1 (PR #697 into `dev`). Migration `20261225100000_admin_seduh_id_operator` is in the cloud. Minor bump: the platform operator gains new console screens. W8 and polish stay paused.

Until now the operator worked Seduh ID merges, "different people" decisions, unlinks, dispute decisions and privacy requests by owner SQL. They are now at `/admin/#/seduh-id`: merge candidates, "different people", unlink, a dispute decision and a privacy request log. Each action is one transaction with its own audit row. The owner amended D-A4 on 2026-12-16 ("names on open items only"): the console names people only on open items (merge candidates, open privacy requests, pending disputes). Everything else stays metadata. Still owner SQL: merging two claimed accounts, and requests from people who never claimed an account. Not built: an Export register and people search. The Privacy page wording changed (dated 16 December 2026); the owner should read it before the PR merges.

Reviews: `code-reviewer` found two Important issues, a re-entry bug and a dropped second action; both fixed. A later nit (a reread race) fixed. `security-reviewer` found two Important issues: a "link is wrong" record written while the link stayed, and a false statement on the Privacy page; both fixed. Nits fixed: dispute on a closed account, the erasure/claim race, an unmergeable pair, wording. `schema-guardian` found one Important issue, a stale test, fixed; a nit (silent opt-out) fixed. `test-auditor` found three Important test gaps; closed with added assertions. `ui-accessibility-reviewer` and `module-boundary-checker`: no Important findings.

Checks: `npm run db:test` 118 files, 7478 pass. Unit tests 8796 pass. Full local Playwright 241 passed on the final code.

Open: (1) candidate matching is quadratic and could time out somewhere in the high hundreds of active identities; the cloud count is not checked. (2) Nit: duplicate plural and format-name helpers in `src/admin`. (3) Owner: read the Privacy page wording. (4) Still owed: the phone, wide-screen and screen-reader checks from 5.0.0.

---

## Standard results pipeline: shared placing rule and card kit · 5.9.0 · 2026-12-15

Status: merged into `dev` (#694), released as 5.9.0 (release PR into `main`). A minor: Throwdown and Cup Taster test events gain a sheet preview. No migration, no database change.

The knockout placing rule was written twice (Throwdown and BTC `resultsPublishing.js`) and the three Public results cards repeated the same feedback region, sheet link and preview code. Both are now in `core/`: `knockoutPlacing.js` (`placeTiers`: tiers best first, a tie shares a place and leaves a gap) and `publishCardKit.js` (the live status region, the sheet link, and the TEST DATA preview of the printable sheet). Who sits in which tier stays with each format's own bracket code; the server stays the only authority on results. Published numbers are unchanged for both formats. BTC keeps its fixed places (1 to 4, quarter-final losers share 5th) even when there is no 3rd place match.

New for organisers: a Throwdown or Cup Taster TEST event now offers "Preview the results sheet" (marked TEST DATA, nothing stored on the server), as BTC already did, and a published Throwdown event links its printable sheet. The publish and unpublish state machine itself is still per format (each has its own scope choice and note); lifting it is left for Liga Seduh's card. **Not changed:** Throwdown's Final still does not set the event's end date, so auto-publish never fires (owner decision pending; separate thread).

Reviews: `module-boundary-checker` clean (nit: `placeTiers` could reuse `positionsInOrder`, left as is). `code-reviewer` found one real bug, BTC's places were numbered by position, so with no 3rd place match the quarter-final losers published as 3rd; fixed with a pinned test. `test-auditor` found no test pressed Cup Taster's preview button; added. Local e2e still owed before the PR is merged.

---

## One Request access button in every header · 5.9.0 · 2026-12-15

Status: merged into `dev` (#693), released inside 5.9.0. No migration.

The homepage header's button was the chamfered big-button shape in sentence case, while every other public page's header used the small shared button (3px radius, small caps). By the Hybrid rule in `tokens/base.css` the chamfer is for BIG primary buttons only (the hero and closing band), so the homepage nav (desktop and mobile menu) now uses the shared `.public-header-action` button. Computed style is identical on the homepage and the Tour at 360px and 1280px.

Reviews: unit tests pin both nav buttons as not bevelled and the hero button as bevelled.

---

## Release 5.8.2: homepage and footer point to /start/ (patch) · 2026-12-15

Status: released as 5.8.2 (#691, release PR into `main`). No migration.

"Start free — no account" (hero and closing band) and the top-right "Start free" went to `/app/#/events`, which only signs people in, while organisations are invite-only. Now all of them say "Request access" and go to `/start/`, and every public footer has the same link. The per-format rows still open the console for people who already have a login. The free Community tier is still described on the pricing page. Also fixed the 5.8.0 entry below (it still said end-to-end checks and reviews were open).

Reviews: unit tests for the hero, band, both nav buttons and the footer.

---

## 5.8.1 · Outside organisation plan checks · 2026-12-14

Patch because no new paid capability is usable until the owner flips its key. Analytics moves to Per-event on the pricing page and in the catalogue.
Only a missing catalogue entry lets registration proceed after a lookup failure.
Registration checks creation and reopening while existing forms keep taking submissions. Plan refusals link
to pricing. No switches changed. The report and analytics still need agreed server checks. Security review and
the existing-form rollout decision are pending. Coverage in pgTAP 052/113, Vitest and the 360px registration
Playwright test. See the [Plans runbook](docs/runbooks/admin-console.md#phase-2-plan-switches-for-outside-organisations).

## 5.8.0 · Organiser access requests · 2026-12-13

Minor for verified requests, owner decisions, password setup and a first-event checklist. Keeps provisioning invite-only and starts each organisation on Community. The welcome link lasts one hour. The gateway checks JWTs, and only verified Turnstile attempts count against email limits. Reject cleans up unused request logins. Added handler tests, pgTAP 112 and Playwright onboarding coverage. CI passed fresh migrations and pgTAP. Verification: Playwright e2e 239/239 on the PC; security-reviewer ran two passes (no blocking findings; the nits were fixed); the live `/start/` end-to-end test passed on 14 Dec (request, approve, new organisation, test removed afterwards). See [owner rollout](docs/runbooks/provisioning-and-deploy.md).

---

## Release 5.7.0: BTC results sheet and public results card (minor) · 2026-12-13

The BTC event dashboard has a "Public results" card: Publish, Update and Unpublish to the archive (podium and full standings, built by `formats/btc/resultsPublishing.js` from the same reads the screens use; the podium is `derivePodium`, the order below it is the database's seed order, nothing is re-ranked), and a link to the printable sheet. The sheet (`marketing/resultsSheet.js`) has BTC columns (team, country, points, combined preliminary time, reached). A test event cannot be published, so its card offers a Preview in a new tab, built from the event's own data and marked TEST DATA (banner and watermark; handed over through localStorage, nothing stored on the server; it carries no organiser logo or sponsors, because the database stamps those at publish). No migration. A BTC publish creates no Seduh ID (the feed matches names against person entries; teams have none). Reviews: not yet run. Owed: 360px and print check, owner's look.

---

## BTC Score match: sticky strip and unscored highlight · no version change yet · 2026-12-13

Status: PR open into `dev`.

With 15 to 20 cups the event bar scrolled away, so scorers had to scroll up to change match. Score match now has a slim strip that stays under the top bar: "‹ Matches" (back to the match list; "‹ Bracket" for a knockout match), "N of M scored", a progress bar and "Next: cup N" (jumps to the first cup without a score; hidden when none are left). Each cup is marked in words and a stripe, "Not scored" (amber tint) or "Scored" (quiet). A focused cup is kept clear of the header and strip (the strip's real height is measured). Screen only; no scoring or database change.

Reviews: ui-accessibility-reviewer: one Important (focus could land under the strip), fixed by measuring the strip; two nits left (no live region for the count, glyph read aloud). code-reviewer clean. Playwright e2e not run (no local database in this cloud session).

---

## Release 5.6.0: sponsor logos, and the organiser's logo and sponsors on the printed sheet (minor) · 2026-12-13

BR-F2 (#671) and BR-F3 (#673). Cloud, done before the merge on the owner's word: migrations `20261220100000_event_sponsors` and `20261221100000_results_branding_stamp` (function bodies, grants, policies and constraints compared equal to a fresh local database) and `branding-promote` version 2. The new key `audience_branding_plus` is unenforced, so every organisation can add sponsors until the owner switches it on. A result published before this release carries no logo or sponsors until it is republished.

---

## Organiser logo and sponsors on the printed results sheet (BR-F3) · no version change yet · 2026-12-12

Status: released in 5.6.0 (the release entry above); migration in the cloud.

The printed results sheet now shows the organiser's logo above the title and every sponsor's logo in a footer ("Our sponsors", each on a white plate, a logo that fails shows the sponsor's name). A published result is a frozen copy and the audience door answers nothing once an event's window is over, so the database stamps `org_logo_url`, `org_logo_alt` and `org_sponsors` into the payload at publish time, under the same plan rules as the door (the logo needs `audience_branding`, sponsors `audience_branding_plus`); a publisher cannot plant them (stripped and rebuilt, like `org_name`), a republish refreshes them, and a row published before this has none until it is republished. The sweep now keeps a logo a published result still shows. The sheet draws only addresses in the bucket's own form.

Reviews: security-reviewer clean (the org and event pairing is checked by an earlier trigger, so a stamp never reads another organisation). schema-guardian clean. code-reviewer: two nits, one fixed (sponsors no longer depend on the organiser name length), one left (a logo that loads late can shift the sheet by up to 4rem). ui-accessibility-reviewer: no Important; one nit fixed (the logo is silent when the organiser's name is printed beside it). Test-auditor: see the PR.

---

## Sponsor logos for events: Branding+ (BR-F2) · no version change yet · 2026-12-12

Status: released in 5.6.0 (the release entry above); migration in the cloud.

An event can now list up to 12 sponsors, each a name and a logo. A new Sponsors section (every format) lets the organiser add a sponsor (the permission tick is required for every new logo), reorder, remove, remove all, and copy another event's list (a second tick, "these still allow it"). The key `audience_branding_plus` (Annual, unenforced until the owner flips it) gates adding and saving; clearing is always allowed. Every listed sponsor's logo is shown: a sponsors page in the projector's idle loop and a strip on the splash, each logo on a white plate, a logo that fails shows the name; phones show nothing. The anonymous door answers `sponsors` (name and logo address only, never who ticked). Not built: sponsors and the organiser logo on the printed results sheet (the published payload is frozen at publish time, so this needs a change to what publish stamps).

Reviews: security-reviewer clean. schema-guardian: nits, fixed (two saves of one event now take an advisory lock; the rollback note names the grant row). code-reviewer: one Important (a copy landing while a logo uploads could pass 12 on screen), fixed with a re-check and a test, plus a duplicated constant, fixed. ui-accessibility-reviewer: three Important (focus lost when a move reached the end, labels not in the accessible name, inputs under 44px), fixed, plus the missing styles and a remembered file choice; one Nit left (a 12-logo render at 360px is unchecked by eye). test-auditor: one Important (the kept-tick test used the same person twice), fixed with a second member, plus size-rule and closed-window tests. module-boundary-checker clean.

---

## Behind the Seduh brought up to 5.4.0, README current · no version change · 2026-12-11

Status: PR open into `dev`; rides Release 5.4.0 (it is only live once a release reaches `main`).

`/bts/` stopped at 5.0.0 on the scoreboard and at 4.37.0 in the Kiarong cycle. Two new chapters: Kiarong, "Rehearsal data, a solo round, tours and a fairer cut" (4.38.0 to 4.43.0, seven entries), and Menglait, "Open the doors: registration, a softer look and night mode" (5.1.0 to 5.4.0, six entries). Scoreboard v5.4.0, 91 log entries; the rail says 12 Kiarong and 2 Menglait chapters. Only built features are named: the branding groundwork (BR-B1, BR-B2, BR-C1, no screen yet) and the profile photo limit trigger are left out on purpose. The README's "Current release" line said v4.41.0 "Kiarong"; it now says v5.4.0 "Menglait", and the surfaces table, routes and Edge Function list were refreshed (six functions).

No package version change: a PR into `dev` has no version gate, and the 5.4.0 release PR carries the bump. If 5.4.0 merges first, this needs a patch (5.4.1) and the scoreboard changed to match. The "Rename a registration" entry depends on migration `20261218100000`, which is in the cloud (confirmed 2026-12-11).

Reviews: `btsPage.test.js` (25) and `check:docs`. Copy only; no reviewer run.

---

## Rename a registration (fixes a team-name clash) · 2026-12-11

Status: PR open into `dev`; not released. Migration `20261218100000_registration_rename` is NOT yet in the cloud.

A BTC registration whose team name clashed with a team already on the roster was refused at seeding, with no way to fix it. The Registrations list now has a Rename button on every registration not yet on the roster (inline form, works at 360px). It calls the new organiser-only `rename_registration` (team name for BTC, person's name for other formats); a name already used by a team or another registration in the event is refused (`registration_name_taken`, case-insensitive), as is one already on the roster. Matrix 041 and pgTAP `105` extended.

Reviews: security-reviewer (read only, Docker unavailable): clean. code-reviewer: one nit (typed name lost after a refusal), fixed. pgTAP and e2e not run here; the PC runs them before merge.

---

## Branding: one-tap accent colours (BR-F1 follow-up) · 2026-12-12

Status: PR open into `dev`; not released. No migration, nothing to deploy.

The owner pressed the colour square on the Branding screen on live 5.5.0 and nothing happened: it is the browser's own `<input type=color>`, which does not open on every browser or device. Eight suggested colours (teal, blue, violet, pink, red, orange, amber, green) are now buttons beside it (`aria-pressed`, 44px, named in words), and the hex code stays typeable; what the screens actually use is still decided by `brandColor.js`. Reviews: ui-accessibility-reviewer: 2 important (the swatch edge was under 3:1 on the card, so it uses the form-control border token; forced-colors would have turned the eight swatches into identical empty boxes, so they keep their colour with `forced-color-adjust: none`), 2 nits (pressed outline equals the focus ring; the preset hexes live in JS, as data), 1 pre-existing (the visible field label is aria-hidden for every `labeledField`). Not independently re-checked.

## Organiser branding: banners on the audience screens, and the logo address fix (BR-F1, part 3) · 2026-12-12

Status: PR open into `dev`; not released. No migration, nothing to deploy.

**A gap found and closed.** The public door answers a logo or banner as a RELATIVE address inside the `branding` bucket (it knows no host), and nothing on the audience screens resolved it, so an organiser's logo could not show on any live screen either. `resolveBrandAddress` (core/brandDoor.js) puts the Supabase address in front of exactly that shape (our bucket, an organisation folder, a content-hash name, PNG/JPEG/WebP) and passes anything else through for the brand cleaner to drop; the logo and the banners now arrive as full addresses.

**Banners.** The brand now carries the event's banners (`banners: { landscapeUrl, portraitUrl, alt }`, only when there is one; a banner never makes a brand by itself, so an event whose organisation has no name or logo set shows no banner). Splash: the banner full-bleed behind the content under a 90% canvas scrim (no text straight on a picture), the glow hidden over it, the credit on its own solid backing, a wide screen takes the landscape banner and a tall one the portrait one (re-picked on resize), a picture that fails removes itself. Projector: the banner is one more page of an IDLE loop (`createStagePageLoop` takes `banner`, handed to each screen as `context.banner` by `createStageDisplay`), so it is never over a live heat or match, rotates with the "up next" and standings pages, restarts the loop when a banner arrives or goes, and a picture that fails is dropped from the rotation. The phone shows no banner (D-BR4).

Reviews: ui-accessibility-reviewer: 2 important (the splash glow painted above the scrim and took the subline under 4.5:1 on a light picture; a banner that failed to load left a blank page in the projector rotation), 2 nits (a stale error handler could remove a newer banner; the shape was picked once): all fixed. code-reviewer: no important, 3 nits (the blank page again, the shape picked once, a comment run together): fixed. module-boundary-checker: clean. Left as is: the projector picks the shape at each (re)start of the loop, not on every page turn; the splash scrim is strong (90%) so a banner is a dim backdrop, a design choice to tune by eye. Playwright `event-banners-splash-live.spec.js` (real function, real door).

## Organiser branding: event banners (BR-F1, part 2) · 2026-12-12

Status: PR open into `dev`; not released. No migration, nothing to deploy (the writers and `branding-promote` were already in the cloud).

Every event has a **Banners** section in its event bar (`#/events/:id/banners`, for every format): a wide 16:9 and a tall 9:16 banner, a choice of which part of the picture to keep (left, middle, right, or top, middle, bottom: buttons, not a drag, so it works from the keyboard), a preview at the real shape, an optional description for screen readers, and "Remove both banners" behind a confirm. A picture is cropped and shrunk in the browser (at most 1920 by 1080 or 1080 by 1920, 600 KB, WebP or JPEG), published by `branding-promote` with the event's id, and only then are the paths saved with `event_set_banner`. Any organiser of the event may do it (the logo stays the owner's). A closed event or a plan without branding is refused in words. The banners are not drawn on the audience screens yet (splash and projector idle screen are the next part).

Reviews: ui-accessibility-reviewer: 2 important (a keyboard user thrown to the bottom of the form after every pick or crop; found with the other) and 2 nits (an empty "Keep this part" label, "No file chosen" beside a picked picture: second left as is), code-reviewer: 1 important (one shared pick counter across both banners could refuse Save for good; now one per shape, with a test) and 2 nits (wrong words for a refused upload on a closed event, a stale progress line). Playwright `event-banners-live.spec.js` crops, publishes, serves and removes against the real function. Fixed: 2 important and 1 nit; the rest were judged not to matter.

## Organiser branding: the Branding screen (BR-F1, part 1) · 2026-12-12

Status: PR open into `dev`; not released. No migration, nothing to deploy. Nothing shows on the audience screens yet beyond what the public door already returns.

`#/branding` (owners; a "Branding" link beside "Team logins"): display name, one accent colour, a logo, a live preview of the projector band and the phone, and "Remove all branding" behind a confirm. The logo is shrunk in the browser (512 by 512, 500 KB, PNG or WebP so transparency stays), put in the private holding area, published by `branding-promote`, and only then is its path saved with `org_set_branding`. The preview shows the colour the system will actually use and says when it moved. A plan without branding sees the screen with saving off. The event banners (on each event's own screen) are the next part; sponsor logos are not in the database yet.

Reviews: ui-accessibility-reviewer found three real problems (four inputs without a name, the save confirmation neither announced nor focused, a 20px file button) and two nits, all fixed; code-reviewer found two real races (edits during a save lost, a late logo pick left as hidden state), one screen writing after being left and a misleading failed-reload message, all fixed with tests. Playwright: `branding-screen-live.spec.js` (real function, real image).

## Organiser branding: the publish check (BR-C1) · 2026-12-11

Status: merged into `dev` (#660); not released. Migration `20261219100000_branding_can_promote` and the `branding-promote` Edge Function are in the cloud (2026-12-11, owner: "merge and deploy"; deployed code matches the merged files, an unauthenticated call is refused, no live upload tried).

## The function is the only way an upload becomes public: it asks `branding_can_promote`, downloads the file once, and accepts only one still PNG, JPEG or WebP with nothing appended (logo 500 KB and 512 by 512; banners 600 KB, 16:9 or 9:16), then writes the same bytes under their SHA-256. At most 100 stored images per organisation; each publish also removes what `branding_orphans` lists. No screen calls it yet (BR-F1).

## Profile photo limit closed at the database · 2026-12-11

Status: PR open into `dev`; not released. Migration `20261217100000_seduh_avatars_limit_trigger` is NOT yet in the cloud.

The 5-objects-per-folder rule of `seduh-avatars` lived only in the INSERT policy, which parallel uploads and the Storage API's superuser writes can skip. Added a `BEFORE INSERT` trigger on `storage.objects` for that bucket with a per-folder advisory lock, the same shape as BR-B2's `branding_incoming_limit`. pgTAP `108`. Impact was storage abuse only.

Reviews: security-reviewer (read only, Docker unavailable): no blocking findings; two nits, both taken (skip the lock for names the policy refuses; INSERT-only noted in the header). pgTAP not run locally, left to CI.

---

## Organiser branding: image storage (BR-B2) · 2026-12-11

Status: merged into `dev` (#658); not released. Migration `20261216100000_branding_storage` is in the cloud (2026-12-11).

Two Storage buckets: `branding-incoming` (private, insert-only for members of an entitled organisation, 10 files waiting at most) and `branding` (public, written only by the service role). `public.branding_orphans` lists what nothing refers to, for the BR-C1 promote function to delete through the Storage API. Owner, 2026-12-11: no SVG, logo limit 500 KB (to be checked by the BR-C1 function; the buckets cap every image at 600 KB for banners), one accent per organisation. Uploads are server-checked before publishing (owner confirmed).

## Organiser branding: the database door (BR-B1) · 2026-12-10

Status: merged into `dev` (#655); not released. Migration `20261215100000_audience_branding_door` is in the cloud (2026-12-10).

Two tenant tables (`org_branding`: display name, accent, logo path, owner writes; `event_branding`: two banner paths, any member writes), four writer functions and the anonymous `public_event_branding` door the audience screens have asked since BR-E1. No screen changes until someone sets a brand, and there is no screen to set one yet (BR-F1). The `audience_branding` key stays unenforced; the owner flips it in the admin console. A grant on one event is enough to set the organisation kit; banners alone do not change the name on screen; clearing never needs the plan; a closed Per-event window refuses banner writes and the door. Logo and banner addresses are relative and the client drops them until BR-B2.

Reviews: security-reviewer pass (one nit, invisible-only name, fixed); schema-guardian pass (two nits: org_id index added, clearing deletes the row now noted for later columns); code-reviewer 0 Important, four nits (three test gaps and banner-only name), all fixed. pgTAP 106 (60 tests) and the 033/034/037/040/041/056 guards; e2e 232/232 locally.

## Registration pages in night mode · 5.3.1 · 2026-12-09

Status: live as 5.3.1 (#653, release PR into main). No migration.

A signed-in 360px night pass of the organiser registration pages found three things, all fixed: the "See who has registered" link was the browser's default blue on the night canvas (plain links on the setup and list pages now take the text colour, underlined); the tick box, fee options and date picker drew in day style (the page now sets `color-scheme` to follow the surface, dark at night, and `accent-color` to the brand accent); and the setup and list pages of a test event had no TEST strip (both now render the shared status band, D9). Reviews: measured in a browser at 360px, day and night (link colour, `color-scheme`, strip present, no sideways scroll); Playwright e2e 232/232.

## Night mode across the organiser console · 5.3.0 · 2026-12-09

Status: live as 5.3.0 (#651, release PR into main). No migration.

Night mode is no longer only on the BTC event dashboard: one switch in the console menu (a compact pill, `buildSurfaceSwitch` in `core/consoleSurface.js`, styled only in `core/consoleSurface.css`) turns every console screen night, and the choice is kept per device (`seduh.consoleSurface`). `public/theme-init.js` applies it before paint so a reload does not flash white; it skips the audience (`#/live/`) and registration (`#/register/`) links, which keep their own look, and `shell.setPageNight` clears it on any route without the console chrome. The switch reads its state from the page at each tap, so one tap always flips it even after the registration form's own switch changed it. The sign-off sheet is held to the screen width on a phone and scrolls inside itself (print unchanged).

Reviews: three code-review rounds. Round 1: two Important (audience phone view inherited night; registration Day switch did nothing), both fixed. Round 2: one Important (switch needed two taps after an outside change), fixed; switch styling partly old, fixed. Round 3: switch dot 4px short in night and sign-off sheet widening the page at 360px, both fixed and measured in a browser at 360px (dot gaps 4/4px, page 360px wide, print not clipped). Playwright e2e 232/232 on the final head.

## Registration form: stands alone, follows night mode · 5.3.0 · 2026-12-09

Status: live as 5.3.0 (#650, released with #651).

Owner feedback after live testing: the public form showed the console's side menu (Events, Events Home) and was light-only. It now mounts in the bare root (`chrome: false`, like the audience routes), so a contestant sees only the form, signed in or not; it has its own full-height canvas, a small brand header and the Night mode switch, and starts in the device's own choice (`seduh.consoleSurface`) else its colour scheme (`resolvePublicSurface` in `consoleSurface.js`). Night mode exists today only on the BTC event dashboard and the admin console; other console screens and public pages have none (not changed here).

## Competitor registration: seed to roster and CSV export · 5.2.0 · 2026-12-09

**Status: released as 5.2.0 (#648, release PR into `main`). Migration `20261214110000` applied to the cloud 2026-12-09 (cloud version 20261209002020); the cloud had no registrations, so no shared roster links. Local e2e 231/232 (one auth-server MFA collision in Throwdown; passes alone), pgTAP 7,151.**

**Seed to roster.** A READY registration (fee ticked, or none due) gets a "Seed to roster" button on the list. A person (Cup Taster, Throwdown) becomes an event entry through `registerEntry` (dedups by phone, then email); a BTC registration becomes a team with its country (`createTeam`, adopts a same-name team); then `mark_registration_on_roster` links the two, and the database refuses anything not ready. It is idempotent, so a retry after a half-finished attempt is safe. Wired in `src/registrationSeed.js` (core never names a format). A phone the roster refuses is explained in words. **CSV export.** "Download CSV" on the list: one row per registration, columns from the format's field list (BTC adds Competitor 1 to 4), status as words. Cells that a spreadsheet would run as a formula (`=`, `+`, `-`, `@`) are prefixed with an apostrophe, except a dialable phone number.

- **Invite-only:** owner decided to keep link-only (9 Dec); nothing built.
- **Review fixes (PR 648):** two BTC registrations with one team name both linked to one team: migration `20261214110000` refuses a roster entry another registration holds (`registration_roster_taken`) and adds a unique index (check for duplicate `roster_ref` before the cloud push). The CSV formula guard now sees past leading spaces, line breaks and full-width signs (in `registrationExport.js`, not the shared writer). Test events: `TEST-` file name and a TEST first column. Security-reviewer and schema-guardian ran: no security finding; pgTAP not run here.
- **Not checked here:** e2e and pgTAP (no Docker in the cloud session); the PC runs both before merge. The migration is new (`20261214110000`): push it to the cloud after merge.

## Competitor registration: the screens (phase 4) · 5.2.0 · 2026-12-08

**Status: released as 5.2.0 (#647).**

The three screens on top of the 5.1.0 backend. **Public form** `#/register/<org>/<event>` (no sign-in; Turnstile; honeypot; BTC asks for a team name and four competitors, every other format one person; thank-you page with the reference and the fee note; "send the email again"). **Organiser setup** `#/events/<id>/registration/setup` (open or closed, place limit, closing time, fee rule none/deadline/open, auto-release tick, fee note, reference prefix). **Registrations list** `#/events/<id>/registration` (status derived, never stored; fee received tick with its date; withdraw and restore; send the email again; search by reference, name or email). One engine: `core/registration{Api,FormScreen,SetupScreen,ListScreen}.js`; the formats' field lists are wired in `src/registrationFormats.js`. A Registration section was added to every format's event bar.

- **Not in this change:** the "Seed to roster" button (the list takes a `seedRegistration` hook; the formats' own roster writes are the next step, so no button shows yet), CSV export, and an "invited only" access mode (the backend has only open or closed).
- **Needs:** `VITE_TURNSTILE_SITE_KEY` at build time; without it the form says registration is not available (fails closed).
- **Reviews (PR 647):** local e2e 230/230 passed. Reviews raised eight classes, all fixed in one commit: the list counted lapsed places as taken when unpaid places are released (now `holdsPlace`, the twin of the database rule); the three screens returned a bare function where the router calls `.unmount()` (the form and its Turnstile widget kept running); a Turnstile load failure left an empty box and asked for a missing check; a failed fee tick stayed ticked and a timeout gave a generic error; the fee date used UTC (wrong before 8 am in Brunei); keyboard focus was lost after list actions and after "Send the email again" (now `withFocusPreservation` and aria-disabled); screen-reader gaps (field errors tied to their boxes with `aria-describedby`, one announced summary, a 44px fee label); shared code read BTC's `teamName` (now each field list names its `titleKey`). New e2e spec `registration-screens.spec.js`.

---

## Competitor registration: the database and the confirmation email (phases 2 and 3) · 5.1.0 · 2026-12-08

**Status: released as 5.1.0 (#644, release PR into `main`). Migration applied to the cloud 2026-12-08 (cloud version 20261208075946) and both Edge Functions (`registration-submit`, `registration-email`) deployed v1 the same day; secrets and `VITE_TURNSTILE_SITE_KEY` set by the owner. No screen yet (the public form and the organiser list are the next phases), so on its own this is groundwork; the 5.1.0 minor is for the soft pass below. Was: both import `supabase/functions/_shared/registrationEmail.js`, the repo's first shared module, so a deploy (CLI, or the MCP `deploy_edge_function` with that file listed) must include it** (both need the owner's go-ahead; the Resend key is the owner's to set). **Patch:** groundwork nobody can use yet; the screens (phase 4) make it usable and take the minor. Spec: [`docs/specs/REGISTRATION-SPEC-DRAFT.md`](docs/specs/REGISTRATION-SPEC-DRAFT.md).

- **Database (`20261213100000_competitor_registration.sql`).** Tables `registration_settings` (open or not, place limit, closing time, fee rule `none`/`deadline`/`open` with hours, fee note, reference prefix) and `event_registrations` (reference, contact and BTC members as jsonb, the organiser's fee date and note, withdrawn and on-roster stamps, email counters). Both event-scoped with the parent frozen, members read, nobody writes directly, the Per-event window lock. Status is derived by `app.registration_status`, the SQL twin of `registrationGate.js`.
- **Doors.** `public_registration_form(slug, event)` (anonymous: name, format, `is_test`, why it is closed, places left, fee rule) and `submit_registration(...)` (service role only: registrations come in through the `registration-submit` Edge Function, which checks **Cloudflare Turnstile** first, owner decision 2026-12-08): the event throttle (30 in 10 minutes) first, then required fields, email, E.164 phone, two-letter country, 18+ for everyone, BTC exactly four, a honeypot box and the consent tick, one live registration per email, the place limit (serialised on the settings row), the closing time; issues `PREFIX-XXXX-XXXX` from the read-aloud alphabet.
- **Organiser functions** (guarded by membership, the event's organisation and the window lock): `save_registration_settings` (with **auto-release unpaid places after the deadline**, owner decision 2026-12-08: a lapsed registration stops holding a place), `set_registration_fee` (date + note; null takes the tick off), `set_registration_withdrawn` (a restore must still fit the place limit and the one-email rule), `mark_registration_on_roster` (only a `ready` registration; re-pointed only when the old entry or team is gone), `registration_email_resend_begin`.
- **Edge Functions.** `registration-submit` (Turnstile, the registration, the first email) and `registration-email` (a retry, or the organiser's resend); the email words and the Resend call are shared in `supabase/functions/_shared/registrationEmail.js`. Resend, from `registrations@send.seduhscore.com`. **Secrets (owner sets them): `RESEND_API_KEY`, `TURNSTILE_SECRET_KEY`; build variable for phase 4's page: `VITE_TURNSTILE_SITE_KEY`.** The registrant's retry path needs the id and the reference, within 30 minutes, until one is actually sent (three tries); the organiser's resend runs with their own token, five in all, one a minute. The email carries the reference, the event, the organiser and the fee note and deadline (Brunei time), and nothing the registrant typed.
- **Tests.** pgTAP `105` (96: Turnstile-only door, auto-release, late tick refused when it would overbook, doors, refusals, 18+ boundary, BTC 4 and 5, place limit, restore, roster gate and re-point, throttle-before-duplicate, email retry and window), `037`, `040`, `041`, `056` updated; `registration-email/handler.test.js` (16), `registration-submit/handler.test.js` (8); `adminErrors.test.js` lists the new hints. pgTAP 109 files pass; e2e on the PC: see the PR.
- **Reviews.** `security-reviewer`: 2 Important, both fixed: (1) anyone can make the confirmation go to an address they choose, so the email now carries no registrant text (the per-client limit is the owner's call, below); (2) "already registered" could be probed for free under the throttle: the throttle now answers first. `code-reviewer`: 1 Important, fixed: a failed first send could never be retried (it now retries until marked sent); nits fixed (no-break spaces trimmed, comments). `schema-guardian`: clean, rollback run inside a transaction; 2 nits fixed (roster re-point, restore checks). `test-auditor`: the same retry gap plus 5 nits, all added. A fresh `security-reviewer` re-check of the fixes: all three hold; 2 nits (a burst could send the confirmation three times; a withdrawn registration could be re-pointed onto the roster), both fixed (retries a minute apart, withdrawn refused). Owner decisions (Turnstile, auto-release), second pass: `security-reviewer` 1 Important, fixed (a late fee tick on an auto-released registration could overbook the event or give one email two live registrations; it now gets the same checks as a restore, under the same lock); `code-reviewer` clean, 4 nits fixed (restore uses the same holds-a-place rule, comments, this entry, the form door tested as anon, its service-role grant revoked); an independent re-check of the overbooking fix: it holds, with the known limit below.
- **Known limit.** A late fee tick that starts in the same instant a registration lapses, racing a public registration for its released place, can still overbook by one (the independent re-check traced it; both requests must overlap the deadline to the millisecond). Not fixed: the fix would judge "lapsed" by the clock inside the lock; worth it if it is ever seen.
- **Owner decisions.** Decided 2026-12-08: Turnstile on the form, and the auto-release tick box (both built). Still open: "invited only" registration and participant edits (spec "Open").

---

## Soft pass: a softer PDS (colour surfaces, card edges, labels) · 5.1.0 · 2026-12-08

**Status: released as 5.1.0 (#643; a visible redesign, so the minor).** Owner decision (8 Dec): the design artifact "Competitor registration: proposed design" felt softer than the console. Comparing its CSS with the tokens showed the same palette and no thinner lines; the softness came from a near-white page with white cards, paler card and outline-button edges, sentence-case labels and tinted tags. Changes (tokens only, `DESIGN.md` "Soft pass"): paper canvas `petrol-50`, surface white, sunken `petrol-100`; card edge `petrol-300` (paper, 2.5:1 on the page, 2.7:1 on the card) and `petrol-500` (stage, 2.7:1), a deliberate step under the old 3:1 (owner OK'd 2.7 and 2.5); new `--color-field-bg` / `--field-bg`; `--btn-outline-edge` is now the input edge; `.form-field-label` is 14px semibold sentence case; `--color-chrome` paper is white. Field edges keep 3:1. **Not changed:** `.tag` (its status edge carries meaning on many pages; a separate pass if wanted). `core/brandColor.js` paper surfaces updated to match, so branded accents come out slightly lighter on paper (pins updated). `stageMuted.test.js` now holds the card edge to 2.4:1 and the input edge to 3:1. Vitest 8478 pass; the design page is `design/soft-pds/`. **Owed:** the owner's look at the live console at 360px and on the projector-adjacent paper screens, and the e2e run on the PC (screenshots may change). Reviews: code-reviewer clean, three nits (stale comments fixed; some inputs in claim.css, random-selector and bts.css do not use `--field-bg`, left as their own look); ui-accessibility-reviewer clean, every pairing computed and passing, four stale-number nits fixed; placeholder colour and a real 360px look not verified. PC e2e 230 passed, 0 failed.

---

## Release 5.0.0, Menglait: the Admin World console · 5.0.0 · 2026-12-07

**Major, and the place moves from Kiarong to Menglait** (owner decision 2026-11-26: Admin World is a relaunch of the operator's side and takes 5.0.0 and Menglait ahead of Liga Seduh). Ships stages W1 to W6 (W7, W8 and polish follow as minors). `src/core/version.js` `NAMEPLATE` is Menglait; `docs/versioning.md` has the place row; the Behind the Seduh page gets a Menglait cycle with its first chapter ("The operator's side, rebuilt"), the scoreboard on v5.0.0 and Kiarong marked Shipped. Cloud migrations `20261212100000_admin_list_audit_category` and `20261212110000_admin_list_admins` are pushed just before the merge.

---

## Admin World W6: Admins and access · 5.0.0 · 2026-12-07

**Status: PR into `dev`, not released; the migration is NOT pushed to the cloud.** New screen `#/admins` (`adminsPanel.js`, Oversight section): the platform admins (email, "You" for the caller, when the authenticator was enrolled, and "aal2 · active", "No authenticator" or "Login disabled"), then the four checks every admin action needs, with the TOTP minutes left counted from the token like the ring. Read only: adding or removing an admin stays owner SQL. Migration `20261212110000` adds `admin_list_admins()` (four fields, no id, factor id or secret; pgTAP `104`, pinned in `050`, in the adversarial list and the leak list). Database tests all pass, vitest 694, admin e2e 74/74 (new `admin-console-admins.spec.js` at 360px). Reviews: security-reviewer clean, schema-guardian clean (rollback run), code-reviewer one nit fixed (the TOTP check now counts down), accessibility one important (focus after a successful Retry) and one nit (a class name that would have restyled the form checkboxes) both fixed. **Cloud push owed** on the owner's word.

## Admin World W5: the Audit timeline and a category filter on the audit log · 5.0.0 · 2026-12-07

**Status: PR into `dev`, not released; the migration is NOT pushed to the cloud.** The Audit log has the "Append-only" head, a filter (All, Organisations, Members, Identity, Plans) that is a SERVER argument, and a timeline grouped by Brunei day ("Today", "Yesterday", then the date). Migration `20261212100000` replaces `admin_list_audit(integer, bigint, uuid)` with a four-argument version (`p_category`; unknown value refused with hint `category_invalid`); pins updated in pgTAP `041`, `048` (6 new checks) and `050`; the adversarial list gained the category attacks. Database tests all pass, admin e2e 73/73, vitest 686. Reviews: security-reviewer clean, schema-guardian clean, code-reviewer clean, accessibility one important finding fixed (the selected filter button lost its fill on hover and press; this also corrects the Organisations list) and one forced-colors nit left (the focus ring and the selected mark look alike there). **Cloud push owed:** push `20261212100000` only on the owner's word.

## Admin World W4 (part 2): Plans screen head and plan cards · 5.0.0 · 2026-12-07

**Status: in the same PR as the page head, not released.** The Plans screen has the "Entitlements" head and three plan cards (Community, Per-event, Annual) with how many organisations are on each, from the existing `admin_plan_orgs`. Admin e2e 73/73; reviews: code-reviewer clean, accessibility two nits fixed (card heading style, a token). **Not built:** the open per-event windows table with Extend (needs a new cross-organisation read), the "Plans & windows" rename (nav label and tests), Change password restyle.

## Admin World W4 (part): shared page head on Organisations and New organisation · 5.0.0 · 2026-12-07

**Status: PR into `dev`, not released.** A small shared `pageHead.js` (eyebrow, title, actions) now heads the Organisations list ("New organisation"), an organisation's detail ("Change plan", plus the closing "you cannot open its events or scores" note) and New organisation. No database change. Admin e2e 73/73. Reviews: accessibility (clean at the 360px reading; one nit, the Change plan link showing for an organisation that could not be read, fixed), code-reviewer (clean). **Still to do in W4:** Plans & windows restyle and Change password (it moves to the rail footer menu later).

## Admin World: the overview page head · 5.0.0 · 2026-12-07

**Status: PR into `dev`, not released.** The World overview now opens with the prototype's page head: a mono date line above the title, with "Review identities" and "New organisation" together on the right, and the four figures sit in one bordered strip. No database change. Unit tests added (head, links). Admin e2e 73/73 locally. Reviewers: accessibility (3 nits, fixed: gap in the + label, wrapped actions aligned left below 640px, forced-colors dividers) and code-reviewer (clean).

## BTC: the committee's time rule at the cut, applied by the database · 4.43.0 · 2026-12-06

**Status: PR into `dev`, not released.** Teams level on points at the top-8 cut are now ordered by the database: the shortest sum of the round 1 and round 2 typed finish times goes through (committee rule, owner 2026-12-06). The organiser still confirms the cut.

- **Database (`20261211100000_btc_cut_time_rule.sql`).** `btc_seeding_order` settles a level group itself when every team has exactly one valid M:SS time in each of rounds 1 and 2 and no two sums are equal. It adds `time_sum_secs` and `decided_by` (`time_rule`, `organiser`, or null). Derived live, nothing stored. A recorded organiser order still wins (the override). Equal sums, a missing or malformed time, or two times in one round leave the group unsettled, so the bracket still refuses and the organiser decides. `generate_btc_bracket` and `record_btc_seeding_tiebreak` are unchanged.
- **Dispute pack (`20261211110000_dispute_pack_btc_seeding_order.sql`, built on #632's pack).** `btc.seeding_order` joins the pack (pack_version 3), so a cut settled by the rule is on record.
- **Screens.** The cut card says "Settled by the committee rule" (and that the organiser can change it), says when equal combined times stop the rule, and the sign-off sheet names the rule.
- **Tests.** pgTAP `102` (36 assertions, run on a scratch Postgres with a stand-in for pgTAP; CI runs the real one), `021` (version), vitest for the card and seeding reads. Not yet run: the e2e suite (owner's PC).
- **Reviews:** `scoring-auditor` and `security-reviewer`/`schema-guardian` found nothing blocking; one nit fixed (tabs and newlines around a typed time now trimmed like the browser does).
- **Cloud.** Both migrations must be applied to the cloud project after merge; apply `20261210100000` first.

---

## BTC: the dispute pack button, with the draw and the cut tie-break · 4.43.0 · 2026-12-06

**Status: PR into `dev`, not released.** The BTC event dashboard's Records card now offers **Download dispute pack** (it was "Download the record (JSON)"), with a line under it saying what is inside and that it names competitors. A rehearsal event's three files are named `TEST-<event>-…` (D9): the pack and the two scores CSVs. The read is allowed 30 s (the Cup Taster report's allowance), not the card's 10 s. `core/recordsCard.js` takes an optional `hint` and `timeoutMs` per record (format-agnostic).

- **Database (new migration `20261210100000_dispute_pack_btc_draws.sql`).** `get_dispute_pack` also returns `btc.round_draws` (how each preliminary round was drawn: mode, seed, avoidance ticks, who) and `btc.seeding_tiebreaks` (rank and stated reason at the cut, who recorded), with counts; `pack_version` 1 to 2; the pack's `about` list says a re-record replaces the earlier decision (neither table is in the change log). Same SECURITY INVOKER function, same guard, grants untouched. Rollback: the body from `20261011140000` (with the null-org guard), verbatim.
- **Tests.** pgTAP `021` (+7: a null org id, counts, this-event-only with sibling and other-org rows, seed, ranks and reasons, Cup Taster empty, other-org refusal, the limits line); unit tests for the card and the dashboard (label, hint, TEST name, 30 s).
- **Cloud.** The migration must be applied to the cloud project after merge (merging deploys the frontend only). The button works before that, with the old shape.

---

## Throwdown solo round: preview parity test and a clearer warning · 4.43.0 · 2026-12-06

**Status: PR into `dev`; one wording change in the plan card, no logic change.** `bracketPreview.test.js` now plays a real bracket (the existing reference, with the odd seat as a solo match as `app.td_advance` and `td_confirm_solo` treat it) for all three bye styles, 2 to 64 brewers and every setup. Nobody fails: rounds, matches, byes, solos, redemption groups and the 3rd place rule match exactly. Every solo fails: the real bracket is never bigger than the plan, rounds before the first solo are as planned, and that first solo round is flagged `solo_can_fail`. Three brewers with elimination: a failed solo leaves no Final.

- **Known limit, now stated in the warning (owner, 6 Dec):** after a failed solo the field can turn odd in a later round the plan shows as even (7 brewers, Round 2), so `solo_can_fail` names only the plan's own solo rounds. The warning's words (`bracketPreviewCard.js`) now say the numbers are the best case and what can change (byes, match count, 3rd place, no Final).
- **Still owed:** the solo option in pgTAP `096` (needs Docker).
- **Reviews:** test-only change; `test-auditor` not run in this cloud session. Unit tests, ESLint and Prettier pass; Playwright e2e and pgTAP not run (no Docker here).

---

## Admin World: the top bar matches the prototype (W1b fix) · 4.43.0 · 2026-12-06

**Status: PR into `dev`, not released (Admin World ships together).** The built top bar had drifted from `WORLD-CONSOLE-PROTOTYPE.html`: it carried the signed-in email and a "Verified (AAL2)" badge on the left and a text "Dark" button, which pushed the ring, environment tag and button onto a second row on a normal screen. Now the bar is one row: the search (magnifier and "/" hint inside the field), the second-factor ring with its words, the environment tag and an icon-only light/dark button. The email and Verified (AAL2) mark moved to the foot of the left rail, above Sign out, so nothing is lost. Not changed (still open): the search placeholder (it does not offer Seduh IDs until W8 can find them), and the overview's page head (the "Review identities" button, the date line's styling and the bordered figure cards).

- **Tests.** `theme.test.js`, `shell.test.js`, `console.test.js`, the top-bar spec and the e2e helper now look for the identity in the rail and the theme button by its name "Dark mode".
- **Reviews:** `ui-accessibility-reviewer`: one 🔴 (the pressed Dark mode state was a faint fill that forced colours drops) fixed with an accent edge and a forced-colours outline, plus a tooltip. Left as is: the search placeholder is cut off at 360px (it names the exact-email rule, so it is kept whole), and the identity now sits in the closed drawer on small screens (owner call, per the prototype).

---

## Admin World: the Organisations list gets plan, status and activity (W3) · 4.43.0 · 2026-12-06

**Status: PR into `dev`, not released (Admin World ships together).** Each organisation card now shows its plan, one status word (Live now, Window ends soon, Test only, New, Quiet N d, else Active) and when it was last active, and the list is sorted by last activity with a plan filter (All, Annual, Per-event, Community, each with its count). Migration `20261209110000` adds one admin read, `admin_org_activity()`: per organisation an id, the latest change to any of its events, a live-now flag, a roster count and an all-test flag. No name, email or phone. The plan, activity and window reads only add to the list: if one fails its part is left out and the organisations still show. Not built: the "At cap" status (no signal yet) and the detail panel restyle (380px side panel, audience link, Change plan and Audit trail buttons).

- **Tests.** pgTAP `103_admin_org_activity.sql` (gate matrix, shape, flags and counts for a fixture, no name or phone, no audit row), `050` and the adversarial list updated; `orgsTable.test.js`, `orgsPanel.test.js` (plan, status, filter, extra reads failing); `admin-console-orgs.spec.js` (plan and filter on the real page).
- **Reviews:** `code-reviewer` clean (one pre-existing-style nit, none acted on); `security-reviewer` clean on the migration and pgTAP 103; `ui-accessibility-reviewer` one 🔴 (the pressed filter was shown by fill colour alone, lost in forced-colors mode), fixed with a bolder label, a border and a forced-colors outline.

---

## Admin World: the World overview (W2) · 4.43.0 · 2026-12-06

**Status: PR into `dev`, not released (Admin World ships together).** A new first screen, `#/overview` ("The world, at a glance"): four figures (organisations with new-in-90-days and with-an-event-in-30; Seduh IDs; events running now by format with test events apart; how many things need the operator), "Needs your decision" (a Per-event window that closes within 24 hours, naming the organisation and linking to its plan; the Seduh ID feed queue and how long it has waited) and "Events run, by week" (last 12 weeks, as a table). The console now opens here. Migration `20261209100000` adds three admin reads, counts and ids only, no name, email or phone: `admin_world_summary()`, `admin_event_activity(p_weeks)`, `admin_attention_list()`. The page adds the organisation's NAME from the list it already reads. Not built yet: the sparklines, the cross-organisation share, the country counts, "Platform health", the "member never set a password" and "Community cap" queue items (the database has no signal for them), and rail chips.

- **Tests.** pgTAP `101_admin_world_overview.sql` (gate matrix for all three, `weeks_out_of_range`, pinned key sets, counts for a fixture, window listed / extended / test event, no audit row, no name or phone), `050` and the adversarial list updated; `overviewPanel.test.js` (12), `admin-console-overview.spec.js` (360px, no phone or email on the page or in any response); orgs, console and password specs updated for the new default screen.
- **Reviews:** `security-reviewer` clean; `schema-guardian` clean (rollback run inside a transaction); findings fixed: test events no longer listed, "active" counts only organisations with a recent event (the operator's own audit rows are not use), more key-set tests.

---

## Admin World: the rail in sections (W2 nav) · 4.43.0 · 2026-12-05

**Status: PR into `dev`, not released (Admin World ships together).** The admin rail is sorted into labelled sections: **Platform** (Organisations, New organisation, Plans and keys, Seduh ID), **Oversight** (Audit log) and **Account** (Change password). Each panel in `panels.js` names its `group`; the shell draws a `role="group"` per section, named by its label, and the links are unchanged (same classes, routes and order). Not built: the number chips and moving Change password into the footer menu (they need the World overview's reads); New organisation stays in the rail until the overview has its button.

- **Tests.** `shell.test.js` (+3: sections in order and labelled, an ungrouped panel, the current screen), new `panels.test.js` (every panel has a section, sections are contiguous, routes unique); `dev-admin` Playwright passing.

---

## Plain plan and key wording, keys grouped and searchable (Admin World W4, part 1) · 4.43.0 · 2026-12-04

**Status: PR into `dev`, not released (Admin World ships together).** The Plan panel now says what a plan does. Each plan shows a one-sentence summary on an organisation's page (Community: free, up to 8 people per event, one open event; Per-event: one event per format, no people limit, five-day window; Annual: everything). Words changed: "Granted by hand" is "Given by you", "Default grant" is "Free plan, automatic", "Revoke" is "End plan" (badge "Ended"), "Plan fixed when the event went live" is "This event keeps the plan it started with", "Needs X or above" is "Available on X and above", "Preview turning it on" is "Check who it would affect", and a key reads "On: the rule applies" or "Off: nothing changes yet". Keys are grouped by area (Limits, Throwdown, Reports and history, Branding and pages, Other) with a "Find a key" search; a new key lands in Other until it is given a group in `planFormat.js`. No database change, no new function.

- **Tests.** `planFormat.test.js` (+2), `planPanel.test.js` (+1, wording updates); the Plan e2e spec updated; `dev-admin` 108 of 108.
- **Part 2 (follow-up PR).** A "Recently changed" strip under the key search: the last five key changes from the audit log (`admin_list_audit`, an existing read), with an Undo (a confirmed turn-off, the same `admin_set_key_enforced` call as the card) on a key that is on and was last turned on. No new database function, so no security gate beyond the review below; Undo of a turn-off is not offered (turning on needs its preview).

---

## Admin World W1b: the top bar · 4.43.0 · 2026-12-04

**Status: PR into `dev`, not released (Admin World ships together as a major).** The admin top bar gains a search (an organisation by name or link name; an account by exact email on Enter only; `/` focuses it), the second-factor ring (the 60-minute window counting down from the token's own TOTP time, warning at five minutes, running the access check at zero), an environment tag (Production, Local or Preview, at every width) and a Dark button (`data-surface`, kept for the tab in sessionStorage, following the system by default). No migration, no new admin function, no cloud step.

- **Differences from the spec:** the ring text sits beside the existing "Verified (AAL2)" mark rather than replacing it; an exact-email result is a status line (no account screen exists yet); Seduh-number search waits for Q1.
- **Tests:** unit tests for each module and `tests/e2e/admin-console-top-bar.spec.js` at 360px. Reviews: see the PR.

## Admin console on the left rail (Admin World W1a) · 4.42.0 · 2026-12-04

**Status: PR into `dev`, not released (Admin World ships together as a major, per the owner).** The first part of the Admin "World console" refresh: the console frame is now the app-wide left rail. The rail carries the brand, the navigation (still drawn from `panels.js`, so every panel and route is unchanged) and both sign-out buttons; a slim top bar carries who is signed in and "Verified (AAL2)". From 861px the rail sits beside the page; below it (360px first) it is a left drawer opened by a Menu button, closed by Escape, the scrim or choosing a screen, with focus moved in and back. No horizontal scroll at 360px. Panels, the gate, and every admin function are untouched (no migration, no cloud step).

- **Tests.** `shell.test.js` (+4: rail contents, open and close with focus, scrim and link close, Escape listener removed on unmount). The admin Playwright specs open the drawer first through the new `tests/e2e/support/adminRail.js`; `expectFitsAndTappable` waits for a closed drawer to leave the page.
- **Reviews:** `code-reviewer`: two nits (sign-out error hidden in a closed drawer; focus lost on the current screen's link), fixed. `ui-accessibility-reviewer`: four findings (error text colour on light, focus escaping the drawer, the same two), fixed; source reading only. e2e 227/227 (one run hit a transient local MFA 500).
- **Not built (next stages):** search, second-factor ring, environment tag, theme switch, grouped navigation with chips, rail-footer menu for Change password, World overview. See `src/admin/CLAUDE.md`, "The frame: left rail".

---

## Organiser results note screen · 4.42.0 · 2026-12-04

**Status: PR into `dev`. Migration `20261208100000` must be applied to the cloud after merge.** The "Public results" card (Throwdown and Cup Taster) gains a "Note from the organisers" section once results are published: add, edit, remove, with a live 300-character counter and a preview. The note lives in its own column (`public_results.organiser_note`, with who and when), and the stamp trigger copies it into the payload, so **"Update published results" no longer deletes it** (the Vol 3 bug). Unpublish with a note asks first (the note goes with the row). The public pages add "(Updated 4 Dec 2026)". Spec: `docs/specs/RESULTS-NOTE-SPEC.md`.

- **Database:** `app.clean_results_note`, a rewritten `app.stamp_public_results_org`, RPC `public.set_results_note`, backfill of the live Vol 3 note. Anon cannot read the new columns; only the organiser cards ask for them (`withNote`).
- **Reviews:** `security-reviewer`: no blocking findings; nits fixed (service-side edits re-date the note; U+061C and U+206A to U+206F refused). `ui-accessibility-reviewer` (static only): a stale status line and a lost focus fixed. `code-reviewer`: no blocking findings; backfill CR rule, UTC dates and a section unit test fixed. Not run in the cloud: `schema-guardian`, `test-auditor`, Playwright, real pgTAP. pgTAP `100` (38 assertions) passed on a scratch Postgres with a pgTAP stand-in; `034` counts (32, 27) checked by query; `041` (54 RPCs, plan 126) unrun: run `npm run db:test` and e2e on the PC before merge.

---

## BTC demo data v2: 20 teams, two rounds, three stages · 4.42.0 · 2026-12-04

**Status: merged to `dev` (#619), released as 4.42.0 (minor: a new capability). Migration `20261207100000` (`load_btc_demo_field`) is in the cloud, recorded there as version `20261203231015` (name `btc_load_demo_field`), so a repo-vs-cloud comparison by version will list it as missing.** The BTC setup card on a test event now loads a 20-team field (BN, MY, SG, ID, TH, PH, VN plus guests HK, KR, TW; 8 judges, all with a country) at one of three moments: **Round 1 demo** (Round 1 drawn, 9 of 10 matches scored, the last one open so the Round 2 random draw can be shown live), **Round 2 demo** (both rounds scored, no bracket yet, "Lock the top 8" is next; no tie at the cut) and **roster only**. Both draws avoid rematches and same-country pairs and have a draw record; no judge scores their own country. The old 8-team `load_btc_demo` RPC stays in the database (tests 028/041/073/074 use it) but the screen no longer calls it.

- **Reviews:** `security-reviewer`: no findings. Data checked on a scratch Postgres (standings, counts). pgTAP `096` (new) and `041` (matrix row, 53 RPCs) not run: no Docker in the cloud session, so run `npm run db:test` on the PC.

## BTC draw: avoid same-country opponents · 4.41.0 · 2026-12-03

**Status: merged to `dev` (#615, with the record in #616). Migration `20261206100000` (in #616) was run in the cloud SQL editor on 2026-12-03. Minor: a new capability for organisers (released as 4.41.0).** A new tick box "Avoid same-country opponents" on the BTC Draw panel, for Round 1 and Round 2 (random and by results). Two teams from the same country are not paired where that can be avoided; the existing neighbour-swap repair and capped search in `draw.js` now treat a same-country pair as a cost. Combined with "Avoid repeat opponents": a repeat opponent always outranks a same-country pair, and what cannot be avoided is reported as a warning ("... and could not be avoided"). Off by default (the old rule, same-country pairs allowed and shown as information, still applies). Judge-country conflicts are a separate check and unchanged.

- **Recorded with the draw (follow-up PR, migration `20261206100000`).** `btc_round_draws.avoid_same_country` (default false for older rows) and a trailing `p_avoid_same_country` argument on `create_btc_round`; the screen passes the tick. A seed plus the recorded choices now reproduces the draw.
- **Reviews:** unit tests and lint for the draw option; for the record migration, `security-reviewer` and `schema-guardian` ran and found nothing (read-only: no Docker in the cloud session, so pgTAP `040`/`075` must be run on the PC).

## BTC guided tours: setup and event dashboard · 4.40.0 · 2026-12-02

**Status: merged to `dev` (#611), released as 4.40.0 with the 4.39.1 docs close-out (#610). No migration. Minor: a new capability (first-visit tours) for organisers.** First-visit tours for a new BTC organiser, on the core tour engine (`core/tour.js`) exactly as Throwdown uses it. Prepared for the pre-council briefing.

- **Setup tour** (5 steps): demo data (test events), teams with country, judges with country, next: the draw. **Dashboard tour** (5 steps): next step, run strip, Needs you, standings and the cut (names the shortest-cumulative-time rule), day/night switch. Words and ids are in `src/formats/btc/tours.js` (`btc-setup.v1`, `btc-dashboard.v1`); anchors are `data-tour` attributes on the screens.
- **Behaviour.** Offered once per device after a successful load; a "Take the tour" button brings it back. Not started in automated browsers.
- **Not built:** a tour on Matches (the draw), Standings or sign-off.
- **Reviews:** `code-reviewer` run once: no blocking findings; two nits, both intentional (a Retry after a failed first load does not re-offer the tour, as on Throwdown; the Matches label was checked). Tests assert the anchors exist in the rendered screens. Playwright e2e: 227/227 on the owner's PC on #611's head, green again on release PR #613 (merged to `main`, 2026-12-02). 360px check still owed.

## Keyboard focus on live round headers · 4.39.1 · 2026-12-01

- **What.** The phone shell rebuilds on every publish and dropped focus on a round header. A control with `data-focus-key` is now refocused (`buildRound` `focusKey`). Release #609 with #607. Reviews: Graphify none; CI incl. e2e passed.

## Share tags on the remaining public pages · no version change · 2026-12-01

- **What.** `results/`, `id/`, `id/country/`, `guess-the-bean/play/` and `app/` now carry the tool pages' `og:`/`twitter:` tags and touch icon (`share-mark.png`), so a shared link no longer shows the favicon. Shells serving many URLs set no `og:url`. `shareImages.test.js` requires all five.
- **Owed.** A real WhatsApp share after deploy (previews are cached).

---

## Solo round: a bye style that makes the odd brewer brew · 4.39.0 · 2026-11-30

- **Why.** At BSRC Vol 3 one brewer got a bye in R1 and R2 (the engine always gives the odd seat to the last winner). Owner: nobody should be rewarded or penalised for it; PCA-style solo rounds, which can eliminate for over time or wrong artwork, with per-event reasons so a Brewers Throwdown can reuse it.
- **What.** New module `solo_round` (off = today's true bye, no trace). Setup picks True bye, Solo round, or Solo round with elimination (event-set reasons, optional "failed brewers can be revived"). The console gets a solo card (went through / failed + reason, two-tap confirm). Phone, projector, run sheet and match log say "Solo round", "Through" or "Out"; the reason stays in the console. The plan card and the community Bracket Planner offer "Odd brewer out" using the same pure module.
- **Files.** Migration `20261205100000_td_solo_round.sql` (columns, `td_confirm_solo`, `td_advance`, `td_add_pair_match`, `td_reopen_match`, `td_save_settings`), pgTAP `099` and `041`, `soloRound.js` and the surfaces named in `src/formats/throwdown/CLAUDE.md`.
- **Version.** Minor: a new usable capability. Merged to `dev` in #604 (30 Nov); the migration is in the cloud (applied 30 Nov by a PC session, cloud name `td_solo_round`, existing matches unaffected, registry lists `solo_round`).
- **Reviews.** `security-reviewer`: 0 blocking; nit: `td_matches_solo_valid` let a reason with no outcome through on owner SQL (fixed). `schema-guardian`: 2 blocking, both the rollback block (the view still read `solo_outcome`; undo rows kept `previous_result_kind 'solo'`): fixed, and the block was then run in a transaction against all migrations (passes). `code-reviewer`: 1 blocking, 3 brewers with a failed solo ended with no champion in JS while SQL builds no Final: fixed in `deriveBracket` with tests. `ui-accessibility-reviewer`: 1 blocking, focus lost on the two-tap fail confirm: fixed (ids, focus target, test); nit: setup and plan used different legends for the same choice (fixed). `test-auditor`: 1 blocking, the module-off console test could not fail: rewritten over a real bye bracket; the solo preview is not held to the engine by the parity fixture (owed, noted in the folder CLAUDE.md); nits left (card what-if test, `soloModuleWords`, publish-record test). `module-boundary-checker`: clean. No independent second reader was run on the blocking findings; each was re-read against the code before fixing. Playwright e2e not run (no Docker here).

## Docs: bump the version when Admin World ships · no version change · 2026-11-26

- **What.** A remark in `ROADMAP.md` (version cycle plan) and a "Planned bumps" section in `docs/versioning.md`: bump a major when the Admin World console ships (owner decision; the place name moves; whichever of Admin World and Liga Seduh ships first takes 5.0.0 / Menglait, the other the next major), add a Behind the Seduh chapter, and a note that a sub-format under an existing format is a minor. Docs only.

## Behind the Seduh brought up to 4.37.0, kb-sync · 4.37.1 · 2026-11-29

- **What.** `/bts/` said v4.34.0. One new Kiarong chapter, "Plan a bracket, tidy the people list, and a review queue for Seduh IDs" (4.34.0 to 4.37.0, six entries: Plan the event, the free Bracket Planner, the results page NaN fix, People Tidy up, the Seduh ID review queue, Approve). Approve is shown as not live ("behind a switch"), since the page cannot know the switch state. Scoreboard v4.37.1, 77 entries, 11 Kiarong chapters.
- **kb-sync.** `STATUS.md`: version 4.37.1; Approve now sits behind the Cloudflare Access edge gate and the owner reports `console_actions` is on (relayed 2026-11-29, not checked in the database by this session; a first real Approve and its audit row are still owed); the "surface Approve" owner decision is closed; the Petrol 4.29.0 venue and TV check is dropped as covered by Throwdown; the Vol 3 results note was found lost on a republish (the 4.34.1 entry says a republish drops it) and a separate thread restores it.
- **Files.** `bts/index.html`, `STATUS.md`, `CHANGELOG.md`, `package.json`, `package-lock.json`. No code, migration or cloud change.
- **Version.** Patch: copy and docs; the CI gate needs a bump because an `.html` file changed.
- **Reviews.** `btsPage.test.js` (25 pass) and `check:docs`. No reviewer run: copy only.

## Demo data for Cup Taster and Throwdown: Load and Clear, like BTC · 4.38.0 · 2026-11-27

**Status: released in 4.38.0 (minor: a new capability). Migration `20261204100000` is in the cloud.** Firdaus wanted the BTC kind of demo, not just fake people: one click loads a pre-arranged event, one click clears it. This replaces the "Add demo people" card (4.31.0) with a "Demo data" card, on test events only, with Load demo and Clear demo.

- **Cup Taster.** `load_ct_demo` makes 8 demo cuppers, a completed Prelims (two confirmed heats, 4 sets, scored with counts of correct cups), the top 4 advanced to a Finals with one pending heat. `clear_ct_demo` removes the stages and entries.
- **Throwdown.** `load_td_demo` makes 8 competitors, a random 3-judge draw, the four quarter-finals and one semi-final decided by votes, and the other semi-final open with one vote. It goes through the real `td_save_settings`, `td_start_event`, `td_cast_vote` and `td_confirm_match`. `clear_td_demo` (SECURITY DEFINER, own org and member check, honours the event window lock) removes the bracket, draw, settings and entries. The card is offered after the draw has started so it can be cleared and reloaded.
- **Safety.** Same rails as `load_btc_demo`: refused unless the event is the caller's, the right format and `is_test` (hints `demo_event_not_found`, `demo_wrong_format`, `demo_not_test`). Loading erases the test event's data, so the screen asks first when there is any. Demo people reuse `load_demo_roster` (Ofcom drama phones, no Seduh ID). Registration cap is the normal one.
- **Code.** `src/core/demoData.js` (generic call, wording and card) replaces `demoRoster.js`; each format's `demo.js` holds its function names and wording. Tests: pgTAP `095`, `041` (49 RPCs), `034` (29/26), vitest `demoData.test.js` and the two screens.
- **Reviews.** `security-reviewer`: 0 blocking; nit: `clear_ct_demo` on a window-locked event deletes nothing and reports success (invoker RLS; intentional, left). `schema-guardian`: clean (rollback run, repeat load at an enforced cap of 8 verified). `code-reviewer`: failed Throwdown load still published live (fixed: errors now throw out of `act`), format logic in core (fixed: moved to per-format `demo.js`), Cup Taster stages without entries (fixed: Load always confirms, Clear always offered). `ui-accessibility-reviewer`: 0 blocking; fixed missing button-row CSS, Clear firing when empty, busy labels. Not run in the container: pgTAP (no extension); the 095 logic was run through an equivalent shim, CI runs it.

---

## Admin Seduh ID Approve button · 4.37.0 · 2026-11-29

**Status: released in 4.37.0 (minor: a new capability for the operator, hidden until the owner flips its switch). Migration `20261203100000` is in the cloud (applied from the owner's PC session 2026-11-29).** The Approve button on the admin Seduh ID queue (PR #598). `app.seduh_feed_mode.console_actions` is still false and no edge key hash is stored until the owner does so.

- **What it does.** With the switch on, each queued podium shows Approve: a preview (how many Seduh IDs would be created and how many people linked), a confirmation naming event, organisation and podium, then the run. The people it links are checked again: if the two counts changed since the preview, nothing runs (`feed_plan_changed`).
- **How it is protected.** The browser calls the Worker route `/admin/api/seduh-feed-approve` (under `/admin`, so Cloudflare Access covers it); the Worker verifies the Access token (RS256, audience, issuer, expiry), checks the Origin, then forwards the admin's own Supabase login plus the secret `x-seduh-edge-key`. The database requires that key's hash (`app.seduh_feed_mode.console_gate_hash`, `app.require_edge_gate()`) on top of the admin gate (aal2, TOTP under 60 minutes, live session) and the switch. A call straight to Supabase is refused (`edge_gate_required`).
- **Database.** `admin_seduh_feed_preview(uuid)`, `admin_seduh_feed_approve(uuid, integer, integer)` (replaces the one-argument version), `app.require_edge_gate()`, `app.admin_feed_preview_counts(uuid)`, column `console_gate_hash`. Runbook: `docs/runbooks/admin-console.md`, "Turning on Seduh ID Approve".
- **Reviews.** security-reviewer: 0 Important; one unverified nit (the plan check compares counts, not each person; wording softened). schema-guardian: clean (rollback reasoned, not run). code-reviewer: one Important fixed (a gateway failure was reported as "nothing changed"), plus nits fixed. ui-accessibility-reviewer: nits fixed (button stays off after an unknown outcome; success shown if the list reload fails); a nit left (the shared confirm dialog's confirm button is red, `core/feedback.js`). pgTAP: CI green; the first CI run caught test 071's pinned function list, fixed by renaming the helper. Playwright e2e 227/227 on the owner's PC before the rename.
- **Owed.** The owner: rotate and store the edge key, flip the switch, then a first real Approve on one podium (and check the audit log row). A 360px check of the queue row with both buttons.

---

## Tidy up the People list: remove people who are in no event · 4.36.0 · 2026-11-28

**Status: released in 4.36.0 (live on `main` 2026-11-28). Migration `20261202110000` applied to the cloud project (confirmed by the owner from their PC session).** Deleting a test event removes its entries but not the names, because a person belongs to the organisation. A real organisation (BSRC) kept throwaway names this way, and only SQL could remove them.

- **What it does.** People screen, "Tidy up" at the bottom: "Find people not in any event" lists who is safe to remove, the organiser ticks names, a confirmation asks, then they go. Nothing is offered or removed for anyone with an entry on any event (a withdrawn entry counts), a Seduh ID link, or a staff or affiliate role (past or present).
- **Database.** `public.list_unused_people(org)` and `public.remove_unused_people(org, ids)`, both SECURITY DEFINER with the shared rule in `app.unused_person_ids(org)` so the list and the delete cannot disagree. Membership first through `app.refuse_non_member`; every named person must belong to the organisation, else the one standard 42501 (another organisation's person and a missing id look alike); at most 200 per call (hint `too_many_people`). Rollback block in the migration. pgTAP `097`; added to the cross-organisation matrices `041` (47 RPCs) and `034` (26 RPCs that check `p_org_id`).
- **Reviews.** security-reviewer: 0 Important; Nit fixed (a person who is the kept side of a merge is now kept, so no merge record is erased); `pg_temp.attempt` under the `authenticated` role in pgTAP `097` is unverified until the first `db:test`. code-reviewer: 2 Important (focus lost on each tick; focus target without `tabindex`), 2 Nits ("Saving…" shown for a search; a failed refresh after a good removal read as a failed removal), all fixed and covered by tests; the independent re-check of the two Important findings was not run.
- **Not done / open.** pgTAP and Playwright were not run by the building session (no Docker); the owner's `npm run db:test` and e2e run on the PC is still owed. Not recorded anywhere: `schema-guardian` (migration and rollback), `module-boundary-checker` (`src/` change), `ui-accessibility-reviewer` (360px) and `test-auditor` (pgTAP `097`). **This entry is not final until those are run or recorded.**

## Admin Seduh ID queue: names view, Reject, Approve built but off · 4.36.0 · 2026-11-28

**Status: released in 4.36.0 (live on `main` 2026-11-28). Migration `20261202120000` applied to the cloud project (confirmed by the owner from their PC session).** Owner decisions 2026-11-28: the platform admin may see the names on the feed queue (an amendment of D-A4), Reject from the console, and build Approve but do not surface it (the owner will harden the console via Cloudflare first).

- **What it does.** Admin, Seduh ID screen: "Waiting for review" lists each queued podium (event, organisation, date, queued time, places and names) with a Reject button after a confirmation. No phone, cafe or person id is returned or drawn (view columns pinned in pgTAP 098).
- **Database.** `admin_seduh_feed_queue()`, `admin_seduh_feed_reject(id)`, `admin_seduh_feed_approve(id)`, all behind `app.require_platform_admin()`; audit `seduh_feed.reject` and `seduh_feed.approve` (ids and counts only). `app.seduh_feed_mode.console_actions` (default false) is the switch: Approve is refused for everyone (`seduh_feed_console_off`) until the owner sets it in SQL. `app.seduh_feed_apply` is redefined with ONE change, a third path `p_via = 'admin'` that needs the platform-admin gate AND the switch; it still has no grant to any API role. `processed_via` accepts 'admin'.
- **Open owner decision (not made):** whether and when to surface Approve (a button) and set `app.seduh_feed_mode.console_actions` to true. Until then the database refuses Approve for everyone (`seduh_feed_console_off`) and no screen calls it. The owner wants to harden the admin console via Cloudflare first, and that hardening is still pending. Nothing changes here until the owner decides.
- **Reviews (run after release, 2026-11-28).** security-reviewer: 0 Important, could not refute the approve wall (static read; the first pass also fixed the Reject race). schema-guardian: clean on both migrations (rollbacks checked by reading, not run). module-boundary-checker: clean. ui-accessibility-reviewer: 3 Important, all in `feedQueue.js` and fixed in this docs PR: focus was lost after Reject (now the section heading), the podium numbered by list position instead of the stored place (now drawn from `position`), and the rows had no styles. Its focus claim for People Tidy-up was wrong: the success message already takes focus. Open nits: a second Reject while one runs is silent; the "Waiting for the owner to review" count is stale until Refresh; a timed-out Reject's wording; pgTAP `098` never exercises the `'admin'` branch of `app.seduh_feed_apply` alone. pgTAP and the full local e2e passed on the owner's PC before merge.
- **Not run here:** pgTAP 098, the matrices `041` and `050`, and the adversarial list (CI runs pgTAP; the owner's `npm run db:test` is still owed).
- **Root rule is now out of step:** `CLAUDE.md`'s admin section still says no person is shown (D-A4). The owner's amendment is recorded only here and in `src/admin/CLAUDE.md`; the owner decides whether the root rule is amended.

## Throwdown Bracket Planner, a free Community tool · 4.35.0 · 2026-11-28

**Status: released in 4.36.0 (on `main` 2026-11-28); no migration.** The owner asked for the planner as a Community Tools entry (works with no event, saves nothing, open to anyone). `/tools/throwdown-planner/`, card 06 on the hub and in every tool's "More free community tools" strip. No migration.

- **What it does.** Type 2 to 64 brewers, choose 3rd place and redemption (feed rounds, cap); it shows the summary, rounds, matches, byes, the Final's size, repeat-bye flags, a round-by-round list, and what flipping redemption or 3rd place would change. Same engine and words as the in-event planner, so the two cannot disagree.
- **Boundary rule widened (owner, 2026-11-28).** A tool or other surface may import a format's PURE logic module (read-only calculation: no database, network, auth, storage or side effects), never its data, RPC, outbox, live or screen code; the server stays the only authority on scores and results; `src/core` still never imports a format. Held by `src/formats/pureLogicBoundary.test.js`: an allowlist (the three Throwdown modules the planner reads) plus a check that each module's whole import chain is pure. Documented in `CONVENTIONS.md` and `src/tools/CLAUDE.md`.
- **Also.** "1 Byes" now reads "1 Bye" in both planners. The strip tests in the Timer, Brew Planner, Random Selector and toolChrome tests count four other tools.
- **Not done:** prerender and a Playwright smoke test for the new page (the other tools have them); saving or sharing a link.
- **Reviews:** module-boundary-checker: clean (its gap, a transitive import not being caught, is closed by `pureLogicBoundary.test.js`). code-reviewer: no blocking bug; fixed: page was not prerendered (route and smoke row added), the "no change" what-if wording. security-reviewer (shared pure modules): no findings; nothing in the chain can reach live data, no XSS path; nit left: the standalone page has no explicit "a plan only" line. Not fixed: a possible lost first click on a checkbox right after typing a brewer count (unverified, needs a real-browser check).

## Guided tours: a reusable tour, first on Throwdown setup · unreleased · 2026-11-28

**Status: PR into `dev`, built on top of #587 (the planner on the dashboard); not released. No migration.** Dim the page, spotlight one area with a short tip, Next / Back / Skip. Any screen declares its steps.

- **Engine:** `src/core/tour.js` (`startTour`, `scheduleTour`, `tourHelpButton`, pure `placeTip`/`spotBox`/`dimClip`) and `src/ui/tokens/tour.css` (in `index.css`, tokens only, no shadows: the hole is a `clip-path`). Steps are `{ target, title, body }`; a step with no target is a centred card; a step whose target is not on the page is skipped; the target is looked up again after every redraw.
- **First run** is remembered per device (`localStorage`, wrapped; blocked storage just means it offers itself again). It never starts by itself in an automated browser (Playwright) or a unit test. **Not per user:** a person on a second device sees it once more.
- **Accessible:** the tip is a labelled `role=dialog` that takes focus each step; the page behind is `inert`; Escape skips; arrow keys go back and on; focus returns to where it was; entrance motion only under `prefers-reduced-motion: no-preference`. Checked at 360px day and night (no sideways scroll, tip inside the screen).
- **Throwdown:** `tours.js` has two tours. Setup (Matches page): welcome, competitors, setup, redemption, What will happen, Plan the event, Draw. Dashboard: next step, What will happen, Plan the event. Both have a "Take the tour" button before the draw, none after. Anchors are `data-tour="..."` attributes (the planner card and button carry theirs, so they follow the card wherever it sits).
- **Reviews:** `code-reviewer`: no 🔴; one nit, fixed (a running tour outlived a route change; `startTour` now takes the screen's `signal`). `ui-accessibility-reviewer`: one 🔴, fixed (Next/Back used the filtered-list position, so a step whose target vanished mid-step jumped to the wrong step; now uses the full-list position, with a test). Left on purpose: focus returns to the tip each step (so a screen reader reads each new step); a toast opened mid-tour is not inert (🟡). `module-boundary-checker` and `test-auditor`: no 🔴; added the Tab-wrap and Escape focus-return tests. Not done: a live keyboard and screen-reader pass. **CI fix:** the first CI run failed on an unhandled error from `btc/setupScreen.test.js` (all 8220 tests passed; a 1.5 s toast timer fired after the test's page was torn down). Not caused by the tour; `btc/setupScreen.js` now skips that redraw when its screen is no longer in the page.

## Throwdown: the bracket planner moves to the event dashboard · 4.34.2 · 2026-11-28

**Status: PR into `dev`, not released.** The owner could not find the "What will happen" planner (it sat between Setup and Draw on the Matches page). It is now on the event dashboard, under the Next step card, until the draw is made, with a link to the Matches page where the real setup is changed. The Matches page keeps its own copy.

- **How.** `eventDashboardScreen.js` builds the same `createBracketPreviewCard` from the saved settings and roster; its what-if stays in memory and is never saved. The card gained a `setupHint` option so the dashboard does not say "setup above". The dashboard repaint now keeps focus (`withFocusPreservation`).
- **Not built:** a standalone "Plan a Throwdown" entry from the organiser home without an event (owner to decide). Checked at 360px and 1100px in the preview page (no sideways scroll).
- **Reviews:** none run yet beyond the tests.

## Results page: per-format highlight line and organiser note · 4.34.1 · 2026-11-28

**Status: PR #585, released as 4.34.1 on the owner's go-ahead (28 Nov). No migration.** The published Vol 3 Throwdown result showed "NaN:NaNNaN minutes NaN seconds winning time" on `/results/`: the Latest result card drew `winningTimeSecs` with no check, and a Throwdown payload has none.

- **Per-format highlight** (`src/marketing/resultsFacts.js`, a lookup on the payload's `format`, no format imported): Cup Taster shows the winning time, Throwdown nothing, BTC the score between the two finalists (optional `finalScore: [{score},{score}]`; no BTC publisher exists yet, so nothing draws until one does). A value that is not a finite number is never drawn. The card and the printed sheet share it; a row with no format keeps the old behaviour.
- **Organiser note:** a published payload may carry `organiserNote` (plain text, trimmed, 300 max), drawn as "Note from the organisers: ..." under the card and on the sheet. Set by SQL on the live Vol 3 row ("Final played as a 3-way, per the organisers."); a re-publish of that event would drop it. No organiser screen sets it yet.
- **Not changed:** Vol 3 was published at podium scope, so its payload has no "Reached" field; the 3-way final is still recorded as a workaround (a proper 3-way final is on the wizard's later-stages list).
- **Version:** patch (a fix plus a small display slot nobody sets from a screen).
- **Reviews:** no reviewer agents run; the owner asked for a quick fix and release. Tests: new `resultsFacts.test.js` and two screen tests; `vitest src/marketing` 719 pass, eslint and prettier clean.

## Throwdown bracket preview, "Plan the event" · 4.34.0 · 2026-11-28

**Status: released as 4.34.0 (PR #582, owner approved 28 Nov). No migration; nothing to push to the cloud.** A new card on the Throwdown setup screen, before the draw, shows how the bracket will play out for the roster: rounds, byes, who rests twice in a row, whether 3rd place is played, the final's size, and what redemption does.

- **The card.** `bracketPreview.js` (pure, from counts only) and `bracketPreviewCard.js`. Closed it shows a summary and "N things to check"; "Plan the event" opens a what-if (brewer count 2 to 64, 3rd place, redemption with feed rounds and cap) that is never saved. Redemption is included from the start. It follows the Setup ticks live and disappears once the draw is made.
- **Drift guard.** A vitest plays a real bracket for 2 to 64 brewers and many setups; pgTAP `096` plays the real engine against 80 fixture cases (`supabase/tests/fixtures/td-bracket-preview-parity.json`, embedded in the SQL, kept equal by a unit test). 80/80 on the owner's PC.
- **Not built yet:** rule lock (P3), bye style, a 3-way final. Spec: local post-mortem notes.
- **Version:** minor (a new capability organisers can use).
- **Reviews:** one real finding fixed (the Setup 3rd place tick did not refresh the card), plus round-label and focus nits. Browser check at 360px owed.

## Throwdown redemption round (TD.3) · 4.33.0 · 2026-11-27

**Status: released as 4.33.0 (PR #579 into `dev`, release #583 to `main`, 27 Nov, after the live Throwdown).** Migration `20261201110000_td_redemption.sql` is in the cloud (applied 28 Nov as `td_redemption`). Owner decisions of 27 Nov are spec section 14 (local): groups drawn randomly, several redemption rounds, a brewer can come back more than once, a new page shows the redemption competitors.

- **The module** (`redemption`, key `throwdown_redemption`, Per-event and up, in the registry on both sides): setup is exactly `{ group_size 2..4 (3), cap (0 = none), feed [main round numbers 1..4] }`, stored by `td_save_settings`; off stores nothing. After a main round the organiser ticked, the losers (active only; a bye has no loser) are drawn at random in the database into groups (`app.td_group_sizes`: ceil(pool / size) groups, as even as possible, never one brewer alone, so with groups of 2 and an odd pool one group is a three). Each group is a pool match (the 2..4 slots TD.1 reserved); nothing in the match, slot or vote tables changed shape. A round only follows a main round that leaves MORE THAN FOUR winners, and only with two brewers to draw; otherwise the bracket goes straight on (no trace).
- **Voting.** A group is the same table, view and functions as a pair: strictly the most votes wins. When every judge is in and the top is shared (a three-way 1-1-1 included), ONE tie-break vote opens and `td_cast_vote` refuses it for a brewer who is not in the tie (`td_tiebreak_slot`; a pair is unchanged). The console disables Vote for the others.
- **The way back.** When every group is decided, `td_advance` builds the next main round from the feeding round's winners then the group winners (the cap keeps the group winners with the most votes, ties by group order: an ASSUMPTION for the owner). Several redemption rounds work (one per ticked feeding round); nothing blocks a returning brewer. Everything is derived and idempotent (a second Continue creates nothing).
- **Pair assumption in `td_advance` fixed** (ROADMAP "Pool matches (TD.3)"): the latest round is the latest main OR redemption round, losers come from the decided winner's slot for any number of slots, and the 3rd place logic only reads a main round of two matches. `td_reopen_match` and `reopen.js` treat a redemption match like a main one (undo while no later round has a tap).
- **Surfaces, each tested with a group in it and with the module off** (`redemptionSurfaces.test.js`): a new console page `#/events/:id/throwdown/redemption` (who is in, the groups, the winner; reached by a link on Matches that exists only once a redemption round does; no tab); group vote cards; run sheet (a phase per redemption round); phone ("Group 1: A, B, C", votes most first); projector (a group Up next page, "the groups" round page, latest result); results page ("Group 1: A, B and C"); the match-log CSV gains Competitor C/D and Votes C/D ONLY when a group exists (it dropped a third brewer before the test caught it); published places place a revived brewer once, by the last main round lost (a loser of Round 1 who came back and lost later was listed twice). A group is not in the published knockout record (owner to decide).
- **Owner answers, 27 Nov:** build 1 v 1 first (the setup offers pairs only; the database and helpers still know sizes 2 to 4, tested, so bigger groups come later without a migration; an odd pool still leaves one group of three); the cap rule is fine (most votes, ties by group order; a walkover winner has no votes so ranks last); store the shuffle seed: done as `td_rounds.draw_seed`, a draw code the database makes, the pool ordered by `md5(code || competitor id)`, shown on the Redemption page, replayable (pgTAP `095`); the page layout is fine.
- **Still open:** "strict majority" for a group of 3 or 4 (built as strictly the most votes, matters only when bigger groups ship); a "redemption round is drawn" projector moment (not built); whether a group result counts on a Seduh ID profile (it does not); (owner, 27 Nov, both OK for now: an odd pool leaves one group of three; the next round pairs the feeding round's winners in order then the revived, so the last group's winner gets any bye and a rematch with a just-beaten brewer is possible); a reopen of a feeding-round match redraws the groups with a new code.
- **Tests.** pgTAP `095` (123 checks; `072`/`091` edited for the registry), `redemption.test.js`, `redemptionSurfaces.test.js`, `eventScreen.redemption.test.js`, Playwright `throwdown-redemption.spec.js` (12 players, groups of 3, tie-break, return into the quarter-finals on the real local stack). Full pgTAP and vitest pass (a handful of timing tests in `appShell`/`randomSelector` fail only under load and pass alone).
- **Reviews:** see the PR description.

## Share a result to an Instagram story, on the Results page · 4.32.0 · 2026-11-27

**Status: released as 4.32.0 (the owner asked for it on 27 Nov, after the Throwdown).** The Latest result card on `/results/` has a **Share** button. It draws a 1080 x 1920 picture of the podium and opens the phone's share sheet (Instagram, then Story); where the browser cannot share a file it saves the picture. Owed: the owner's check on a real phone.

- **The card.** Light "paper" look over the Petrol grid-lines backdrop (the public page heroes' own, fading toward the foot). The event name, a gold-edged winner box (name, cafe), the next places as ruled rows, then **Venue** and **Date** on lines of their own, and the page address as text. Square corners; no QR code, on purpose (nobody scans a code off the phone they are holding). Layout chosen by the owner from three mockups (`/mnt/project-files/design/ig-story-share/`).
- **Every format.** It reads only the published payload (`eventName`, `format`, `venue`, `city`, `eventDate`, `podium`), so Throwdown, Cup Taster and BTC all get it. No winner means no button. A tie for third shows as two rows with the same place; at most three rows under the winner are drawn. A long event name steps down in size, then takes a third line; the rows give way before the venue block is pushed off.
- **How.** `core/resultsStoryCard.js` (`drawResultsStoryCard`, `paperStoryTheme`: format-agnostic, pure drawing), `marketing/resultsStory.js` (pure content), `marketing/resultsShare.js` (the dialog, same pipeline as the person card: drawn when the dialog opens, never on the share tap). `core/storyCard.js` `renderStoryCard` gained a `draw` option, so there is still one render and share pipeline. No migration, no network, nothing leaves the device.
- **Not built:** a Share button on archive rows (older events), or on the printable results sheet.
- **Reviews.** `code-reviewer`: no important findings; one nit, left (a tie for FIRST would show the second co-winner as a row labelled 1 under "Champion"; no format publishes one today). `ui-accessibility-reviewer`: no important findings; two nits fixed (keyboard focus returns to the button after Try again; the backdrop uses `--clr-black`). `module-boundary-checker`: clean; two cosmetic nits left (the header comment names formats; a one-line `font` helper is duplicated). No real-phone or browser run of the dialog yet (jsdom has no canvas): the card itself was drawn in Chromium at 1080 x 1920 and checked by eye.

---

## Throwdown phone: scoreboard results and collapsible rounds · 4.31.1 · 2026-11-27

- **Why.** After 4.30.5 the owner found the phone view still too condensed to read. Of three roomier mock-ups (`design/td-phone-results/roomy-*.png` in the project files) they chose R3, the scoreboard rows, and asked for a header that tells the rounds apart and lets them be collapsed, and for it to be a Petrol pattern other formats can use.
- **What.** New shared parts, `.result-row`, `.match-block` and `.round` (`vocabulary.css`, built by `buildResultRow`, `buildMatchBlock`, `buildRound` in `core/vocabulary.js`). Throwdown's phone body uses them: each decided match is a winner band (name, big number) over a loser row; Now playing is one name per line with "vs"; each round is a collapsible card headed "Round 2 · Now" / "Quarter-finals" / "1 of 2". The newest round starts open, earlier ones closed, and what the person opens or closes is kept across live updates. Latest results and Now playing stay first. The old `.td-phone-result*` and `.td-phone-score` styles are gone.
- **Not changed.** The payload, the database, the projector. Scoresheet rounds still show no numbers (the test now checks the match blocks, since a round header's "2 of 4" counts matches). Names are set as text.
- **Version.** Patch on 4.31.0: a layout change to an existing screen plus groundwork for the other formats. The collapsible header is the one new interaction, so a minor is arguable; if the Instagram share (4.32.0) releases first, this becomes 4.32.1.
- **Reviews.** `code-reviewer`: one important (a default-open round was recorded as the person's own choice, because setting `open` queues a `toggle` event, so a newer round never closed the older one); fixed in `buildRound`, with two tests that fail without the fix. `ui-accessibility-reviewer`: none blocking, three nits: a bye lost its "Bye" word (real regression, fixed, tested), the round count had no noun (now "1 of 2 decided"), and keyboard focus on a round header is lost when a live update rebuilds the body (left open: the shell rebuilds the whole body, owner to decide). `module-boundary-checker`: clean. `vitest` for `src` passes (7717), including the token drift guard; checked by eye at 360px, day and night, open and collapsed.

---

## The left side menu (rail), app-wide · 4.31.0 · 2026-11-27

**Status: released together with the demo-people entry below as one 4.31.0 (release PR #567, merged to `main` 27 Nov after the Throwdown).** Firdaus adopted the concept's left menu for every organiser screen. The owner's device check passed on 27 Nov, and `organiser-flow.spec.js` (header tests rewritten for the rail and drawer, 1023/1024px) is green in CI.

- **What.** From 1024px the console header is a left rail (15rem): brand, organisation, event name and sync chip, the links with the current one marked by the accent edge, and the account (email, Change password, Sign out) at the foot. Below 1024px the header stays a slim top bar and the same panel opens as a drawer from the left over a dimmed page (tap the dim area, Escape or the Menu button to close).
- **360px, no scroll bar.** The concept's phone strip scrolled sideways. Here nothing is wider than the screen: the drawer is `min(18rem, 100vw - 4.5rem)` so the Menu button stays in view as the way to close it, and the drawer scrolls only vertically inside itself (measured at 360px: page width 360, drawer width = its client width).
- **How.** CSS in `appShell.css` plus a scrim node and the breakpoint `INLINE_NAV_QUERY` moved 1366px to 1024px in `appShell.js`. The rail is the root grid (`.app-shell-root`); the header's height variable is 0 in the rail because the header is beside the page, not above it. The notices (organisation, sync) open beside the rail.
- **Not changed.** Routes, nav content, `main.js`, the sync/organisation/sign-out logic. Screens that carry their own inner dashboard grid (BTC) keep it.
- **Screens.** `/mnt/project-files/design/left-rail/` (1440 and 360, day and night, drawer open).
- **Reviews.** `ui-accessibility-reviewer`: rail link focus rings were clipped sideways (fixed with side padding); notices could open under the drawer (fixed, z-index above it); a dead selector removed; two nits left (Escape only works while focus is in the menu; sync chip below 44px, pre-existing). `code-reviewer`: same notice finding (fixed), stale 1366px comments (fixed), and the `organiser-flow.spec.js` header tests that assumed the 1366px bar (rewritten, see above).

---

## Demo people for Cup Taster and Throwdown test events · 4.31.0 · 2026-11-26

**Status: released with the left side menu above as one 4.31.0; its migration `load_demo_roster` is in the cloud (applied 28 Nov; release PR #567, 27 Nov).** Since Seduh ID, every cupper and competitor needs a unique phone, so a rehearsal meant typing eight made-up numbers. A test event's Roster (Cup Taster) and Competitors (Throwdown, before the draw) now have an "Add demo people" card. BTC keeps its own demo loader (`load_btc_demo`).

- **`public.load_demo_roster(org, event)`** (migration `20261130100000`, pgTAP `094`, row in matrix `041`): SECURITY INVOKER, refused unless the event is a Cup Taster or Throwdown TEST event (hints `demo_not_test`, `demo_roster_format`, `demo_event_not_found`). Adds 8 people named "Demo ...", café "Demo Cafe A..H", notes "Demo data (test events only)", phones +44 7700 900101 to 900108 (Ofcom's drama range, never a real subscriber). **Additive and repeatable: nothing is deleted**, an existing entry is left alone, a withdrawn one is reinstated. People are reused by phone, so Cup Taster and Throwdown test events in one organisation share the same 8.
- **Seduh ID safety.** It never calls `link_person_identity`, so no demo person has a Seduh ID; a demo phone cannot be claimed (claiming sends a code to the phone); test-event results already never reach the feed, discovery, a person page or a country page. The Community cap (8) still applies through the normal entry trigger: a test event with a typed entry already on it is refused with the standard cap message once it would pass 8.
- **Client:** `src/core/demoRoster.js` (call, wording, the shared card), used by `rosterScreen.js` and Throwdown's `eventScreen.js`.
- **Not done:** scored Cup Taster or Throwdown demo data (stages, heats, matches); only the roster. The demo people stay in the organisation's People list after the event (named Demo); there is no bulk delete.
- **Reviews:** see the PR (security-reviewer on the migration). Tests: `demoRoster.test.js`, the Throwdown screen test, pgTAP `094` and `041` (not run in the cloud container: no local Supabase stack there; CI runs them).

## Homepage live bar aligned with the header · 4.30.6 · 2026-11-27

- **Why.** On desktop the gold bar's Watch button sat well right of the nav's Start free button, and its left edge did not meet the logo (owner screenshot, 4.30.3).
- **Cause.** The bar put its side padding on the full-width band and capped the inner box at 1360px of content, while `.petrol-nav-bar` caps at 1360px INCLUDING its padding. Inside the band the bar was 80px wider at 1440 and above.
- **Fix.** `landing.css`: the padding moves to `.petrol-live-bar-main` (and the "+N more" list), the same box as the nav bar. Measured in a harness: at 1440, 1920 and 1100 the Watch button's right edge equals Start free's, and the dot's left edge equals the logo's, to the pixel.
- **Version.** 4.30.6, after 4.30.4 (#571) and 4.30.5 (#572) on separate hotfix PRs; rebase `package.json`, the lock, CHANGELOG and STATUS on whichever lands first.
- **Reviews.** No reviewer run: one CSS box change. `vitest` for `src/marketing` and `src/ui/tokens` (809) pass.

---

## Throwdown phone: results first, readable at a glance · 4.30.5 · 2026-11-27

- **Why.** During Throwdown Vol 3 the owner found the phone view hard to scan: Latest results sat under Now playing and each result printed both full names twice, then "X wins · 0 to 1". Option A of three mock-ups (`design/td-phone-results/`, project files), chosen by the owner.
- **What.** `viewerBody.js`: Latest results now comes before Now playing. Each result is the winner's name (large, up to two lines), a score (winner first, so "2\u20131" not "1 to 2"; "Walkover" or "Bye" for those) and one muted line "beat <loser>" cut with an ellipsis. Styles in `audience.css`, tokens only, so day and night both work. The bracket round cards and Now playing are unchanged.
- **Not changed.** The payload, the database, the projector. The winner's name is still set as text.
- **Shipped as a hotfix.** Cut from `main` (not `dev`, which holds the unreleased side menu and demo data) for the 12 to 2 PM break; it follows the all-judges Confirm hotfix (4.30.4).
- **Version.** Patch: polish of an existing screen.
- **Reviews.** CSS and one render function: `vitest` for `src/formats/throwdown` passes with a new test for the order, the winner-first badge and the walkover; checked by eye at 360px, day and night.

---

## Throwdown: Confirm needs every judge · 4.30.4 · 2026-11-27

- **Why.** At the first live Throwdown (BSRC Latte Art Throwdown Vol 3, three judges) a match was confirmed on a single tap and recorded 1-0. Confirm only asked for a strict leader, not for all the judges' votes.
- **What.** Confirm stays off until at least `judge_count` votes are in (an even panel that was level has one more, the tie-break), in the screen (`votes.js` `canConfirm(tallies, judgeCount)`; the card says "1 of 3 votes in. Confirm opens when every judge has voted.") and in the database (`td_confirm_match`, new hint `td_votes_incomplete`, migration `20261201100000_td_confirm_needs_all_judges.sql` with a rollback block). Level votes are still refused first (`td_votes_level`). Scored matches already needed every sheet; walkovers are unchanged.
- **Not changed.** Results already confirmed stay as they are; correcting them is a separate, manual step.
- **Rollout.** Migration pushed to the cloud by hand (merging does not do it), after the event break.
- **Tests.** vitest: `canConfirm` cases (1 of 3, 2 of 3, 3 of 3, even panel, unknown judge count), the Confirm button on the event screen, the refusal wording. pgTAP 072: refused at 1-0 and 2-0 of three judges, accepted at 2-1, accepted at 2-0 of two judges; the one older fixture that confirmed on two of three taps now has all three.
- **Reviews.** Pending (see PR).

---

## Homepage live bar in gold · 4.30.3 · 2026-11-27

- **Why.** The owner saw the "live now" bar on the homepage and found it not eye-catching enough. Option B of three mock-ups, in gold, with square corners (owner's choice).
- **What.** `.petrol-live-bar` in `landing.css`: gold-tint band with a gold edge and soft glow, a gold "Live now:" stamp, a larger event name and a gold Watch button (full width at 360px); the shared live dot takes the bar's gold through a local `--color-accent`. DESIGN.md has a "Gold on the live bar" note: gold's one new role, owner-approved.
- **Not changed.** Markup, the database door and every test. The "Updated N min ago" and format tags in the mock-up are not built (they need `last_activity_at` passed through).
- **Shipped as a hotfix.** Cut from `main` so it does not carry the held 4.31.0 work (side menu, demo roster) while a Throwdown is running; `dev` takes it back through a merge of `main`.
- **Version.** Patch: a visual polish of an existing element.
- **Reviews.** No reviewer run: CSS and a design note only. `vitest` for `src/marketing` and `src/ui/tokens` (809) pass, including the token-drift guard; checked by eye at 1440 and 360.

---

## BTC dashboard night mode, fix against the concept · 4.30.2 · 2026-11-26

**Status: NOT FINAL.** The owner opened 4.30.0 in production and found it incomplete (screenshot): only the cards went dark, text on them was unreadable, and the layout was far from the concept. This is the fix. Owed: the owner's check on the real tablet and phone, a keyboard and screen-reader pass, and a decision on the side menu (below).

- **Root cause.** 4.30.0 put `data-surface="stage"` on the app shell node. The page background and the text colour are set on `<body>`, outside it, so the canvas stayed light, and every element that does not set its own colour inherited body's dark `color`: "Round 2", "Setup" and the standings rows were dark on dark. The tests only checked that the attribute was set, and the preview harness had no shell, so none of it showed.
- **Fix.** The night switch now sets the surface on `<html>`, so canvas, header, text and cards all follow, and `unmount` puts it back. The shell header sits one step off the canvas (`--color-chrome`; the same as the surface in day mode, so day is unchanged). The page is laid out in the concept's order: a top strip (Updated time, night switch), the event name over a mono label, the Next step, the six-phase strip, then two columns (Needs you and Live now beside Standings), then Records and the homepage listing. The six phase cards, which repeated the strip, are folded into "All phases, with their actions" (open by itself when a phase is blocked, so a blocking reason is never hidden). Panels use the hairline box edge.
- **Not done, on purpose.** The concept's left side menu: the real app has a top header with the event links, and a side rail is an app-shell change for every screen, not a dashboard fix. The concept's live On-stage hero and stats row are Phase 2 (they need data the page does not have). Both are listed in `docs/backlog/btc.md`.
- **Preview harness.** `eventDashboardScreen.preview.html` takes `&shell=1` to mount the page inside the real organiser shell, which is how it looks in the app; screens of the page must be checked that way.
- **Tests.** The surface is asserted on `<html>` (and cleared on unmount), the page order and the top strip are asserted, and a stylesheet guard fails if the shell header leaves `--color-chrome`.
- **Reviews.** Pending (see PR).

---

## Behind the Seduh: brought up to 4.30.0 · 4.30.1 · 2026-11-26

- **Why.** The page said v4.22.0; the app was at 4.30.0. Throwdown's scoresheet, Seduh ID and organiser work, and the Petrol freshness and BTC night releases were missing.
- **What.** Two new Kiarong chapters at the top, six entries: "A night console for BTC, and results that stay on screen" (4.29.0 to 4.30.0) and "Throwdown, readied for its first real event" (4.23.0 to 4.28.0). Scoreboard v4.30.1, 67 log entries, 10 Kiarong chapters, latest-chapter link. Throwdown still said as not yet run at a live event.
- **Files.** `bts/index.html`, `CHANGELOG.md`, `STATUS.md`, `package.json`, `package-lock.json`. No code, migration or cloud change.
- **Version.** Patch: copy only. The CI gate needs a bump because an `.html` file changed.
- **Reviews.** `btsPage.test.js` (place, version, entry count, topics, links). No reviewer run: copy only.

## BTC event dashboard: night edition, Phase 1 · 4.30.0 · 2026-11-26

**Status: NOT FINAL.** PR #557 to `dev` stays a draft until the owner's tablet and phone check. Owed: that check; a keyboard and screen-reader pass; a rendered contrast check (the reviewer measured from tokens only).

- **Why.** The owner wants the BTC event dashboard usable in a dim room during a night session, and wants the organiser to see who is level at the cut before the committee sign-off. Phase 1 of `docs/specs/BTC-NIGHT-DASHBOARD-SPEC.md`, built on the Petrol night tokens (4.29.1).
- **What.**
  - `src/core/consoleSurface.js`: night or day is `data-surface="stage"` on `.app-shell-root`, kept in localStorage (read and write wrapped in try/catch), shown as a `role="switch"` toggle.
  - `src/core/needsYou.js`: the `.queue` list, built from the `eventWarnings` data.
  - `src/core/runStrip.js`: the `.runsheet` strip across the top.
  - BTC only, `src/formats/btc/dashboardStandings.js`: top 8, plus 2 from `seedingRows`, with a `.cutline` after the 8th and a draft note. Where 8th and 9th are level on points, a note names the committee rule: the shortest combined preliminary time goes through. The organiser records the order on the Standings screen. The database orders by points only; the dashboard never decides.
  - Freshness: "Updated HH:MM" is the last load time. "Connection lost" shows only when `navigator` is offline. The page does not poll.
  - `eventDashboardScreen.js` and its CSS wire these in. Phase cards still sit under the strip (not replaced yet).
- **Files.** `src/core/consoleSurface.js`, `needsYou.js`, `runStrip.js` (each with a `.test.js`); `src/formats/btc/dashboardStandings.js` (+ test), `eventDashboardScreen.js` (+ test), `eventDashboardScreen.css`; `docs/specs/BTC-NIGHT-DASHBOARD-SPEC.md`; `CHANGELOG.md`, `STATUS.md`, `package.json`, `package-lock.json`.
- **No migration, RPC or new read.** Everything uses data the dashboard already loads.
- **Decisions (owner, 2026-11-26).**
  - No live On-stage hero now. It is written up as Phase 2 in the spec.
  - Night is a toggle switch, not a third mode.
  - Standings ship now as a draft preview.
  - "Watching on phones" and "behind plan" need new data, so they wait.
- **Verification.** Vitest core and btc: 4084 pass. ESLint and Prettier clean. CI was green on earlier heads of this branch; not re-confirmed on the current head. Screenshots taken at 360px and at 1280px in night mode (not committed).
- **Reviews.**
  - `code-reviewer`, pass 1: 1 Important. The freshness bar said "Connection lost" after 90s while online. Fixed: only offline says lost. Pass 2: clean, 1 nit (the level-at-the-cut note stayed after the tie was settled). Fixed.
  - `module-boundary-checker`: clean, 2 nits, both left on purpose: the shell class lookup in the BTC screen; `needsYou` is a second renderer beside `eventWarnings` (it reads the same data, renders its own list).
  - `ui-accessibility-reviewer`, pass 1: the stale freshness finding (same as above, fixed). An is_test finding was WRONG: `renderStatusBand` already draws the is_test mark, so nothing changed. Switch state disagreed with storage after a storage failure (fixed). Pressed state was not visible (fixed with On/Off words). Pass 2: 1 nit, the state word doubled in the switch's accessible name (fixed with `aria-hidden`).
  - `test-auditor`: 1 Important, no negative test for a tie away from the cut (fixed: tests for a tie above, below, and once settled). 4 nits fixed.
  - Not triggered: `security-reviewer`, `schema-guardian`, `scoring-auditor`, `offline-sync-auditor` (no RLS, migration, scoring or outbox change).
- **Version.** Minor (4.29.1 to 4.30.0, `npm version minor --no-git-tag-version`, which also moved `package-lock.json`). The night switch and the standings preview are new things an organiser can use. The CI "Version bump" job runs only on PRs into `main`, so it does not check this PR; the release PR is the backstop.

## Petrol: night console tokens and parts · 4.29.1 · 2026-11-26

- **Why.** The owner asked for a night-mode BTC Event dashboard concept, then to feed what worked back into Petrol (and take Petrol back into the concept). A separate thread builds that dashboard and takes these names as they are, so the tokens land first.
- **What.** `--clr-petrol-975` and `--color-chrome` (stage: under the canvas; paper: the surface step), `--tracking-caps`, and the parts `.eyebrow`, `.queue` (with `.queue-title`, `.queue-detail`, `data-severity="attention"`), `.runsheet` (with `.runsheet-title`, `.runsheet-detail`) and `.cutline` in `vocabulary.css`. "Console parts" section in `preview.html` (paper and stage). `DESIGN.md` "Night console and console parts"; `PDS-CHANGELOG.md` entry. No screen changed.
- **Decisions.**
  - The night console is the existing `data-surface="stage"`, not a third mode.
  - The concept's gold on a tie is dropped (gold is ceremonial); the queue has accent and warning edges.
  - No `.btn-sm`: the concept's small button is not added, since `.btn` already holds the 44px floor.
  - Eyebrow is 12px (`--text-2xs`); the concept used 11px.
- **Verification.** `src/ui/tokens` tests 113 pass (new `consoleChrome.test.js`: chrome and the parts' text pairings at 4.5:1 and the queue edges at 3:1, both modes; the parts reach every page; no raw colour, clip-path or shadow in the new block). ESLint and Prettier clean. The preview rendered in a real browser in paper and stage (checked by eye).
- **Reviews.** `code-reviewer`: clean (one nit, fixed: the "975 used once" check now scans every token file). `ui-accessibility-reviewer`: 1 Important, fixed. The queue's attention edge was colour only, so an attention item now also carries a `.status` mark with a word (contract, preview, DESIGN.md), and 2 nits fixed (runsheet cells get a forced-colours border; the upcoming cell says "Upcoming"). `test-auditor`: 3 Important, all fixed: a missing marker made the "takes tokens" test vacuous, the raw-colour check was hex-only, and the queue edge was not tested where it is set. Fixes were not re-run past a second reviewer; the full suite (8,029 tests) and lint pass. Owed: a keyboard and screen-reader pass once a live screen uses the parts.
- **Version.** Patch: groundwork nobody can use yet. The dashboard that uses it is the minor.

## Tooling: history-intake skill for country-history batches · no version change · 2026-11-25

**Status: NOT FINAL.** Owed: one end-to-end run on new sources (the 2019 to 2022 files, when the owner supplies them). The checker and the misread catch are verified (see Verification); the full skill flow is not.

- **Why.** Past-edition results for the country pages were transcribed by hand, which is slow and error-prone. The owner asked about AI agents on 2026-11-25; this is the second one adopted, after the daily read-only "Seduh cloud drift check" scheduled task in the desktop app (outside the repo, first run all clear). It is an operator tool, not a product feature.
- **What.** New project skill `.claude/skills/history-intake/SKILL.md` (`/history-intake`). It turns an organiser's past results (images, PDFs, pages) into the rounds and template CSVs in the main checkout's gitignored `Handoffs and Specs/country-history/<batch>/`, has a fresh subagent re-transcribe the sources independently to catch misreadings, runs `scripts/country-history/import.mjs` until it passes, writes `QUESTIONS.md` and stops. A load happens only after the owner approves; the cloud load only on the owner's explicit say-so per batch. The main checkout is found with `git worktree list`; the skill stops if `QUESTIONS.md` is missing, so earlier team-identity answers are never skipped.
- **Also.** `CONVENTIONS.md`, "Country history: the owner's runbook": a "0. Intake" paragraph ahead of step 1.
- **Decisions.** The skill forbids `--write-sql` while a permission is still "PENDING". The importer accepts any non-empty `permission_ref`, so the rule lives in the skill's text, not in a guard (found while testing). Real results stay out of git: no `git add -f` on either gitignored path.
- **Verification.**
  - The checker command from the skill, on the approved ACF 2023 to 2026 files: 70 results, 134 rounds, 0 errors.
  - Negative case: a deliberately misread 2024 final score was caught as 2 errors, and nothing was written.
  - Not run end to end on new sources: the original images are not on disk.
- **Reviews.** `code-reviewer`, two rounds.
  - Round 1: 1 Important, fixed. The skill pointed at gitignored `Handoffs and Specs` paths that do not exist in a worktree, so earlier answers would be skipped and a batch lost on cleanup. Fixed by resolving the main checkout via `git worktree list` and stopping if `QUESTIONS.md` is missing. Verified by hand (`ls`); no separate fresh-context checker was run, which the protocol asks for on every 🔴 finding.
  - Round 1 nits, all fixed: a stage/placement mapping table; opponent = clean `team_name`; a real team-identity example replaced by a made-up one; the checker subagent given round names and a match key.
  - Round 2: fix confirmed. One new nit (Prettier pulled a sentence into the table), fixed.
- **Open.** The importer's `permission_ref` check (above) is logged in `docs/backlog/public-site.md`. Not a §14 build-plan task, so there is no task ID.

## CI: Supabase start retries after a failed start · no version change · 2026-11-24

- **Why.** On 2026-11-24 the Playwright e2e job failed twice before any test ran (PR #551 and release PR #552). The image registry answered "Rate exceeded", `supabase start` gave up part way, and the containers it had already started kept their ports (54422, 54424), so the job died on "address already in use". A bare `supabase start` cannot recover from that.
- **What.** New `.github/scripts/supabase-start.sh`: up to three attempts, each failure followed by `supabase stop --no-backup`, removal of any leftover `supabase_*` container, and a 30 s then 60 s wait. Both CI jobs that start Supabase (e2e, and migrations + pgTAP) call it. Both leave out the services no test uses (`studio,postgres-meta,imgproxy,logflare,vector`), so there are fewer images to pull and fewer pulls to be refused. Auth, REST, realtime, storage, mail and Edge Functions still start.
- **Version.** None: CI-only (`docs/versioning.md`, "The CI gate").
- **Reviews.** None run; CI config only. The PR's own CI run is the test of the exclusion names on CLI 3.2.0.

## Petrol: Figma review fixes (stage muted contrast, audience freshness, Timer Reset guard) · 4.29.0 · 2026-11-24

**Status: NOT FINAL.** Owed: the owner's real-venue or TV check of the freshness bar at the stage edge, and a screen-reader pass on the bar's `role="alert"` announcement (unverified; the accessibility review could not check it). Both logged in `docs/backlog/cup-taster.md`.

- **Why.** The Figma review found the stage's muted text below 4.5:1 on the stage surfaces. The audience view also went blank on a dropped channel: the holding card replaced the results, so a venue that lost its connection for a minute saw nothing. Timer Reset sat in the same row as Pause/Resume, so a stray tap could clear a running countdown.
- **What.**
  - **Stage muted text.** `--color-text-muted` on the stage points at a new ramp step, `--clr-petrol-350` (`#82938f`), not `petrol-400`, so no other use of `petrol-400` changes. Ratios before to after: canvas 4.46 to 6.01, surface 4.16 to 5.60, surface-sunken 3.76 to 5.07, gold tint 3.59 to 4.84. Borders (already 3:1 or more) and paper are untouched. `src/ui/tokens/stageMuted.test.js` pins the ratios.
  - **Audience freshness.** New `src/core/freshness.js`, mounted by `core/viewer-shell.js`, so the Cup Taster, BTC and Throwdown projectors and the phone view get it with no format edit. While fresh: a quiet "Updated HH:MM". On channel loss or 90 s of silence: "Connection lost — showing results from HH:MM" (attention mark plus words, `role="alert"` once, warning edge). Results stay on screen under the bar. The holding card now shows only before the first successful read. The display's `.stage-band-live` is hidden while lost. A 30 s quiet heartbeat re-reads the row: timers run only while results are on screen, it never redraws an unchanged row, and it never takes a `requestSeq`. Stage overscan inset added so the bar is not flush at the top edge.
  - **Timer Reset guard** (`src/tools/timer`). Reset is its own row, a `--space-6` gap below Pause/Resume, and asks via `confirmInPlace` while running or paused. Idle and expired reset in one tap. Cup Taster's timing screen has Stop but no reset control, and BTC and Throwdown have no timer controls, so nothing changed there. Note added to `src/tools/CLAUDE.md`.
- **Files.** `src/ui/tokens/colors.css`, `src/ui/tokens/stageMuted.test.js` (new), `src/core/freshness.js` (new), `src/core/freshness.test.js` (new), `src/core/viewer-shell.js`, `src/core/viewer-shell.css`, `src/core/viewer-shell.test.js` (the old "replacing real content" test now asserts the new contract), `src/tools/timer/timerScreen.js`, `src/tools/timer/timerScreen.test.js`, `src/tools/timer/timer.css`, `src/tools/CLAUDE.md`, `src/ui/tokens/DESIGN.md` and `docs/design-system/PDS-CHANGELOG.md` (token entry, written earlier), `docs/backlog/cup-taster.md`, `docs/backlog/README.md`, `STATUS.md`, `CHANGELOG.md`, `package.json` and `package-lock.json` (4.29.0).
- **Version.** Minor (4.29.0): the freshness bar is a new visible capability on every live surface. Not a new format, so no major and no place-name move. No migration; nothing to push to the cloud.
- **Decisions.**
  - New ramp step, not a re-point of `petrol-400`, so the change stays on the stage's muted text.
  - Results stay on screen under the lost bar. The holding card is kept only before the first successful read, when there is nothing to show.
  - The heartbeat takes no `requestSeq`. A heartbeat that bumped it could drop an in-flight realtime read (the sync finding below), so heartbeats are guarded by `pendingReads` and never advance the sequence.
  - No heartbeat behind the holding card. `liveSurfaces` already says nothing ticks there, and supabase-js reports channel drops. Logged as a known limit.
  - Timer Reset uses `confirmInPlace` only while a countdown is running or paused. Idle and expired stay one tap, because there is nothing to lose.
- **Checks.** Verified in the browser preview at 360 px, 375 px and desktop, including a simulated disconnect and a TEST event. `freshness.test.js`, `viewer-shell.test.js`, `stageMuted.test.js` and `timerScreen.test.js` pass (133 tests).
- **Reviews.**
  - `code-reviewer`: 0 important, 2 nits. The lost-alert text was rewritten every 5 s; fixed, with a test. The recovery redraw of an unchanged body: intentional, left.
  - `module-boundary-checker`: 0 important, 1 nit. `core/feedback.js` was missing from `src/tools/CLAUDE.md`; added.
  - `ui-accessibility-reviewer`: 1 important, fixed: the freshness bar sat flush at the stage's top edge; inset added. 1 nit (comment), fixed. Screen-reader announce-on-insert of the `role="alert"` bar unverified: owner or device check owed.
  - `test-auditor`: 3 important, all confirmed by mutation, all fixed: the silence path did not prove the phone badge; the 90 s threshold was asserted only as an inequality; Reset had no negative case. 2 nits, fixed.
  - `offline-sync-auditor`: finding 1 real, fixed: a heartbeat that bumped `requestSeq` could drop an in-flight realtime read; now guarded by `pendingReads`, with no seq for the heartbeat. Finding 2, not fixed on purpose: no heartbeat behind the holding card (known limit). Finding 3, pre-existing, not fixed: a first-read timeout leaves "Connection lost" until a publish event. Both in the backlog. Nit (unhandled rejection from the heartbeat), fixed with `.catch`.
- **Follow-ups.** The owed checks above, and the two backlog items in `docs/backlog/cup-taster.md` ("Known open items from Petrol Figma review fixes").

## Throwdown: event dashboard routed, organisers vote on the Matches page · 4.28.0 · 2026-11-22

**Status: NOT FINAL.** PR stacked on #544 and #543 (merge in order). Open: the full Playwright suite was not run in this worktree (no `.env`), so `throwdown-event` and `throwdown-scoresheet` first run in CI; the owner's tablet check before 27 Nov.

- **Why.** Phase B built the run-sheet dashboard but left it unrouted. Throwdown's event home `#/events/:id` now shows the dashboard, as BTC's does: next step, phases, needs attention, live links. **Organisers now vote on the Matches page** (`#/events/:id/throwdown/matches`): setup, draw, vote cards and bracket moved there, so the event home is the run-sheet dashboard, not the console.
- **What.**
  - `main.js`: `#/events/:eventId` for Throwdown mounts `mountThrowdownEventDashboardScreen` (now passed `audienceLinks`). New route `#/events/:eventId/throwdown/matches` mounts `mountThrowdownEventScreen` with the outbox handlers.
  - `eventSections.js`: Throwdown's section nav gains a Matches link between Event home and Results; `/throwdown/matches` maps to `matches`.
  - Tests: `main.test.js` (+55) and `eventSections.test.js` (+18) pin the routes and the nav. e2e: `throwdown-event` checks the dashboard, opens Matches, and after the first quarter-final checks "2 of 4 decided" from Event home; `throwdown-scoresheet` opens `/throwdown/matches`.
- **Files.** `src/main.js`, `src/main.test.js`, `src/eventSections.js`, `src/eventSections.test.js`, `tests/e2e/throwdown-event.spec.js`, `tests/e2e/throwdown-scoresheet.spec.js`, `src/formats/throwdown/CLAUDE.md`, `STATUS.md`, `CHANGELOG.md`.
- **Version.** Minor (4.28.0): a new organiser screen (the run-sheet dashboard) is now reachable. No migration; nothing to push to the cloud.
- **Checks.** `npm test` (7980) and lint pass. Playwright: the 4 failures seen in the full suite were environment (no `.env` in this worktree), not Throwdown.
- **Reviews.**
  - `module-boundary-checker` (haiku): clean. Two 🟣 pre-existing, logged not fixed: `core/errors.js:13` holds `throwdown_participants`; `organiserHome.js:10` imports `MIN_JUDGES` from `formats/btc`.
  - `code-reviewer`: one 🔴, fixed. `tests/e2e/throwdown-scoresheet.spec.js` still opened the old event-home address; now `/throwdown/matches`.
  - `ui-accessibility-reviewer`: no 🔴. Two 🟡 nits, left for a follow-up: `aria-current` appears on both the breadcrumb span and the Event home pill on the dashboard; the dashboard's bottom "Event screens" nav repeats the bar's Matches and Results links.
  - `test-auditor`: no 🔴, three 🟡 nits, all fixed: the Throwdown handlers are now asserted through a spy, `audienceLinks` is asserted by value, and the dashboard's sign-in gate has its own test.
- **Follow-ups.** The two 🟡 nits above (not yet in `docs/backlog/`). Extracting the dashboard shell to core is already logged in `docs/backlog/btc.md`.

## Throwdown: event dashboard, Phase B (not routed yet) · no version bump · 2026-11-22

**Status: done, on #543. Not routed yet:** Phase C wires `#/events/:id` and the matches console.

- **Why.** Throwdown's organiser screen gets BTC's run-sheet dashboard on the core kit. Copied, not shared: `src/core/` was out of scope.
- **What.** `eventDashboardScreen.{js,css,preview.html,test.js}` (new, 24 tests). `loadData` lets the preview and tests supply data offline. Preview page is in `PAGES_THAT_LINK_IT`.
- **Reviews.**
  - `code-reviewer`: clean (2 nits).
  - `module-boundary-checker`: 1 Important, the shell duplicates BTC's (intentional this phase; should move to core). 2 nits: `safeText`, slug helper duplicated.
  - `test-auditor`: 2 Important (CSV-on-mount and cross-event live check unpinned), both fixed; 1 nit fixed.
  - `ui-accessibility-reviewer`: 1 Important, core `describeError` shows save-error copy for a missing event (shared with BTC; follow-up); 1 nit fixed.
- **Follow-ups.** Extract the dashboard shell to core. Core `describeError` wording for "no event" and "connection lost". Move `safeCell` and the slug helper to core. None is in `docs/backlog/` yet.

## Throwdown: undo a confirmed match, and the vote screen survives a dropped connection · 4.27.0 · 2026-11-21

**Status: done, PR open against `dev`.** Migration pushed to the cloud on 2026-11-21 (verified: policies, grants, the guard). Code, tests and the review rounds are finished. Not final yet: the migration `20261129100000_td_reopen_match.sql` is NOT in the cloud. Push it with `apply_migration` after the PR merges and BEFORE the release reaches `main`: `loadThrowdown` now reads `td_match_reopens`, so the event screen fails to load against a cloud database without it. Also owed: the Playwright `throwdown-event` undo step (not run locally, no `.env` in the worktree, so CI is its first run), and the owner's tablet check of Undo and the offline screen before 27 Nov.

- **Why.** The Throwdown event is on 27 Nov. Two ROADMAP open items would bite on the day: an organiser who tapped the wrong winner had no way to fix it ("Corrections after a confirm"), and fully offline the vote screen was lost after one tap.
- **Undo rules (owner decisions, 2026-11-21, all four recommended answers).**
  - Allowed until the next round starts. Later rounds, including the 3rd place match and the Final, are removed and rebuilt by `td_advance` when the match is confirmed again.
  - Votes and score sheets are kept. For a level scored match, the organiser's pick is removed.
  - Every undo is recorded in the new table `td_match_reopens` (kind, winner, confirmed time, positions, rounds removed, who, when) and shown as a Corrections card on the results page.
  - Published results are untouched. The confirm step reminds the organiser to publish again.
  - Refusals: `td_match_bye`, `td_next_round_started`, `td_third_place_changed` (a semi-final loser was withdrawn or restored since, which would add or drop the 3rd place match), `td_leader_changed`.
- **Offline.**
  - A failed refresh keeps the last loaded screen and the device's waiting taps (re-read from the local queue).
  - "No connection…" is shown only for a connection failure (timeout, no code, transient non-PGRST code). Any other error shows its own words.
  - The screen reloads on the browser `online` event.
  - `refreshSoon` now returns the running reload to a caller that joins it.
  - An offline-queued undo hides the later rounds it will remove (`matchesAwaitingUndo`). Without that, the next round stays playable and its taps are dropped as "event not found".
- **Client mirror.** `src/formats/throwdown/reopen.js`: `reopenState`, `reopenWords`, `matchesAwaitingUndo`. UI: "Undo result" on each undoable match in the Bracket card (its aria-label names the match), two taps ("Yes, undo" / "Keep result"), "Undo waiting to sync." while queued.
- **Migration.** `20261129100000_td_reopen_match.sql`: `td_reopen_match` (SECURITY DEFINER, `app.td_guard`, advisory lock, idempotent through `processed_operations`) and the table `td_match_reopens`. Rollback block run in a transaction (`schema-guardian`).
- **Tests.**
  - pgTAP `093` (83 assertions). Matrices updated: `040` (table), `041` (RPC), `056` (window lock).
  - Full `npm run db:test` passes. `079`, `085` and `089` print pre-existing plan-count notes.
  - Unit: `reopen.test.js`, `eventScreen.test.js` (undo, offline, focus, race), `resultsScreen.test.js`.
  - Full vitest: 7806 pass, except `src/marketing/countryScreen.test.js`, a known flaky test fixed by open PR #536.
  - Playwright `throwdown-event` gains an undo-the-Final step. Not run locally.
- **Files.** `supabase/migrations/20261129100000_td_reopen_match.sql`, `supabase/tests/093_td_reopen_match.sql`, `040`, `041`, `056`; `src/formats/throwdown/` `reopen.js` and `.test.js`, `eventScreen.js` and `.test.js`, `eventScreen.css`, `resultsScreen.js` and `.test.js`, `data.js`, `words.js`, `outboxHandlers.js`; `src/admin/adminErrors.test.js`; `tests/e2e/throwdown-event.spec.js`; `src/formats/throwdown/CLAUDE.md`; `ROADMAP.md`; `STATUS.md`; `package.json` and `package-lock.json` (version).
- **Reviews (three rounds, the CLAUDE.md maximum).**
  - `schema-guardian`: clean (rollback run in a transaction).
  - `security-reviewer`: clean (probes as anon, another org, both orgs, the window lock).
  - `module-boundary-checker`: clean on this change. One 🟣 pre-existing, logged only: `core/errors.js` names format keys.
  - `code-reviewer`: no 🔴. Two 🟡, fixed: non-network errors were shown as "No connection"; the queued-undo rule was written twice.
  - `offline-sync-auditor`: round 1 🔴, fixed: an offline-queued undo left the next round playable, so its taps were dropped as "event not found" (`matchesAwaitingUndo`). Its 🟡 matched `code-reviewer`'s and was fixed. Round 2 clean.
  - `scoring-auditor`: round 1 🔴, fixed: the rebuild re-read withdrawals, so an undo could add or drop the 3rd place match. Fixed by `td_third_place_changed`, tested in both directions. One 🟡 (a refusal's wording promised a step that could not happen), fixed. Round 2 clean, one 🟡 on the rebuild wording, fixed.
  - `ui-accessibility-reviewer`: round 1 🔴, fixed: "Keep result" and a refused undo dropped focus to `body`; focus now returns to Undo result. Round 2 found the variant where the refusal removes the button; fixed by focusing the Bracket heading. Round 3 found the variant during an in-flight reload; fixed by `refreshSoon` returning the running reload, with a test verified to fail without the fix. One 🟡 (corrections list overflow), fixed.
  - `test-auditor`: two 🔴, fixed: later-round sheet and walkover clauses were untested in SQL (mutations survived), and the Keep-result test's recorder could never observe an RPC. Three 🟡, fixed: confirmed time was checked only for presence; the rebuilt 3rd place pairing was unchecked; one test title overclaimed. The three SQL mutations are now caught.
  - The 🔴s were reproduced (SQL script, code trace, or surviving mutation) and each now has a test. Independent-checker agents were not run for them.
- **Known limits.**
  - Undo is not on the projector or phone. They show the corrected result on the next publish.
  - Withdrawing the winner of a re-confirmed semi-final can still mean no 3rd place match, by the existing both-losers-active rule (owner rule, not changed).
  - The round 3 UI fix (in-flight reload) has had no reviewer pass after it.
- **Version.** 4.27.0 (minor: a new usable capability, Undo result; 4.26.0 went to the Throwdown projector release). `package.json` and `package-lock.json` bumped on this branch.

## Throwdown projector on the shared projector kit · 4.26.0 · 2026-11-21

**Status: released as 4.26.0 (minor, #539).** CI passed, including `dev-throwdown`. Not final: the owner's TV check (24 to 25 Nov) is outstanding. No migration.

- **Why.** BTC already had a stage projector (page loop, result moments, champion screen). Throwdown needed the same behaviour. Copying BTC's code a second time would repeat the v4.x defect the module boundary exists to stop (CLAUDE.md, handoff §6), so the parts that are not BTC-specific moved into `src/core/`, and Throwdown's own pages stay in its format folder.
- **Shared kit (`src/core/`).**
  - `stageMatchCard.js` (`renderSide`, `renderVs`, and their CSS) moved out of BTC. Classes renamed `btc-stage-side/vs/points/chip(s)` to `stage-*`. BTC's markup and look are unchanged.
  - `stageLoopScreen.js` (`createLoopScreen`): the page loop with its ring.
  - `stageNewResults.js` (`detectNewResults`).
  - `stageChampionScreen.js` (`createChampionScreen`), 60 s.
  - `stageProjector.testkit.js` (`describeProjectorContract`), a shared test contract. Renamed from `stageProjectorTestKit.js` (review nit, see Reviews).
  - Recipe "Adding a projector to a format" in `src/core/CLAUDE.md`.
  - **Not moved (deliberate).** BTC's and Cup Taster's idle loops, and BTC's own champion and new-result code, still live in their formats. Owner: a tidy-up after 27 Nov.
- **Throwdown projector.**
  - Page loop of 10 s pages with a ring: Meet the competitors, How it works; Up next, the round page, Still in, Path to the final, Latest results.
  - 8 s moments: Result recorded, Round is set.
  - Champion screen with a podium and the footer "Congratulations to all N competitors".
- **Payload (`liveSession.js`).** Added `upNext` and `thenNext` (in bracket order), match number, `roundLabel`, `roundPhase`, `roundSize`, `role`, `confirmedAt`, a per-side route, `stillIn`, `competitorNames` and `judgedRounds`.
  - **Owner note:** `competitorNames` puts the active competitors' names in the public live payload before Round 1, because the Meet the competitors page needs them.
  - **D8 holds.** A scoresheet match still carries no score, total, judge count or rule. Its "Match n" is the match's position in the bracket, which is structure, not a score.
  - The phone body is untouched.
- **Tests.** 373 Throwdown and core stage unit tests pass. A full unit run before the last small fixes had 2 failures: the `components.test.js` page list (fixed) and `countryPagesPlugin.test.js`, flaky under load and passing alone. Lint and Prettier are clean.
- **Not run.** Playwright `dev-throwdown` (needs `.env`, not in the worktree). Two specs were updated for the new screens: `tests/e2e/throwdown-event.spec.js` and `throwdown-scoresheet.spec.js` (selectors, and 25 s timeouts for the moment before the champion). CI is their first run.
- **Visual check.** Harness `src/formats/throwdown/projectorSurface.preview.html` (`?s=<scenario>&page=N`), screenshotted at 1920×1080 and 360 px with Playwright chromium. Not checked on a real TV or tablet; the owner's TV check is owed.
- **Reviews** (one full pass, owner's Definition of Done):
  - `module-boundary-checker` (Haiku): no import or branching leaks into core. Important: BTC keeps its own copies of the loop and champion. Recorded as intentional per scope, not fixed. Nits: test kit renamed to `.testkit.js` (fixed); names of formats in core comments (left); round names in three places (left).
  - `test-auditor`: Important: the scoresheet "Match n" number, read against D8. Answered as intentional: D8 forbids score, total, judge count and rule; a match's position is structure. Wording in `CLAUDE.md` and `projectorMoments.js` corrected; a 4-match scored quarter-final test added that checks every page. Five nits fixed: the testkit asserts the screen exists, timers are asserted, one test retitled, ring selector, guard test.
  - `ui-accessibility-reviewer`: Important: "Meet the competitors" clipped 16 names at 360 px. Fixed (smaller roster rows at narrow widths, re-shot, all 16 visible). Nits left: long names ellipsised on the round page (full name shown on Up next and in moments); champion and Up next footers cut at 360 px (core footer rule); "competitor/s" title breaks at 360 px; heading order on the Path and Latest pages. Pre-existing, logged: band wordmark overlap at 360 px.
  - `code-reviewer`: no Important, no D8 leak. Nits fixed: old-payload guard (tested); `where` shadowing. Nit left: the semi-final loser's label differs before and after the 3rd place round exists. This follows the owner's rule ("Plays for third place" only once that match exists).
- **Follow-ups.** Owner TV check 24 to 25 Nov. CI's first run of the two Throwdown Playwright specs. The BTC and Cup Taster tidy-up above (after 27 Nov).

## Throwdown: vote cap (a match takes no more taps than judges) · 4.25.1 · 2026-11-20

**Status: done.** Code merged to `dev` as #531 (commits `93c043a`, `68fa9e3`, `e29b89a`) and the owed-review follow-ups as a second PR (below). The migration is applied to the cloud project. No release yet: the screen reaches production with the next `dev` to `main` release.

- **What changed.** `td_cast_vote` now refuses a tap once a match has as many votes as the event has judges (`td_settings.judge_count`), with hint `td_votes_full`. The one exception is a tie-break: when every judge has voted and the votes are level, ONE more vote is allowed. The organiser's vote screen disables Vote at the cap, including taps still queued on the device.
- **Why.** A double tap or a second device could show "5 of 3 votes in". The 2026-11-03 decision ("judge count stays advisory", so an extra tap could break an even panel) let the count run past the panel. A reviewer flagged that the cap reverses that recorded decision. **Owner decision 2026-11-20, superseding 2026-11-03:** a match takes no more taps than judges, plus one tie-break vote, and only when the panel has fully voted and is level. The tie-break judge is the only way past the panel size, so the cap keeps the count honest and still lets an even panel be settled.
- **Migration.** `20261128100000_td_vote_cap.sql` replaces `td_cast_vote` (same signature, `security definer`, `search_path ''`, execute to `authenticated` only). Rollback block run in a transaction. Applied to the cloud with `apply_migration` on 2026-11-20 and verified: the function body has the cap, the grants are as above.
- **Known limit, accepted (ROADMAP).** `td_undo_vote` takes back the newest vote for a slot whoever cast it. An offline device whose queued tap is refused at the cap, and whose queued Undo then lands, removes another device's vote. Logged, not fixed.
- **Tests.** pgTAP `072` gains 11 assertions (the cap, the tie-break, the queued-tap path, the hint). Full `npm run db:test`: 6288 of 6288 pass. Unit: 7729 of 7729 pass. CI first failed on `src/admin/adminErrors.test.js` (the new hint was not classified as a Throwdown hint, so the console would have shown it wrongly); fixed in `e29b89a`.
- **Files.** `supabase/migrations/20261128100000_td_vote_cap.sql`, `supabase/tests/072_throwdown.sql`, `src/formats/throwdown/eventScreen.js` and `eventScreen.test.js`, `src/formats/throwdown/words.js`, `src/admin/adminErrors.test.js`, `src/formats/throwdown/CLAUDE.md`, `ROADMAP.md`.
- **Reviews.** `schema-guardian`: clean (rollback run in a transaction). `security-reviewer`: clean on both commits. `code-reviewer`: 1 Important, resolved by the owner's decision above (the cap reversed a recorded decision; docs updated to the tie-break rule). 3 nits: a test for the queued-tap path added; "every judge has voted" added to the status wording; the offline refused-tap-then-Undo case recorded as an accepted limit in ROADMAP.
- **Owed reviews, run 2026-11-20 (no 🔴 from any).** `ui-accessibility-reviewer`: one 🟡, fixed (the reason Vote is off was not linked or spoken: each Vote now has `aria-describedby` on the note, and the tap that fills the panel says "Every judge has voted."). `module-boundary-checker`: one 🟡, fixed (the cap rule moved from `eventScreen.js` into `votes.js` `voteState`); one 🟣 logged only (`core/errors.js` gating copy keyed by format). `scoring-auditor`: 5,415-case screen/database parity with 0 mismatches; same 🟡 as the boundary check, fixed, now held by `votes.test.js` over every split of every panel size; one 🟣 fixed (`votes.js` named pgTAP 071 for 072). `offline-sync-auditor`: one 🟡, fixed (a queued double tap past the cap on an odd panel read "plus the tie-break vote"; the screen now names taps past the limit as ones that will be refused, and the ROADMAP limit now covers one device too); one 🟣 pre-existing, logged in ROADMAP (fully offline, the vote screen is lost after one tap). `test-auditor`: three 🟡, fixed (older data past the cap was untested and its wording contradicted itself; no case for an even panel at 2-0, in pgTAP or on screen); one 🟡 structural, answered by the `voteState` parity test.
- **Follow-up tests.** `votes.test.js` (+6, including every split for 1 to 15 judges against the SQL rule), `eventScreen.test.js` (+4: even panel at 2-0, more votes than judges, `aria-describedby`, the spoken reason; the queued-tap case now also covers a tap past the cap), pgTAP `072` (+6: an even panel at 2-0 refused, a level match already past the cap refused).
- **Version.** 4.25.1 (patch: a fix to a shipped format, no new capability). `package.json` bumped here on `dev`, where 4.25.0 already sat.

## Country Share-to-story tests: wait on the outcome, not on ticks · test-only · 2026-11-20

**Status: done** (test change, reviews, full-suite runs). No version bump: test-only, no shippable change.

- **Symptom.** Three flakes on 2026-11-20: two local full-suite runs and one CI run on the release PR (#534). The failing tests were in `src/marketing/countryScreen.test.js`, the Share to story cases.
- **Cause.** `loadFlagUrl` (`src/core/countryFlag.js`) dynamic-imports the flag SVG, so how long the picture draw takes varies with machine load. The tests flushed a fixed two `setTimeout(0)` ticks, which was enough on an idle machine and not under load.
- **Fix.** The tests now wait on the outcome: `vi.waitFor` on the `.country-share-note` text (a `settled(words)` helper), and on `.country-champ` in the retry test. The Share case also asserts `aria-busy` is cleared once the note appears. The screen is unchanged: there is no real race in the code, only in the test's timing.
- **Left alone.** `profileShare.test.js` also uses fixed ticks, but it has no flag loader and only awaits microtasks, so it has no load-dependent step to race.
- **Files.** `src/marketing/countryScreen.test.js` only.
- **Proof.** The file ran 30 times with 6 in parallel, zero failures. The full suite ran twice: 300 files, 7765 tests, green. Mutating the "Picture saved" wording makes the test fail, so the assertion is live.
- **Reviews.** `test-auditor`: no 🔴. Two nits: one declined (the `waitFor` budget is capped by the 5 s test timeout, so a longer budget would not help), one applied. `code-reviewer`: no findings.
- **Open follow-up.** None.

## Throwdown scoresheet: range inside the box, Petrol field errors · 4.25.0 · 2026-11-20

**Status: done** (code, tests, reviews). Owner feedback on the sheet form: the red edge on a wrong value was easy to miss, and the "0 to 6" line under each label took space.

- **What changed.** Each score box shows its range inside, after the number ("5 / 6", like the paper sheet; `aria-hidden`, the input's name still says "0 to 6"; never a placeholder, which Petrol rules out). The "0 to 6" line is gone. The line under a wrong box and the sheet's own error now use Petrol's `.form-field-error` (red, with its "!" mark) instead of plain text, beside the existing 2px danger edge. A blank line rejected on Save now gets its own error line too, not only the red edge. Filling the box red or thickening the edge was considered and left out: both depart from Petrol's one field-error pattern.
- **Files.** `src/formats/throwdown/scoreEntry.js`, `eventScreen.css`, `eventScreen.test.js`.
- **Checks.** Lint, Prettier, Throwdown unit tests (154) green. Measured at 360px on a static render with the real token and Throwdown CSS: no horizontal scroll, the suffix sits inside the box's right edge, the invalid box shows the 2px danger edge and the "!" error line (screenshots timed out in the browser pane, so measured by script).
- **Reviews.** `ui-accessibility-reviewer`: no 🔴; contrast of the suffix 13.3:1 light / 6.7:1 dark; two nits fixed (blank lines on Save get their own error line; no spare 4px under a valid line); one 🟣 pre-existing: screen readers may read Petrol's "!" mark aloud before the message (shared `feedback.css`, not changed here). `code-reviewer` (also test and boundary): no 🔴; one nit fixed (two redundant declarations removed).
- **Owed.** The owner's look on a real tablet.

## Throwdown: edit a competitor · 4.25.0 · 2026-11-20

**Status:** PR open against `dev`. No migration, nothing to push to the cloud, no version bump (the release PR takes it). Owed: the Playwright `throwdown-event` step (a café edit) was **not run locally** (no `dist` build and no `.env` in the worktree), so CI is its first run.

- **What changed.** Each Throwdown competitor row has an **Edit** button (`eventScreen.js`, `competitorsCard`) opening an inline form for the name, the phone (with its country) and the café or team, before and after the draw. One row is in edit at a time; Save, Cancel (focus returns to that row's Edit) and Escape work; busy is read-only plus `aria-disabled`, never native `disabled`; a refusal sits under its own box with `aria-invalid` and the typed values are kept. It saves through `core/registry.updateRosterEntry` (the format-neutral `update_roster_entry` RPC, one atomic write of person and entry). A phone that belongs to another person names them (P0002); an unchanged stored phone is checked for shape only; a changed phone asks for the Seduh ID link again; an entry with no person edits name and café only.
- **Why email and bib ride along.** The RPC REPLACES email and bib with what it is sent, and this form shows neither. A person shared with a Cup Taster event in the same organisation has an email, so the form carries the stored email and bib in its draft (`data.js` now selects `person_id` and `bib` on entries); sending nothing would have wiped them.
- **Published results.** When the entry is named in the published results, the form says so and warns that changing the name or café drops the result from their Seduh ID profile until the results are published again; the success sentence repeats it. Other edits say the audience screens and any published results show the new details **the next time they are published** (an edit does not itself re-publish the live session).
- **Module boundary.** The format-neutral edit logic moved from Cup Taster's `rosterScreen.js` into `core/registration.js`: `phoneProblem` takes `storedPhone`; `tooLongProblem`, `validateEdit`, `buildEditFields`, `describeRegistrationEditError`, `initialEditDraft`, `savedEditSentence`, `isEntryInPublishedResults`, `matchFieldsChanged` and the two published-results sentences. Both formats call them and keep only their own words and fields. Cup Taster's exports and behaviour are unchanged (its tests pass untouched); its `maxlength`s now read `REGISTRATION_LIMITS`. Two backlog items in `docs/backlog/cup-taster.md` are closed. One wording now serves both formats ("until you republish"); Throwdown's own first draft said it differently and was changed to match.
- **Left as it is (logged, not fixed here).** The save sequence (validate, write, re-link, refresh) is still written once per screen, because busy, refresh and error handling differ (module-boundary 🔴 F1 was met by lifting the decisions and the sentence, not the sequence). The add-path builders and the edit form's input handlers are similar in both formats (nits). Cup Taster's edit form uses native `disabled` while busy and its café label is not visible-text-first (pre-existing, same as the review's 🟣 items). Parked Edit buttons do not say why they are inactive (nit).
- **Tests.** Unit: `core/registration.test.js` (the lifted helpers, including an unchanged value that fails shape is still refused); `competitorForm.test.js`; `eventScreen.test.js` ("editing a Throwdown competitor": name and café, phone change and re-link, clash message under the phone box with values kept, unchanged old-shaped phone, blank name and phone, cap, published warning and the described-by link, no-op published, Cancel, one row at a time, busy keeps focus, after the draw, no-person entry, person not loaded); Cup Taster's `rosterScreen.test.js` unchanged. Playwright `throwdown-event` gains one café edit (not run locally). 360px checked in `eventScreen.preview.html` (no horizontal scroll, 44px buttons).
- **Reviews.** `code-reviewer`: clean (it confirmed email and bib cannot be wiped and Cup Taster is unchanged). `module-boundary-checker`: 🔴 F1 (save flow and sentence duplicated; the sentence had already drifted in wording and `detailsChanged` was computed two ways): fixed by lifting `savedEditSentence` and using `matchFieldsChanged` on both sides, the sequence deliberately left per screen; nits N1 (`initialEditDraft` duplicated) fixed, N2 (the add form's caps loop) fixed, N3, N4 logged; 🟣 two pre-existing items logged. `ui-accessibility-reviewer`: 🔴 the café box's accessible name did not start with its visible label (WCAG 2.5.3): fixed ("Café or team (optional) for X"); nit that the published-results note was not tied to the boxes: fixed (`aria-describedby`); nit on parked Edit buttons logged. `test-auditor`: 🔴 an unchanged stored phone that fails shape was untested (mutation survived): fixed with a test; nit on the generic error text: fixed with an exact assertion; nit on the e2e step not checking the saved café: left (the row does not show the café). 19 source mutations run, 17 caught at the time, the two survivors are the ones fixed. The independent-checker agent was not run for the two fixed 🔴 findings: each was reproduced by reading the source or a surviving mutation, and now has a test.
- **Process note.** The `test-auditor` restored mutated source files from backups taken before a later edit of mine and silently reverted three of them; it showed up as 49 failing tests, and the edits were re-applied. A parallel reviewer that mutates files must not run while the tree is being edited.

## Throwdown on the Seduh ID profile (step 2) · 4.24.0 · 2026-11-20

**Status:** PR open against `dev`; migration `20261127120000_seduh_throwdown_profile.sql` is NOT pushed to the cloud (the main session does that after merge).

- **What changed.** A claimed person's profile now shows their published Throwdown place (e.g. 3rd, Semi-finals, "Throwdown") and their knockout record ("5 won · 1 lost", opponents named only when allowed). `app.seduh_recorded_rows` and `app.seduh_published_matches` accept `throwdown` beside `cup_taster` (same one-name-one-roster-entry rule, same dispute, test-event and visibility rules; results-page links and discovery search follow). New internal `app.seduh_knockout_record` reads the `matches` list of the published payload ONLY (never `td_*`); `public_seduh_profile` calls it when `vis_knockout_record` is public. Cup Taster output is identical.
- **Payload.** A full-scope Throwdown publish adds `matches` (`{round, sides:[{name, cafe, winner}]}`): played matches only (walkovers, byes, undecided matches left out, the 3rd place match in). A match with a side the standings leave out (a withdrawn non-podium competitor) is left out so that name appears nowhere. Owner answers 2026-11-20: joint 3rd for the semi-final losers when no 3rd place match; walkovers do not count; 3rd place match counts.
- **For the owner to confirm at review (not asked separately):** "This isn't mine" on a Throwdown result also hides that event's knockout matches, and stops the person being named as an opponent in others' records for that event.
- **Known limits.** A withdrawn non-podium competitor gets no record, and their opponents lose that win (privacy over completeness). `seduh_recorded_rows` runs twice per profile view. Podium-only publishes carry no matches (zeros).
- **Tests.** pgTAP `092` (41: ACL, results, record counting, malformed `matches`, every opponent-naming condition, disputes, test/unpublished events, no ids, Cup Taster unchanged); the `062` allow-list gains the new reader; unit tests for `matches` and the door shape. Rollback block run in a transaction against the built database: previous bodies restored, new function dropped, profile still answers. Full `db:test`: all files pass (089 prints a plan-count note that predates this change and passes).
- **Reviews.** `schema-guardian`: clean. `security-reviewer`: 🔴 `matches` named a withdrawn non-podium competitor the standings deliberately omit (reproduced with a failing test before the fix; fixed in `playedMatches`; the independent-checker agent was not run, the failing-test reproduction stands in). `code-reviewer`: clean. `module-boundary-checker`: two nits (a redundant literal: fixed; a comment on redemption: fixed). `test-auditor`: two Important (the both-sides-are-me guard and the test-event filter of `seduh_published_matches` untested: fixed, the first with a mutation run that turns 4 assertions red) and three nits (result-key check on all rows: fixed; the cap cases and the payload-hash wording: left). `ui-accessibility-reviewer`: not run, no UI changed (the page already drew place, format and the knockout section).

## Throwdown: publish results (Seduh ID feed, step 1) · 4.24.0 · 2026-11-20

**Status: NOT FINAL.** Built on the Throwdown worktree branch (`claude/throwdown-publish-results-8a8ad7`, uncommitted at the time of writing). Definition-of-Done items outstanding: the Playwright `throwdown-event` spec (its test-event refusal assertion) was **not run locally** (no `.env` in the worktree), so it must pass in CI or with the owner's env; the owner's check of a real publish before 27 Nov; and the independent-checker step for the 🔴 findings (see Reviews). **No version bump** (the release takes it), **no migration, no RLS/RPC change, no cloud push.** `publish_event_results` already exists in the cloud (it is how Cup Taster publishes). Owner request 2026-11-20, so the Seduh ID archive feed can create identities from Throwdown competitors. No §14 task ID; logged by title.

- **What changed.** The Throwdown results screen gets a "Public results" card. An organiser publishes a finished event (or updates or unpublishes it); the card shows the state, the scope choice and, for a test event, says why it cannot publish and offers no button. Full standings is the default; "podium only" is the alternative. Publish re-reads the event fresh, so a stale bracket on screen cannot publish stale names.
- **Why a payload at all.** The archive feed (`app.seduh_feed_slots_internal`) reads only `podium` and `standings`, and only each element's trimmed `name` and `cafe`, matched against the event's entries. A Throwdown payload with the same two arrays is enough for the feed to create identities exactly as it does for Cup Taster. Until now Throwdown had no payload, so no competitor could reach a profile.
- **The builder.** `src/formats/throwdown/resultsPublishing.js` is pure (no reads, no clock). Payload keys: `format, eventName, city, venue, eventDate, competitors, rounds, podium[{rank,name,cafe}], standings[{place,name,cafe,round}], notListed`. No score and no time: a knockout has neither, so the keys are left out rather than sent as null.
- **Places.** A knockout places people by the round they lost in, shared within a round (competition ranking: 1, 2, 3, 4, 5, 5, 5, 5, 9). Champion 1, runner-up 2. A played 3rd place match gives 3rd and 4th. **Assumption to confirm (owner):** with no 3rd place match, the two semi-final losers **share 3rd** (both on the podium), the usual knockout convention. A bye is never a placing; a walkover loser lost that round.
- **Withdrawals.** A withdrawn podium finisher is still listed, so the podium and the standings never disagree. Any other withdrawn competitor is left out of the standings and counted in `notListed`, as Cup Taster does.
- **Blockers.** Publish is offered only once there is a champion and any 3rd place match is decided, so a podium is never published half-known. The blocker words say which one is missing.
- **Marketing sheet.** `src/marketing/resultsSheet.js` prints no Score or Time columns for `format: 'throwdown'`, and adds a knockout footnote. `resultsScreen.js` shows a dash in the score cell when there is no score.
- **Files.** New: `src/formats/throwdown/resultsPublishing.js` (+ `.test.js`), `src/formats/throwdown/publishCard.js` (+ `.test.js`). Changed: `src/formats/throwdown/resultsScreen.js`, `eventScreen.css`, `src/marketing/resultsScreen.js` (+ `.test.js`), `src/marketing/resultsSheet.js` (+ `.test.js`), `tests/e2e/throwdown-event.spec.js`.
- **Tests.** `resultsPublishing.test.js` (places, joint 3rd, byes, walkovers, withdrawals, blockers, payload keys); `publishCard.test.js` (test-event refusal, status-check failure shows "Check again" rather than "not published", abort guard (two tests), focus restored after each press, fresh re-read at publish, unpublish); marketing sheet and screen cases; Playwright `throwdown-event` asserts the test-event refusal (not run locally). Full vitest suite and eslint green. One unexplained single flaky run of an unidentified test in `src/formats/throwdown` + `src/marketing`; it then passed three times (logged below).
- **Reviews.** Four reviewers ran in parallel on the change; each finding below is marked fixed, intentional, or left.
  - `code-reviewer`: no 🔴. 🟡 focus lost after pressing a button: fixed. 🟡 a failed status check shown as "not published": fixed (a "Check again" state). 🟡 duplicate assignment: fixed. 🟡 the card takes a stale bracket argument: intentional, because publish re-reads the event fresh.
  - `ui-accessibility-reviewer`: 🔴 focus loss on publish: fixed. 🔴 radio tap target under 44px: fixed. 🔴 a failed status check read as "not published": fixed (same as code-reviewer's). 🟡 the disabled button is not described-by its reason: left (logged).
  - `module-boundary-checker`: no import violations. 🔴 the card and the scope vocabulary duplicate Cup Taster's `reportScreen` card: **not fixed, deliberately**. Moving it into `core/` would refactor Cup Taster inside this change; logged to the backlog. 🟡 numbering should use `core` ranking's `positionsInOrder`, and the marketing `throwdown` branch should be a payload flag: both logged.
  - `test-auditor`: 🔴 the abort guard was not proven by any test: fixed with two tests (mutation evidence: removing the guard fails them). 🟡 the payload key whitelist is hand-copied, not tied to the SQL whitelist: logged. 🟡 the `describePublishError` not-found branch and the podium row values: fixed.
  - **Not run:** the independent-checker step required by CLAUDE.md's review protocol for 🔴 findings (the reviewers had no agent tool to spawn one). Each 🔴 was confirmed by reading the code and, for the abort guard, by test-auditor's mutation evidence. This is owed before merge, not waived. `scoring-auditor` not run (no scoring derivation changed; only bracket winners read). `security-reviewer` not run (no RLS, RPC or Storage change).
- **Open follow-up.** Owner: confirm the joint-3rd rule (above); the first real publish goes to the Seduh ID feed **queue** and needs the owner's weekly review before anyone sees it; Playwright `throwdown-event` green in CI; the owner's check of a publish before 27 Nov. Deferred code items are in `docs/backlog/cup-taster.md` ("Throwdown publish results", 2026-11-20). Also owed: the unidentified flaky test (a `src/formats/throwdown` or `src/marketing` test failed once, then passed three runs).

## Throwdown: competitors register with a phone (Seduh ID link) · 4.24.0 · 2026-11-20

**Status: NOT FINAL.** Built and reviewed on branch `feat/throwdown-competitor-phone` (off `origin/dev`, one PR into `dev`, not committed at the time of writing). Two Definition-of-Done items are outstanding: the two Playwright specs (`throwdown-event`, `throwdown-scoresheet`) were **not run here** (the worktree has no `.env`, and copying one is blocked by the owner's deny rule), so they must pass in CI or with the owner's env; and the owner's check of the registration flow before the 27 Nov event. **No version bump** (the release takes it), **no migration, no RLS/RPC change, no cloud push.** Owner request 2026-11-20, so the owner can exercise the Seduh ID pipeline with real Throwdown competitors. No §14 task ID; logged by title.

- **What changed.** Throwdown's Add competitor form called `core/registry.createEntry` with name and café only, so a competitor had no `people` row and could never link to a Seduh ID (identities key on phone). The form now has visible labels: Name; Phone (country select, hint "Links their results to their Seduh ID. Never shown to the audience."; required, D16, as Cup Taster); Café or team (optional). It registers through the new `core/registration.registerAndLink`: `registerEntry` by canonical phone, then a best-effort `link_person_identity`, so a failed link does not undo the registration. A refusal keeps the typed values and shows under its own box with `aria-invalid`. The boxes stay focusable while saving (`readOnly` + `aria-disabled`, never native `disabled`, which dropped focus). Re-adding a phone already on the roster says so, and says "withdrawn, use Restore" for a withdrawn one.
- **Shared code.** `src/core/phoneField.js` + `phoneField.css` (phone input and country select, lifted from `cup-taster/rosterScreen.js`; classes `roster-phone-row`/`roster-phone-country` renamed `phone-row`/`phone-country`; linked from `app/index.html`). `src/core/registration.js` (`REGISTRATION_LIMITS`, `phoneProblem`, `registerAndLink`). Cup Taster's roster uses both; its behaviour is unchanged. The registration caps, phone check and register-then-link were duplicated between formats until this change; `module-boundary-checker` flagged it as a 🔴, so they now live in core.
- **Throwdown files.** New `src/formats/throwdown/competitorForm.js` (pure draft, validate, build, words); `eventScreen.js` wiring; `eventScreen.preview.html` (fake-client harness for browser checks).
- **Tests.** `competitorForm.test.js`, `core/registration.test.js`, a new block in `throwdown/eventScreen.test.js`; `layoutGuards` and `components.test.js` page lists updated; Playwright `throwdown-event` and `throwdown-scoresheet` now type a phone for each competitor. Full unit suite 7,694 of 7,695 pass; the one failure is an unrelated timing flake in `marketing/countryScreen.test.js` (passes alone; `countryFlag.test.js` flaked differently on another run). `src/formats` + `src/core`: 5,261 pass. Lint and Prettier clean. Browser at 360px via the preview page: labels, refusal and focus, add, the link RPC firing, duplicate phone.
- **Known limit (state plainly).** A phone links a person only to an EXISTING Seduh ID identity: `link_person_identity` finds, never creates. Identities are created by the archive feed from a published results payload, and Throwdown has no results payload yet (owner decision 2026-11-16), so Throwdown results do not yet reach a profile's knockout record. A brand-new person's identity appears only after a published Cup Taster result or the owner-run backfill.
- **Reviews.** Two rounds, converged.
  - `code-reviewer`: no 🔴; one 🟡 (re-add wording for a withdrawn phone) fixed.
  - `module-boundary-checker`: 🔴 duplicated registration logic between formats, fixed by `core/registration.js`; re-check clean. 🟡 Cup Taster's `maxlength` literals and its edit-path phone check not yet shared, left (logged). 🟣 "added" wording is stale if another device registered the same phone first, logged.
  - `ui-accessibility-reviewer`: 🔴 native `disabled` dropped focus during save, fixed. 🟡 error placed beside the hint, fixed; 🟡 stale success line, fixed. Re-check: 🟡 busy country select visibly changed, fixed (it snaps back); 🟡 error does not clear while typing, left. 🟣 the registration write has no timeout; 🟣 Cup Taster's registration form still uses native `disabled`.
  - `test-auditor`: three Important gaps (unreadable phone at screen level, dependence on country, `event_id` scoping in the fake), all fixed; re-check clean. 🟡 literal message assertion added; 🟡 double-submit guard not exercised by a test, left.
- **Open follow-up.** The 🟡/🟣 items left above are not yet in `docs/backlog/`. Owed: the two Playwright specs green in CI; the owner's check of a real registration and link before 27 Nov. The decision that a phone is required for Throwdown (D16) is not a new row; it follows Cup Taster.
