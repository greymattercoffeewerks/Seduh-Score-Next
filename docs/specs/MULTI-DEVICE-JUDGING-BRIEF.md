# Multi-device judging: build brief (a shared framework any competition can plug into)

_Written 2026-12-18 for the owner (Firdaus). Status: **draft for the owner's approval; nothing is built.** Read with
`SELF-ONBOARDING-AND-PAYMENT-SPEC.md` section 11 (the build rules: branches, migrations, tests, stop points, PR checklist) and
`PHASE-3-PAYMENTS-BRIEF.md` (the same split between Codex and the reviewer). Where this brief and the repo's own rules
(`CLAUDE.md`, `CONVENTIONS.md`) disagree, the repo wins: stop and ask in the PR._

## 0. Plain summary (for the owner)

- **What:** each judge scores on their own phone, from a personal QR code. The stage manager sees "Judges in: 2 of 3" and can
  confirm only when every judge has submitted. It is a **shared module**, not a new format: any competition that has judges opts in.
  First use: the Asia Specialty Coffee Association of Korea manual espresso competition (ASCA), but nothing here is ASCA-specific:
  the framework must carry any competition's rules, judge roles and score sheets. The Korean scoresheet is **KIV** and is not
  designed for here; when it arrives it is one more sheet definition. Usage is **free** (no plan key, no price) while Justin
  and Lily give feedback.
- **Decided by the owner (18 Dec):** judges must **not** see each other's scores (independent judging, no group bias); every score
  must be **traceable to the named judge** so an organiser can go back to that judge.
- **Honest limit of a QR code.** A QR is only a link. If a judge forwards it or leaves a phone with someone else, the system
  cannot tell. So the design is **QR plus device binding plus the stage manager's approval** (section 3). That proves "the phone the
  stage manager approved while this named judge was standing there", which is the strongest thing possible without making every
  judge create an account. It does not prove who is holding the phone at the moment of tapping. A later option is judges signing in
  with a Seduh ID (section 3, option C).
- **Not in scope:** the Korean sheet (KIV), a new format, payments, pricing, a plan key, audience screens that show judge scores
  (they never do).

## 1. What exists today (verified in the repo, 13 to 18 Dec)

| Piece                                                                                                               | Where                                                                                                            | Reuse                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scoresheet maths: lines, `validateSheet`, `cupTotal`, `judgeTotal`, `grandTotals`, `decideScored`, `sheetsProgress` | `src/core/scoresheet.js` (pure, format-agnostic, 1 to 15 judge seats, "a later format may bind seats to logins") | **Reuse the seat and progress ideas; extend, do not fork.** Today it has one sheet type per event and whole-number `points` lines only, no roles, no `choice`, `flag` or `note` lines, and a two-competitor decision rule. Role-based sheets need a generalised sheet definition. J0 decides whether that is a backwards-compatible extension of `scoresheet.js` (its parity fixture stays green) or a new `src/core/judging/sheet.js` that `scoresheet.js` can later adopt. Throwdown behaviour must not change |
| Throwdown scoresheet module: per-seat rows, "Sheets in n of m", confirm needs all seats                             | `td_score_sheets`, `td_save_score_sheet`, `td_confirm_scored_match`; `src/formats/throwdown/scoreEntry.js`       | The **first plug-in** (reference). Do not change its behaviour                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Offline queue with duplicate protection                                                                             | `src/core/outbox.js` (handlers passed in), `processed_operations`                                                | Reuse the mechanics; see risk R3                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Anonymous doors that never touch a table                                                                            | `registration-submit` Edge Function + service-role-only function; `submit_guess`; Cloudflare Turnstile           | **Copy the registration pattern** (section 4)                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Realtime "something changed, refetch"                                                                               | `src/core/viewer-shell.js`                                                                                       | Pattern for the organiser panel                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Publishing, printed sheet, archive                                                                                  | core results pipeline                                                                                            | Unchanged; judging only decides who scored what                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

