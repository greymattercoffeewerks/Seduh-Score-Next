# Multi-device judging: door contract (phase J0)

_Written 2026-12-18. Read with `MULTI-DEVICE-JUDGING-BRIEF.md` (the spec; where this contract and the brief disagree, the brief
wins and this file is wrong: say so in the PR). This file fixes the **exact shapes** of every door so the database, the Edge
Function and the screens can be built separately. Status: the database phase (J1) is built; this file now matches its migration `20261228105000_multi_device_judging.sql`. The Edge Function (J3a) is built (section 9b); the screens are not wired in yet._

## 1. Layers and who may call what

| Layer                                            | Caller                                             | Auth                                                                                       | Notes                                                           |
| ------------------------------------------------ | -------------------------------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| Judge doors (`judge-door` Edge Function, `POST`) | a judge's phone                                    | the pass token plus a device secret, in the **body**                                       | no Supabase login; the anon role gets no database access at all |
| Service-role functions `public.judge_door_*`     | the Edge Function only                             | `service_role` only (revoked from `public`, `anon`, `authenticated`)                       | carry their own checks; one answer for every refusal            |
| Organiser functions `public.judge_*`             | an organisation member                             | `authenticated`, each opens with `app.is_org_member(p_org_id)` and `app.refuse_non_member` | idempotent through `processed_operations` where they write      |
| Format adapter functions `public.judge_unit_*`   | the format's own functions or its organiser screen | `authenticated`, same guard                                                                | the only place a format meets the framework                     |

Every JSON key is `snake_case`. Every write carries a client-made `operation_id` (uuid); a repeat is a no-op that returns the
first answer. Money, scores and totals are **never** in a response to a judge.

## 2. Tables (all in the `app` schema, as built: RLS on, no policy, no API grant, parent-freeze triggers; the contract test is `050`, the organiser and adapter functions are in matrix `041`)

- `judge_event_config` (`event_id` pk, `org_id`, `definitions jsonb` frozen copy of the sheet definitions, `role_map jsonb`
  (role key to definition key), `max_judges smallint` default 9 and at most 9, `pass_hours_after_end int` default 12, `pin_required
bool` default false, `head_view_after_finish bool` default true). Written only by `judge_config_save`.
- `judge_passes` (`id`, `org_id`, `event_id`, `seat smallint 1..9`, `role text`, `judge_name text`, `judge_ref text null`,
  `status` in `issued|claimed|revoked`, `claimed_at`, `last_seen_at`, `expires_at`, `pin_hash text null`, `created_by`). Unique
  `(event_id, seat)` where `status <> 'revoked'`. **No token column**: the token's hash is in `app.judge_pass_secrets`.
- `app.judge_pass_secrets` (`pass_id`, `token_hash bytea` SHA-256, unique): no policy, no API grant, listed in `050`.
- `judge_devices` (`id`, `pass_id`, `device_hash bytea`, `label text`, `state` in `pending|approved|dropped`, `first_seen_at`,
  `approved_at`, `approved_by`). At most one `approved` row per pass.
- `judge_units` (`id`, `org_id`, `event_id`, `unit_kind text`, `unit_id uuid`, `title text`, `subjects jsonb` (list of
  `{ key, label }`), `definition_key text`, `state` in `open|locked|confirmed`, `opened_at`). Unique `(event_id, unit_kind, unit_id)`.
  `unit_id` is a soft reference (no foreign key across formats).
- `judge_submissions` (append-only; `id`, `org_id`, `event_id`, `unit_id` fk `judge_units`, `pass_id`, `seat`, `role`,
  `subject_key`, `version int`, `state` in `draft|submitted|superseded`, `answers jsonb`, `definition_key`, `definition_version`,
  `device_id`, `operation_id`, `created_at`, `superseded_at`, `superseded_reason`). No `UPDATE` or `DELETE` grant to any API
  role; only the two functions below change `state`, and only `draft` to `submitted` and `submitted` to `superseded`.
