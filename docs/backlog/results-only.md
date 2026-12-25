# Backlog: results-only hosting

Open items for results-only hosting (an organiser's final placings, labelled Organiser-reported; live since 5.14.0). Phase 1
(brief, format module, database, printed sheet) is in `dev` or on `claude/results-only-phase2`; see
[`CHANGELOG.md`](../../CHANGELOG.md) "Results-only hosting, phase 1". **Add new deferred findings for this area here.**
Section index: [`README.md`](README.md).

## Known open items from results-only hosting phase 1 (2026-12-20)

- **Clean-DB e2e not run (DoD).** The local run under the DB lock failed once: `admin-console-seduh-id.spec.js:90`
  (merge-candidate order), with 17 leftover candidates in the shared local DB. It also fails on plain `dev` in that database.
  An earlier clean-DB run passed all 246. Action: a clean-DB run before the next merge.
- **Printed sheet unreviewed.** `src/marketing/resultsSheet.js` (this branch) has no reviewer run. Owed: `code-reviewer`,
  `test-auditor`, and a 360px `ui-accessibility-reviewer` pass.
- **Words file.** The hint code `event_invalid` (bad date or over-long event field) has no line in the words file; the UI
  falls back to a generic message.
- **Organiser route and results-only event home** (phase 2): not wired. Codex phase 2 prompt:
  `docs/specs/RESULTS-ONLY-HOSTING-CODEX-PROMPT-P2.md`.
- **Admin review screen** (phase 2): needs a new `admin_list_results_only` door (not built). Until then, review is
  possible only through the `admin_review_results_only` door.
- **D-A4 amendment** (owner approved): the owner's review of a first upload shows names and placings. Record it in
  `src/admin/CLAUDE.md` when the admin panel lands.
- **Seduh ID** (phase 3): claim links and a badge for results-only placings. Not started.
- **Brief drift.** `docs/specs/RESULTS-ONLY-HOSTING-BRIEF.md` line 31 still shows the old 3-argument `submit_results_only`
  signature. Fix the brief to match the 5-argument door.
- **Migration version mismatch.** The cloud applied `20261220040012`; the file is `20261230100000_results_only_hosting.sql`.
  Do not rename a pushed migration. Confirm the cloud list shows the version, and that a later `db push` will not re-run it.
- **Format keying.** `payload.format` and `payload.source` on an ordinary event are self-declared. Readers must key on the
  event's format (CONVENTIONS, "Results-only hosting").