**What does not exist:** any judge identity (only `owner` and `organiser` roles; every write needs an organiser login), any
token or QR door that writes a score, any per-seat write rule, a "who has submitted" panel, a judge phone screen, a reopen
action. BTC and Throwdown tap votes record **no** judge on purpose (a test pins the column list) and stay that way.

## 2. The model (generic; nothing here knows Throwdown, BTC or Korea)

- **Judging unit:** the thing being judged in one go (a match, a heat, a run). Identified by `(unit_kind text, unit_id uuid)`.
  Any format supplies the unit; the framework never reads a format's tables except through the plug-in contract below.
- **Panel and roles (owner, 18 Dec):** a panel of **1 to 9 judges per event, one of whom may be the head judge**. Each seat has a
  **role** (`head`, `sensory`, `technical`, or any label the organiser or format defines) and **each role has its own sheet
  type**. So one unit can have three different sheets in play at once. The framework treats a role as data (a key plus a label),
  never as code: it never branches on `sensory`, `technical` or any other role. The one exception is `head`: a panel has at most one head judge (the database enforces it) and only the head judge can be given the view of all sheets. What a head judge's sheet means (for example a tie-break or a
  different weight) is the **format's rule** in its adopt step, not the framework's.
- **Sheet definition (data, versioned):** `key`, `version`, `lines`, `cups` (repeats), and `roles` (which seat roles use this
  sheet). A line has a `key`, `label` and a `kind`: `points` (whole or step numbers with `min`, `max`, `step`), `choice`
  (a fixed list of options, each with points), `flag` (yes or no, optionally a penalty), or `note` (free text, never scored,
  length-capped). Lines may be `required` or optional. **Weights (owner, 18 and 19 Dec): defined by the scoresheet, never hard-coded.** A line, a section (a named group of lines) and a whole role may each carry a `weight`, a positive multiplier that is whole or decimal and is fixed at setup with the rest of the definition. **A weight that is not stated is 1**, so a sheet with no weights scores exactly as today. The framework ships no weight of its own: whatever a sheet declares is what applies. Setup refuses a weight that is zero, negative, not a number, or too large to be sane (cap 1000), and a section that names a line the sheet does not have. Each sheet also states, as data, two things that affect the total: **where weights apply** (line total = points x line weight, section total = sum of its lines x section weight, role weight applies when roles are combined) and **rounding** (decimal places and half-up, applied once at the end). Whether a stated maximum is the weighted or the raw one is also a sheet field (`max_basis: raw | weighted`, default `raw`). The Korean sheet, or any other, then only supplies numbers. A definition is **copied into the event at setup and frozen** (as
  `scoresheet.js` does with presets), so editing a definition never changes a past event. Totals (with weights applied) are **derived by a
  pure function from the raw answers, never stored**; how totals combine across roles (sum, average, drop highest and lowest,
  head judge tie-break) is a **rule the format plugs in**, chosen from a small named list the framework ships and extensible by a
  format. The Korean sheet and any other competition's sheets are more definitions, added without a framework change; if a
  sheet needs a line kind that does not exist, that is a framework gap to report, not a reason to hard-code it.
- **Judge pass:** one row per **named judge per event**: `id`, `event_id`, `org_id`, `seat` (1..9, what `scoresheet.js` calls a
  seat; the panel cap is a setting, default 9, never above `scoresheet.js`'s 15), `role` (key, see above), `judge_name` (display), optional `judge_ref` (the format's own judge roster id, for example `btc_judges.id`, soft
  reference, no foreign key across formats), `token_hash`, `status` (`issued | claimed | revoked`), `device_hash`, `claimed_at`,
  `last_seen_at`, `expires_at`. One seat, one pass; reissuing revokes the old pass.