- `judge_view_grants` (`id`, `org_id`, `event_id`, `pass_id`, `scope` in `event|unit`, `unit_id null`, `granted_by`, `granted_at`,
  `revoked_by null`, `revoked_at null`, `reason text null`). Append-only except `revoked_*`.
- `judge_audit` (append-only log of: issue, revoke, claim, device approve and drop, submit, reopen, grant, revoke grant; actor,
  pass, unit, time, device hash prefix). Organiser-readable only.

## 3. Judge doors: the `judge-door` Edge Function

`POST /functions/v1/judge-door`, JSON body, `Content-Type: application/json`, response `Cache-Control: no-store`. Body size at
most 16 KB. Every body has `action`, `token` (43 base64url characters) and `device_secret` (43 base64url characters, made by the
phone and kept in its local storage; only its hash is stored). **Never log a body.** Rate limit: 60 calls a minute per IP and 30 a
minute per pass; over it, `429 { "error": "rate_limited" }`. Turnstile is not used (the token is the secret).

**One refusal for any identity problem.** Unknown token, expired, revoked, wrong device, event locked or deleted: always
`401 { "error": "pass_unavailable" }`, same body, same timing class. Only after identity is proved may a more specific error appear.

### 3.1 `claim`

In: `{ action: "claim", token, device_secret, device_label? (<= 40 chars), pin? (4 digits, only when the event requires it) }`.
Effect: first device on a pass becomes `pending`; the judge sees their name and must confirm; the stage manager approves in the
organiser panel. A **second** device on a claimed pass is `pending` and never replaces the first until approved.
Out: `{ state: "waiting_for_approval" | "ready", judge: { name, role_key, role_label, seat }, event: { title, is_test }, device: { label, state } }`.
`seat` is shown to the judge as their own seat only.

### 3.2 `me`

In: `{ action: "me", token, device_secret }`. Out: `claim`'s shape plus
`units: [{ unit_id, title, state, subjects: [{ key, label }], definition: <frozen definition for this role>, own: { <subject_key>: { state: "none"|"draft"|"submitted", answers } } }]`.
Only units in state `open` or the judge's own `submitted` ones are listed. **Never** another seat's rows, a total, a leader, or a count of other submissions.
Requires an `approved` device, else `403 { "error": "device_not_approved" }` (after identity is proved).

### 3.3 `save_draft`

In: `{ action: "save_draft", token, device_secret, operation_id, unit_id, subject_key, client_seq (int), answers }`.
Out: `{ saved: true, client_seq }`. Last write wins by `client_seq`; a lower `client_seq` is ignored and returns the stored one. Answers are
checked for shape and size only (<= 8 KB); a draft may be incomplete.

### 3.4 `submit`

In: `{ action: "submit", token, device_secret, operation_id, unit_id, subject_key, answers }`.
Effect: validates **complete** answers against the frozen definition for the pass's role (same rules as `validateAnswers` in the
brief's J2 module, re-implemented in SQL; a parity fixture drives both, like `scoresheet-parity.json`), then writes a new `submitted`
version. Out: `{ submitted: true, version }`. Errors (after identity): `400 { "error": "sheet_invalid", "problems": [{ code, path }] }`,
`409 { "error": "already_submitted" }` (the seat has a `submitted` version and no reopen), `409 { "error": "unit_not_open" }`.
A repeat of the same `operation_id` returns the first answer unchanged.

### 3.5 `head_view`

In: `{ action: "head_view", token, device_secret, unit_id? }`. Allowed only for a pass whose role is `head` **and** either
(a) the event is finished (`events.ended_at` set, and `head_view_after_finish`; as built, every unit being confirmed does NOT count, because a format opens units one at a time and the head judge could read mid-competition), or (b) an active,
unrevoked `judge_view_grants` row covers the event or this unit. Out: `{ sheets: [{ unit_id, seat, judge_name, role_label, subject_key, version, answers }] }` (read only). Otherwise
`403 { "error": "grant_required" }`. It never returns device, token or PIN data, and a head judge's own writes stay on their own seat.

## 4. Service-role functions (called only by the Edge Function)