- **Submission:** append-only. One row per `(pass, unit, subject, version)` with the sheet payload, `operation_id`,
  `device_hash`, `submitted_at`, `state` (`draft | submitted | superseded`). A judge's **current** sheet is their latest
  `submitted` version. A reopen (section 5) marks it `superseded` and keeps it forever. Nothing is ever updated in place or deleted
  by a judge or an organiser.
- **Plug-in contract (what a format provides):** (1) a pure function that lists the units and subjects to judge now (for
  Throwdown, the open scored match and its two slots), (2) the sheet definition for a unit, (3) an "adopt" step at **confirm**
  that turns the framework's current submissions into the format's own result (Throwdown: copy to `td_score_sheets` with
  `judge_seat = pass.seat`, then its existing decision rules). The framework owns identity, submission and the all-in gate; the
  format owns what the scores mean.
- **Traceability:** every submission row carries the pass (the named judge), the device, the operation id and the time. The
  organiser's judge list shows, per judge, claimed or not, device count, last seen, and submitted units. The dispute pack
  (`get_dispute_pack`) gains the per-judge sheets for a confirmed unit (organiser-only).
- **Independence:** a judge's phone can read **only** their own pass status, their own units and subjects (names only), and their
  own draft or submitted sheet. No door returns another seat's rows, totals, a leader, or how many others have submitted
  (not even a count: the phone shows "Submitted", never "2 of 3"). The audience never sees judge sheets (as Throwdown today).
  Organiser console: **status only until every seat is in** (who has submitted, never the points); points appear to the organiser
  at the all-in step, for the confirm review. _Decided, Q2 in section 10._
- **Head judge view (owner, 18 Dec):** the head judge is no exception while judging (same phone view as everyone). They may read **all judges' sheets** (never edit) in two cases: (1) **automatically once the competition is finished** (the event has ended or the organiser has confirmed the last unit), and (2) **whenever an organiser grants it**, for the whole event or for named units, and the organiser can **revoke** it at any time. A grant and a revoke are each a row (`judge_view_grants`: who granted, which pass, scope, when, reason optional), append-only and visible in the organiser's judge list, like every other judge-trail row. The read goes through its own door that checks the grant or the finished state in the database, never the phone's own claim; it returns sheets only, never another judge's device or token data. A grant never lets the head judge write for another seat.

## 3. Judge identity: the options, and the recommendation

| Option                                                    | How it works                                                                                                                                                                                                                                                                                                                                                       | Traceable to a named judge?                                 | Weakness                                                                                                                                                                                |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. QR link only**                                       | The QR is a secret link for that named judge. Whoever opens it scores as that judge                                                                                                                                                                                                                                                                                | Names the **pass**, not the person                          | A forwarded link or a borrowed phone is invisible. Not enough on its own                                                                                                                |
| **B. QR plus device binding plus approval (recommended)** | Each judge gets their own QR. First open asks the judge to confirm their name; the phone gets a long random device secret; the **stage manager approves that device** on the organiser panel while the judge stands there. A second device on the same pass is refused until the stage manager approves it (and the first is dropped). Revoke and reissue any time | Yes: pass = named judge, device recorded, approval recorded | Does not prove who holds the phone at each tap. A shared, approved phone is still possible, so the approval screen shows the judge's name large and says "approve only for this person" |
| **C. Seduh ID or email login**                            | Judge signs in with an account tied to their name                                                                                                                                                                                                                                                                                                                  | Strongest                                                   | Friction at the venue; many judges have no account. Keep as a later add-on that uses the same pass table (`pass.account_id`), not part of the first build                               |

**Recommendation: B first, C later.** The QR is printed or shown per judge (a name card), so the printed card is itself part of
the control. Optional extra for B, owner's choice: a 4-digit PIN the stage manager reads out at approval, stored hashed, asked
again on a new device (cheap, helps against a forwarded link). Default off (Q3, decided).

Rules for every option: the token has at least 128 bits of randomness, is shown once at issue, and **only its SHA-256 hash is
stored**. The QR holds `https://<host>/judge/#/<token>` with the token in the URL **fragment** (it is never sent to a server, a
log or a referrer), and the page removes it from the address bar after reading it. A pass expires a set time after the event
ends (default 12 hours) and is dead the moment it is revoked, the event is deleted or the event window locks. Unknown, expired,
revoked and wrong-device all give **one** answer, so nothing reveals which was true.

## 4. Where the code goes

| Concern                                                                                                                 | Put it in                                                                                                                                                                                                                                                                           |
| ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pure logic: pass status machine, seat progress ("all in"), sheet draft state, link and QR payload builder, status words | `src/core/judging/` (pure functions with unit tests; may import `src/core/scoresheet.js`; imports nothing from `src/formats/`)                                                                                                                                                      |
| Judge phone app (standalone, no app rail, no router, like the registration form)                                        | new entry `judge/index.html` plus `src/core/judging/phone/` (or `src/marketing/` style entry if the repo prefers; follow how `register/` was built and say which in the PR)                                                                                                         |
| Organiser panel (judge list, QR cards, approve device, status, reopen)                                                  | `src/core/judging/organiserPanel.js`; each format mounts it in its own event screen (Throwdown first)                                                                                                                                                                               |
| Anonymous door                                                                                                          | Edge Function `supabase/functions/judge-door/` (thin `index.ts` plus testable `handler.js`, like `registration-submit`): Turnstile optional, per-IP and per-pass rate limit, then calls a **service-role-only** function. The anon role gets **no** direct door and no table access |
| Database                                                                                                                | new files in `supabase/migrations/` only; tables in `public` with RLS and parent-freeze triggers; secrets and device hashes in an `app` table with no API grant                                                                                                                     |
| Throwdown plug-in                                                                                                       | `src/formats/throwdown/judging.js` (adapter) plus one confirm-time function; **the only place Throwdown meets the framework**                                                                                                                                                       |
| Tests                                                                                                                   | beside the code, `supabase/tests/` (next free pgTAP number), `tests/e2e/`                                                                                                                                                                                                           |

## 5. Phases and who builds what

**Phase J0 (Claude, owner): contract.** This brief plus a one-page "door contract": exact JSON in and out of each door and
each hint code. Codex starts only after the contract is merged, so it never guesses a shape. J0 also fixes the generalised sheet definition (line kinds, roles, versioning, combine rules) and whether it extends `scoresheet.js`.

**Phase J1 (Claude, then the security reviewer, then an independent check): database and doors.**
`judge_passes`, `judge_devices`, `judge_submissions`, the status and approval functions, the service-role-only doors the Edge
Function calls (`judge_claim`, `judge_my_units`, `judge_save_draft`, `judge_submit`) and the organiser doors (`judge_issue`,
`judge_revoke`, `judge_approve_device`, `judge_reopen`, `judge_progress`), each opening with `app.is_org_member` and
`app.refuse_non_member`. All-in and confirm run under the event's advisory lock. **Hard gate:** `security-reviewer` plus a
fresh-context refutation of every finding (root `CLAUDE.md`, review protocol). Not for Codex.

**Phase J2 (Codex-safe, after J0 is merged): pure logic and screens, against the contract with a fake door.**
(a) `src/core/judging/` pure modules and tests (sheet definition validation, every line kind, role-to-sheet mapping, combine rules, panel and seat progress); (b) the judge phone app against a fake `judge-door` client; (c) the organiser
panel against fake data. 360px first, day and night, `ui-accessibility-reviewer` after. Codex must **not** touch `supabase/`,
RLS, RPCs, Edge Function secrets or any migration.

**Phase J3 (Claude): Edge Function `judge-door`, Throwdown plug-in, wiring, e2e.** The Edge Function holds the rate limit and
the service-role call, so it is security-gated. The Throwdown adapter touches a live format, so it is Claude's, with
`scoring-auditor` (the all-in gate and the adopt step decide a match). The e2e suite runs on the owner's PC (Docker).