`public.judge_door_claim(p_token_hash bytea, p_device_hash bytea, p_label text)` (as built there is no PIN argument: the PIN check is added with the Edge Function in J3a; the database only stores the `pin_required` flag),
`judge_door_me(p_token_hash, p_device_hash)`, `judge_door_save_draft(p_token_hash, p_device_hash, p_operation_id, p_unit_id, p_subject_key, p_client_seq, p_answers)`,
`judge_door_submit(...same...)`, `judge_door_head_view(p_token_hash, p_device_hash, p_unit_id)` (volatile: it writes an audit row). A drafts table `app.judge_drafts` (mutable, one row per pass, unit and subject, with `client_seq`) holds unsubmitted work; `judge_submissions` stays append-only. `judge_issue_pass` returns `{pass_id, token, url_fragment, expires_at}` (`{replayed: true}` on a replay, and no token then). Each: looks the pass up by hash only,
returns one `pass_unavailable` for every identity failure, takes the event advisory lock for writes, writes `judge_audit`, and
returns exactly the JSON of section 3 (the function builds it, the Edge Function does not reshape it). `search_path` is empty.

## 5. Organiser functions (`authenticated`, org members only)

All take `p_org_id uuid` first and `p_operation_id uuid` for writes; a non-member gets the repo's standard refusal (P0001 `event not found`, as in matrix `041`), whatever ids they guess.

| Function                                                                                                                                                    | In                                                                                                                                                                                                               | Out                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `judge_config_save(p_org_id, p_operation_id, p_event_id, p_definitions jsonb, p_role_map jsonb, p_pin_required bool, p_pass_hours int)`                     | frozen once the first pass is issued (refuses after, hint `config_locked`)                                                                                                                                       | `{ ok: true }`                                                                                                                                                         |
| `judge_issue_pass(p_org_id, p_operation_id, p_event_id, p_seat, p_role, p_judge_name, p_judge_ref)`                                                         | issuing on a seat with a live pass revokes it first                                                                                                                                                              | `{ pass_id, token, url_fragment, expires_at }`: **the only response that ever carries the token, once**; the caller shows the QR and the printed card, then forgets it |
| `judge_revoke_pass(p_org_id, p_operation_id, p_pass_id)`                                                                                                    |                                                                                                                                                                                                                  | `{ ok: true }`                                                                                                                                                         |
| `judge_list_passes(p_org_id, p_event_id)`                                                                                                                   |                                                                                                                                                                                                                  | `{ rows: [{ pass_id, seat, judge_name, role_key, role_label, status, device_state, device_label, last_seen_at, submitted_units }] }`; **no points**                    |
| `judge_reprint_pass(p_org_id, p_operation_id, p_pass_id)`                                                                                                   | a lost QR: the SAME pass gets a NEW token (old token refused at once, every phone dropped and approved again, submitted sheets and drafts kept; migration `20270111100000`); a live pass only (`pass_not_found`) | `{ pass_id, token, url_fragment, expires_at }` once, `{ replayed: true }` on a replay                                                                                  |
| `judge_approve_device(p_org_id, p_operation_id, p_pass_id, p_device_id, p_pin_confirmed bool)`                                                              | approving drops the previously approved device                                                                                                                                                                   | `{ ok: true }`                                                                                                                                                         |
| `judge_progress(p_org_id, p_unit_id)`                                                                                                                       |                                                                                                                                                                                                                  | `{ seats: [{ seat, submitted: bool }], done, total, complete }`; no points                                                                                             |
| `judge_review_sheets(p_org_id, p_unit_id)`                                                                                                                  | refused until `complete` (hint `not_all_in`)                                                                                                                                                                     | `{ sheets: [{ seat, judge_name, role_label, subject_key, version, answers }] }`                                                                                        |
| `judge_reopen_seat(p_org_id, p_operation_id, p_unit_id, p_seat, p_reason)`                                                                                  | reason 1 to 200 chars required; refused while the unit is `confirmed` (hint `unit_confirmed`)                                                                                                                    | marks the seat's `submitted` rows `superseded`; `{ ok: true }`                                                                                                         |
| `judge_grant_head_view(p_org_id, p_operation_id, p_pass_id, p_scope, p_unit_id, p_reason)` / `judge_revoke_head_view(p_org_id, p_operation_id, p_grant_id)` | the pass must have role `head`                                                                                                                                                                                   | `{ grant_id }` / `{ ok: true }`                                                                                                                                        |