**Phase J4 (owner): rollout.** Pushing migrations to the cloud, setting secrets, the first rehearsal with real phones, turning a
format's option on. No plan key now (free for ASCA; entitlements stay a stub per D14); if the owner later wants it gated, one key
`multi_device_judging`.

| #   | Piece                                         | Builder   | Gate                                                            |
| --- | --------------------------------------------- | --------- | --------------------------------------------------------------- |
| J0  | This brief and the door contract              | Claude    | owner approves                                                  |
| J1  | Tables, doors, status and reopen rules, pgTAP | Claude    | `security-reviewer` + independent refutation, `schema-guardian` |
| J2a | Pure logic in `src/core/judging/`             | **Codex** | `test-auditor`, `module-boundary-checker`                       |
| J2b | Judge phone app (fake door)                   | **Codex** | `ui-accessibility-reviewer` at 360px                            |
| J2c | Organiser panel (fake data)                   | **Codex** | `ui-accessibility-reviewer`                                     |
| J3a | Edge Function `judge-door`                    | Claude    | `security-reviewer`                                             |
| J3b | Throwdown adapter and confirm-time adopt      | Claude    | `scoring-auditor`, `offline-sync-auditor`                       |
| J4  | Cloud push, secrets, rehearsal, flags         | Owner     | owner                                                           |

## 6. Rules the builders must keep

- **Reuse, do not rebuild:** the sheet maths comes from `src/core/scoresheet.js`; do not copy it. Throwdown's confirm rules
  (all seats in, level match needs an organiser pick) stay exactly as they are.
- **Module boundary:** nothing in `src/core/judging/` imports a format. Throwdown wiring lives under `src/formats/throwdown/`.
  No "trio". `is_test` events render unmistakably on every judge and organiser screen (D9): a test event shows a banner on the
  judge phone too.
- **Tenancy:** every new table has a parent-freeze trigger and goes into the cross-organisation matrices (`040` tables, `041`
  RPCs, and the admin attack list if a door is added there). A judge pass never reads or writes another organisation or event.
- **Anonymous people never read a table.** Only the Edge Function reaches the service-role door. The judge phone's answers
  contain only that judge's own rows.
- **No secrets in the repo, logs, PR or chat:** token, device secret and PIN appear only as hashes; request bodies are never
  logged; a test asserts the token and device secret never appear in an error or a log line.
- **Append-only:** `judge_submissions` has no UPDATE or DELETE grant for any API role (a state change is a new row or a
  restricted column set, decided in J0); an organiser cannot edit a judge's points, only reopen the seat.
- **Online and offline:** score entry works with a flaky connection (R3). The "all in" count always comes from the server,
  never a phone.

## 7. Risks, with the plan for each

- **R1 forwarded or borrowed QR:** device binding, stage-manager approval, optional PIN, revoke and reissue, "approve only for
  this person" wording. Residual risk is named in section 0 and in the organiser runbook.
- **R2 two phones on one seat:** the second is refused until approved; approving it drops the first. Test: both submit at once,
  exactly one version wins and the other gets the same refusal answer.
- **R3 weak venue wifi:** the judge phone keeps a local draft and a retry queue with the same operation id, so a repeat
  submit is a no-op. Decision for J0: reuse `core/outbox.js` with a judge owner key, or a minimal dedicated queue (the outbox
  today is bound to an organiser login). Whichever is chosen goes through `offline-sync-auditor`.
- **R4 reopen versus confirm race:** confirm and reopen both run under the event's advisory lock; confirm records exactly which
  submission versions it used; a confirmed unit cannot be reopened until the organiser reopens the unit itself (audited, with a
  typed reason).
- **R5 a judge changes a score after seeing the standings:** impossible by design (a judge never sees anything but their own
  sheet), and a submitted sheet is locked until an organiser reopens it, which leaves the old version on record.
- **R6 identity trail privacy:** judge names and device hashes are organiser-only, never in a public door, a live payload or
  the archive feed; judge country (BTC) stays organiser-only as today.
- **R7 token leak in logs or screenshots:** fragment-only token, removed from the address bar, hash-only storage, no request
  body logging. A leaked pass is revoked from the panel in one tap.

## 8. Tests the builders must add

- pgTAP: a seat can submit only a sheet whose `roles` include its role; a tenth seat is refused; the cap setting cannot exceed 9; judge A cannot write or read seat B's rows; a revoked, expired or wrong-device pass writes nothing and gets the one
  shared answer; submitting twice with one operation id leaves one version; a second device is refused until approved;
  reopen supersedes and keeps the old version; confirm refuses until every seat is in; a non-member reads zero rows of every new
  table; no API role reads `token_hash` or `device_hash`; an organiser of org A cannot issue or approve for org B; the matrices
  `040`, `041` and the platform-table list in `050` are updated.
- Unit: a panel of 9 with a head, sensory and technical seats each validated against their own role's sheet (a technical judge's sheet is refused for a sensory seat); every line kind (`points`, `choice`, `flag`, `note`) including `required` and `step`; a definition edit after setup does not change the event's frozen copy; seat progress and "all in" (including a reopened seat), the pass status machine, link builder (token in the fragment
  only), draft validation using `validateSheet`, the answer to a judge never contains another seat's data (a key whitelist).
- Playwright (fake or local door): issue three passes, claim on three browser contexts, approve, submit in different orders, a
  forwarded link on a fourth context is refused until approved, a reopen, a dropped connection mid-submit, 360px day and night,
  a test event banner on the judge phone.

## 9. Stop points

- Branch from `origin/dev`, one PR per phase into `dev`; never merge, never push to `dev` or `main`, never push a migration to
  the cloud, never set a secret, never enable a key. Mark every PR "Security review required" and list each table, RPC and Edge
  Function touched (spec 11.2 and 11.4).
- Codex builds J2 only, and only after J0's door contract is merged. Anything outside it: stop and ask in the PR.
- Do not edit this brief to change a decision; list gaps under "Open questions" in the PR.

## 10. Owner decisions (18 Dec) and what is still open

Decided:

- **Q1 identity:** option B (QR plus device binding plus stage manager approval); option C (Seduh ID login) stays a later add-on.
- **Q2:** the organiser sees status only, not points, until every seat is in.
- **Q3:** the optional 4-digit PIN at approval is available per event, off by default.
- **Q4 panel:** flexible, **up to 9 judges including 1 head judge**, with **role-based sheet types** (head, sensory, technical and
  others the organiser or format defines). Section 2 carries the model.
- **Q5:** a pass stays valid 12 hours after the event ends by default, configurable.
- **Q6:** do not design around the Korean sheet. Build the framework and judging pipeline generic and robust enough for any
  competition's rules, roles and sheets.

Decided on 18 Dec, second round:

- **Head judge view:** the head judge sees all judges' sheets once the competition is done, and an organiser can grant (and revoke)
  view access at any time; every grant is logged. Section 2 carries the rule.
- **Combine rules:** sum, average, and drop highest and lowest are fine as the first named options. Sheets may carry multipliers
  or weights (per line, per section, per role). Decided 19 Dec: weights live on the sheet, default 1.

Still open (small; J0 settles them, the owner only needs to answer if the default is wrong):

- **O1. Decided (owner, 19 Dec).** A head judge may reopen a seat sheet **once every subject in the unit set has all its sheets in** (the panel then confers to re-calibrate). Before that point only an organiser can reopen; an organiser can also **unlock reopening for the head judge early** with a logged, revocable grant, like the view grant. Every head-judge reopen needs a reason and is logged with who did it. A confirmed unit still cannot be reopened until the organiser reopens the unit.
- **O2. Decided (owner, 19 Dec).** Weights are per scoresheet, default 1, overridden by the sheet (section 2). The exact numbers for a given competition arrive with its sheet.