## 6. Format adapter functions

- `judge_unit_open(p_org_id, p_operation_id, p_event_id, p_unit_kind, p_unit_id, p_title, p_subjects jsonb)` (as built there is no `p_definition_key`: a unit carries no sheet of its own, each seat's sheet comes from `role_map[role]`):
  makes a unit visible to the panel. Throwdown calls it when a scored match starts; nothing else opens a unit.
- `judge_unit_lock(p_org_id, p_operation_id, p_unit_id)`: stops further submits (state `locked`).
- `judge_unit_adopt(p_org_id, p_unit_id)`: **returns** the current `submitted` version per `(seat, subject_key)` as
  `[{ seat, role, subject_key, version, answers }]` after checking `complete`; it writes nothing and decides nothing. The format
  turns that into its own result (Throwdown: copy to `td_score_sheets` in its confirm function, in one transaction) and then calls
  `judge_unit_mark_confirmed`, which records which submission ids it used.

## 7. Mapping to the J2 screens (view models)

| J2 view model field                                                                                          | Comes from                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `judgePhone`: `isTest`, `judgeName`, `roleLabel`, `unitTitle`, `subjects`, `definition`, `answers`, `status` | `me` (`event.is_test`, `judge.name`, `judge.role_label`, `units[].title`, `.subjects`, `.definition`, `.own[subject].answers`, `.own[subject].state`) |
| `organiserPanel`: `rows[].{ seat, name, roleLabel, passState, deviceState, submitted }`, `allIn`             | `judge_list_passes` plus `judge_progress`                                                                                                             |

Any field the screens need that is not in this table is a contract gap: add it here first.

## 8. Failure and offline rules

- The phone keeps its draft and a retry queue locally; every call carries its `operation_id`, so a retry after a dropped
  connection is safe. A submit that has not been acknowledged is shown as "Sending..." and never as "Submitted".
- "All in" is always computed by the database (`judge_progress`); no phone ever sends or computes it.
- Reopen and confirm both take the event's advisory lock. Confirm records the submission ids it used. A confirmed unit cannot be reopened.
- Response codes: `200` success; `400 sheet_invalid`; `401 pass_unavailable`; `403 device_not_approved | grant_required`;
  `409 already_submitted | unit_not_open | not_all_in | unit_confirmed | config_locked`; `429 rate_limited`. No other message text is part of the contract.

## 9. Tests this contract requires (on top of the brief's section 8)

- A response-shape test per door against a **key whitelist** (a new key fails the test until it is added here).
- Every `pass_unavailable` cause returns the byte-identical body.
- `judge_door_*` are executable by `service_role` only; `anon` and `authenticated` get 42501 or "permission denied" (a catalog guard like `048`).
- Both calls of a repeated `operation_id` return the same answer and leave one row.
- The adopt result for a fixture panel equals the pure `seatProgress` and `rawTotal` results from J2 (shared fixture file).

## 9a. As built, differences from the text above

- A pass's `submitted` sheets are superseded (reason `pass revoked` or `pass reissued`) when the pass is revoked or replaced, unless the unit is already confirmed; so adopt, review and confirm never include a former judge's sheet.
- `role_label` in the door answers is the role key as built (`role_key`); adopt returns `{sheets: [...]}`; there is no `draft` submission state (drafts live in `app.judge_drafts`), no `judge_units.definition_key` and no `judge_passes.pin_hash`.
- `judge_door_head_view` writes a `head.view` audit row.
- Setup (migration `20261228110000`): a role listed on a sheet must have a role-map entry, and a choice option may carry `weight` only as 1 (owner, 18 Dec). **Superseded by the owner on 19 Dec** (see section 11): weights come from the scoresheet, default 1.
- A phone that was replaced (state `dropped`) and claims again goes back to `pending`, so the organiser can approve it again (owner, 18 Dec).

## 9b. As built in J3a (`supabase/functions/judge-door/`)

- Hashes: token hash = `sha256(token)`; device hash = `sha256('judge-device:' + device_secret)`; both sent to the database as bytea hex. Raw secrets never leave the function.
- A token or device secret that is not 43 base64url characters gets `401 pass_unavailable` and the database is never asked (same body as an unknown pass).
- Rate limit is in memory per function instance (60 a minute per IP, 30 a minute per pass), not a table. The IP is `cf-connecting-ip` only; when it is missing the per-IP limit is skipped and the per-pass limit still holds. A venue's judges share one IP, so the judge screen must poll `me` no more than about once every 10 seconds. Best effort: the real defence is a 256-bit token. S1 below is answered "memory for now, table if the review asks".
- The PIN is not checked in the function: the optional PIN (off by default) is confirmed by the stage manager at approval (`judge_approve_device(..., p_pin_confirmed)`), so `claim` takes no PIN. S3-style PIN guessing is therefore not a door risk.
- The 16 KB body limit counts bytes. `client_seq` must be a whole number from 0 to 2147483647.
- Statuses as in section 3, with `413 too_large`, `405`, and `400 bad_request`. The function passes a successful answer through unchanged.

## 10. Open questions for the security review

_Status after J3a: S1 was answered "memory for now" (section 9b) and reviewed; S2 to S4 are as below._

- **S1.** The Edge Function holds the per-IP and per-pass rate limit in memory or a small table? A table survives restarts but adds a write per call; propose a table keyed by minute.
- **S2.** Timing side channel on `pass_unavailable`: hash lookup is by an indexed hash, so unknown and revoked take about the same time; the reviewer should confirm.
- **S3.** `device_secret` lives in the phone's local storage: a stolen unlocked phone is a stolen device. Accepted risk; revoke is one tap.
- **S4.** Whether `judge_issue_pass` returning the token once is acceptable over the authenticated API (it is shown on screen and printed) or should be generated in the Edge Function instead.

## 11. Planned changes after the owner's 19 Dec decisions (not built)

Both are new migrations (never an edit to a merged one), each with a rollback block, pgTAP and a security review.

**11.1 Weights from the sheet (built: migration `20261228120000`).** `app.judge_definition_problems` no longer refuses weights other than 1. A weight (on the sheet, a role through `role_weights`, a section, a line or a choice option) must be a number above 0, at most 1000, with at most 4 decimal places, else `weight_invalid` (path `weight`, `role_weights`, `lines.N` or `sections.N`); `weight_unsupported` is gone. An absent weight is 1. New optional sheet fields: `role_weights` (role key to weight; keys must be roles of the sheet), `max_basis` (`raw` or `weighted`, default raw, else `max_basis_invalid`) and `rounding` (whole number 0 to 4, else `rounding_invalid`). A section is `{key?, label?, weight?, line_keys: [existing line keys]}` (at most 30; a bad shape is `sections_invalid`, an empty or unknown line list `section_line_unknown`, a line listed twice or in two sections `section_line_duplicate`). The database only stores and validates; the weighted total is derived by the pure function in `src/core/judging` and never stored. Every frozen definition so far has only weight 1, so nothing already saved changes.

**11.2 Head judge reopen.** New organiser door `judge_grant_head_reopen(p_org_id, p_operation_id, p_pass_id, p_reason)` and `judge_revoke_head_reopen(...)` (logged, revocable, like the view grant). New judge door `judge_door_reopen_seat(p_token_hash, p_device_hash, p_operation_id, p_unit_id, p_subject_key, p_target_seat, p_reason)`: allowed only for the head judge's approved phone, only when every subject in the unit set has all sheets in OR an unrevoked reopen grant exists, never on a confirmed unit, reason required (1 to 200 characters), one audit row `seat.reopen` naming the head judge. The reopened sheet supersedes the old version, which stays on record, and the judge's seat goes back to `open`. Refusals use the existing hints; a head judge before the finish line without a grant gets `grant_required`.
