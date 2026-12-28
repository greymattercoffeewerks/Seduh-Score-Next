# Conventions — Seduh Score Next

How this codebase actually builds things. Backfilled from what's shipped — unlike
`Handoffs and Specs/SEDUH-NEXT-HANDOFF.md` (frozen, never edited for progress), this
file is edited continuously as patterns are established or refined.

---

## Vocabulary

**"trio" is banned** everywhere under `src/` — identifiers, strings, comments. The term
is **set**: three cups, two identical, one different, what a cupper identifies. A
**stage** (prelims/semis/finals) runs a fixed number of sets; a **heat** is a group of
cuppers running the stage's sets together. `CUP-TASTER-SPEC.md` v4.0 used "trio" for
_set_ and "set" for the stage's whole collection — that inversion is not carried
forward. Enforced by `eslint-rules/no-trio-vocabulary.js`, which segments identifiers on
camelCase/snake_case/kebab-case boundaries before comparing (`trioCount` is caught even
though a plain `\btrio\b` regex would miss it — there's no word-boundary between "trio"
and "Count" in one continuous identifier).

---

## The module boundary

`src/core/` — `partition`, `ranking`, `advancement`, `countdown`, `timeclamp`,
`publish`, `viewer-shell`, `export`, `registry`, `entitlements` — is shared and
format-agnostic. `src/formats/<format>/` is where a specific game (Cup Taster, and
later Guess the Bean) builds on top of it.

| Direction                                                                                   | Allowed?                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `formats/*` imports from `core/*`                                                           | Yes — this is the normal case                                                                                                                                                                                                                                                                                                                                                                                   |
| `core/*` imports from `formats/*`                                                           | **Never.** Enforced by `no-core-format-import`                                                                                                                                                                                                                                                                                                                                                                  |
| `core/*` reimplemented inside `formats/*`                                                   | **Never.** A second timer, ranking, or partition implementation living in a format directory because the `core/` version "didn't fit" is the exact defect this boundary exists to prevent                                                                                                                                                                                                                       |
| `tools/*`, `community/*`, `marketing/*` import a format's pure logic module                 | **Yes, only if pure and allowlisted** (owner, 2026-11-28): read-only calculation, no database, network, auth, storage or side effects. Never a format's data, RPC, outbox, live or screen code. The server stays the only authority on scores and results; a shared module only predicts or explains. Held by `src/formats/pureLogicBoundary.test.js` (allowlist plus a purity check of the whole import chain) |
| `formats/*` naming a module generically (`scoring.js`) while encoding format-specific rules | Wrong location — belongs under `formats/<format>/`, not `core/`, even with only one caller today                                                                                                                                                                                                                                                                                                                |

The test for every new module: **can a future format reuse this without editing it?**
If the answer requires a format check inside a `core/` file, the module needs a real
extension point, not a conditional.

v4.x's `shared/timer.js` is the cautionary tale: tick-based (`ms -= 100`), owned its
overlay by element id, held singleton module state. Cup Taster couldn't reuse it, so it
wrote a second, parallel heat timer that shared nothing with the first — and both
shipped in the same codebase. `core/countdown` (§14 T2.4) is engine-only by design: no
`setInterval`, `setTimeout`, `requestAnimationFrame`, or DOM reference anywhere in the
module, provable by grep. `core/timeclamp` is the one place the duration cap is
enforced, called by every entry path — never a second cap, and never a database `CHECK`
standing in for it.

`src/ui/tokens/` is subject to the same test applied to design rather than logic: a
token layer with format vocabulary or format-specific values baked in (e.g. Cup
Taster-only copy in a shared preview/demo) fails it the same way a `core/` file importing
`formats/*` would. Caught once in practice — see "Design tokens" below.

---

**Registering a person into an event from any format's form** (2026-11-20): use `core/phoneField.js` for the
phone box and its country select (styled by `core/phoneField.css`), and `core/registration.js` for the rest:
`REGISTRATION_LIMITS` (the RPC's caps), `phoneProblem(phone, country)` and `registerAndLink(orgId, eventId, person,
client)` (find or create the person by canonical phone, enter them, then the best-effort Seduh ID link). The format keeps
only its own fields and words. Cup Taster's roster and Throwdown's competitors both do this; a name-only entry
(`createEntry` with no person) can never link to a Seduh ID.

## Local patches are an anti-pattern — fixes go to source

A fix applied to one consuming file instead of the shared module/token it should have
come from creates a second copy of the same logic, silently. Live Seduh Score has paid
for this repeatedly — a header lockup pattern needing the same fix in four separate
files because one of them carried a local override instead of inheriting the shared
rule; a login-state fix that had to be applied in two places because the layout wasn't
unified into one shared surface in the first place. When a bug or a missing behavior
traces back to `core/`, `src/ui/tokens/`, or any other shared module, the fix lands
there — never as a one-off patch in the format or screen that happened to surface it.
If a shared module genuinely can't serve a new caller's need, that's a signal the module
needs a new extension point, not that the caller should route around it locally.

---

## UI rendering & focus management

**Rebuild-then-refocus, never refocus-then-rebuild.** Carried forward from Kira-Kira,
where this was the single most recurring bug class — fixed independently six separate
times. Cup Taster is structurally exposed to the same failure: `render()`-style
rebuilds that replace a DOM subtree via `innerHTML` and rebind every handler on every
state change are exactly the shape v4.x used. Four cuppers finishing within seconds of
each other on the scoring surface is precisely where a dropped tap would hurt most and
be least noticeable.

The rule: whenever an action both (a) rebuilds a DOM subtree from state and (b) wants to
move focus somewhere as a result, the focus call happens **after** the rebuild resolves,
never before — an element targeted before the rebuild may not exist once it lands.
Concretely: `await` the reload/re-render (or the store-driven equivalent), **then**
call `.focus()` on the post-rebuild element. Prefer centralizing reset/refocus logic in
one function every call site shares over patching each call site individually — this is
also the "local patches are an anti-pattern" rule applied to focus management
specifically.

**A status line that must outlive redraws is built once per mount.** A message such as "Event finished." created
inside `render()` is lost on the next redraw. Build the `role="status"` node once in the mount function, re-append it on
each render, and clear it only at the action that replaces it. Move focus to it only for a new error, not an old one a
late redraw re-inserts. When a redraw re-inserts the kept line, set `aria-live="off"` for that insertion and restore
`polite` on the next tick, so a screen reader does not read it again. Reference: `src/core/eventsScreen.js` (4.17.1).

---

## Migration workflow

- Local dev: `npm run db:reset` (wraps `supabase db reset` — applies every migration to
  a fresh local database). It runs under the database lock (`tools/db-lock.mjs`, exclusive) and waits for every pgTAP
  run in progress, because it recreates the database container.
- **pgTAP locally: `npm run db:test`** (`tools/db-test.mjs`, 2026-11-18). Each worktree tests in its own database,
  `seduh_wt_<worktree>`, in the same container. It is built from a clean base (Supabase's own schemas, none of ours,
  dumped once per Postgres image from a throwaway second project and kept in `.git/seduh-db/`) plus this worktree's
  migrations and `seed.sql`, applied with psql; the build takes about a minute and is skipped while a fingerprint of the
  migrations, seed and base still matches. The database has `statement_timeout` 120s and `lock_timeout` 30s, a run is
  stopped after 15 minutes (`--timeout-mins N`), and a leftover query from a killed run is cleared before the next one.
  Options: `--rebuild`, `--drop`, `--prune` (drops the databases of deleted worktrees). `npm run db:test:shared` is the
  old run against the shared `postgres` database, under the lock. CI is unchanged (one fresh stack, `supabase test db`).
- **The lock** (`npm run db:lock -- status | run [--shared] -- <cmd> | clear`): files in `.git/seduh-db-lock/`, shared
  by every worktree. Exclusive for anything that uses or resets the shared database (reset, Playwright), shared for
  per-worktree pgTAP. A holder whose process is gone, or older than 45 min (exclusive) / 30 min (shared), is cleared by
  the next caller. Not a Postgres advisory lock, because a reset drops the database that would hold it.
- Every migration needs a `-- rollback:` block, and the rollback must actually be run
  once, inside `begin; ... rollback;`, before the migration is considered done — a
  rollback block that looks correct and isn't (e.g. dropping policies but never
  disabling RLS, leaving a table in a deny-all state instead of "RLS off") is a real
  failure mode, not a hypothetical one.
- **Forward-only, with a sharp edge**: once a migration has been pushed to the linked
  cloud project, don't edit that file again — write a new migration instead. Check the Supabase
  MCP's `list_migrations` before deciding a file is still safe to touch (not a bare
  `supabase migration list`: in CLI v3 that lists the shared LOCAL database).
- `correct` (or any tally/standings position) is never a migration-added column —
  `schema-guardian` blocks this.
- NULL-aware uniqueness: anywhere two rows could both hold a relevant NULL (e.g.
  `event_entries.person_id` before a walk-up is matched to a `people` row), use a
  partial unique index, never a naive table-level `UNIQUE` — a table-level constraint on
  `event_entries (event_id, person_id)` would fire mid-merge (handoff §5.1).

---

## RLS pattern

Many organisations in one database (T-TEN, `HANDOFF-CORRECTION-002.md`; handoff §4's
"one organiser, one org" no longer holds). A person can belong to several organisations;
the console works in the one they have chosen. Audience surfaces have no login: an anonymous
caller reads only ACTIVE `live_sessions` rows (and published results), plus whatever the
narrow `SECURITY DEFINER` doors answer; `events` is closed to anon. Write anywhere requires
`org_members` membership in the owning org. Everything else is org-scoped read and
write. Every `FOR INSERT`/`FOR UPDATE`/`FOR ALL` policy needs an explicit `WITH CHECK` —
`USING` alone governs reads and the pre-image of updates, not what gets written; CI
(§14 T1.4, `supabase/tests/000_with_check_gate.sql`) fails the build if one is missing.
Every write policy in this schema is declared `FOR ALL` (one policy handling
insert/update/delete together, not three separate ones) — the gate's own query
accounts for this (`cmd in ('INSERT','UPDATE','ALL')`, not just the first two), since
`pg_policies.cmd` shows `'ALL'` for a `FOR ALL` policy, never `'INSERT'`/`'UPDATE'`
individually.

**The chokepoint**: `app.is_org_member(org_id)` — `SECURITY DEFINER STABLE`,
`SET search_path = ''`, fully-qualified `public.` references — never a policy on
`org_members` selecting from `org_members` directly (the classic Supabase recursion
bug, Postgres error 42P17). For tables without a direct `org_id` column, a chain of
resolver functions walks the FK graph up to `events.org_id` (`org_id_for_event` →
`org_id_for_stage` → `org_id_for_heat` → `org_id_for_heat_entry`, each built on the
previous) — the single place each join lives, so no policy re-implements the chain
inline. Mirrors Kira-Kira's `app.can_read_tx` chokepoint pattern.

**Base GRANTs are a separate layer from RLS, and both are required.** A role needs the
underlying table privilege before RLS is even consulted — new tables aren't
auto-exposed to `anon`/`authenticated` by default. Discovered directly (not from prior
knowledge) when the T1.3 RLS policies alone produced `permission denied for table orgs`
against a role with zero GRANTs; fixed with a dedicated grants migration.

**A table with two independent FKs that are supposed to agree needs an explicit check,
not an assumption.** `live_sessions.org_id` and `event_id` had no enforced relationship
until a live-proven cross-org exploit (an org member inserting a row with their own
`org_id` but another org's `event_id`) got caught in review — fixed with a
`before insert or update` trigger resolving the "real" org from `event_id` and
rejecting a mismatch. When adding a table with more than one FK that encodes the same
real-world entity from two directions, check whether the schema alone guarantees they
agree, or whether a trigger is needed.

**Cross-reference triggers refuse a non-member first.** Such a trigger runs BEFORE
row-level security and is `SECURITY DEFINER`, so unless it opens with
`perform app.refuse_non_member(<the row's org>, '<table>')` it answers a non-member with
its own message when guessed ids do not fit and the standard 42501 when they do: a yes/no
oracle about one id pair. Read the org with an `app.org_id_for_*_internal` resolver (they
never depend on who is calling), and compare with `is distinct from`, never `<>` (a
missing parent is NULL, and `NULL <> x` is NULL, which passes). `045` fails when a
`SECURITY DEFINER` `BEFORE ROW` trigger function has neither the gate nor the standard
refusal.

### How to add a tenant table (checklist; each item is enforced by a test that fails CI)

1. **Scope** it to an organisation: an `org_id` column, or a chain of immutable parents up
   to `events.org_id` with an `app.org_id_for_*` resolver (never a policy that walks the
   chain inline).
2. **Row-level security on**, a `_read` and a `_write` policy built on
   `app.is_org_member(...)`, and an explicit `WITH CHECK` on the write one (`000`).
3. **Freeze the parent columns**: a `before update` trigger calling
   `app.forbid_parent_change(...)` for `org_id` and for every parent id column, enabled,
   row-level and unconditional (`033` for `org_id`, `040` for every tenant table, `042`
   for the leaf tables). Do this in the same migration that adds the column.
4. **Base grants** (a separate layer from RLS) kept narrow: no privilege `anon` or
   `authenticated` does not use (`020`; production has narrow privileges, CI's database
   broad ones, so a test must hold in both). **Grant explicitly, in the same migration that
   creates the table.** From 2026-10-30 Supabase stops auto-granting new `public` tables to the
   API roles, so a table with no `grant` answers "permission denied" (also on `db reset`, CI and
   preview branches). Grant only what each role uses (usually `authenticated`; `service_role`
   holds no table privileges in production and our functions are `SECURITY DEFINER`, so do not
   add it by reflex). A table closed to every role on purpose goes in `DENY_ALL` in
   `supabase/migrationGrants.test.js` with the reason; that test fails otherwise.
   **Column-level insert and update grants: a client never chooses `id` or an audit column.**
   Grant `authenticated` INSERT and UPDATE on the listed columns only (`revoke insert, update ...;
grant insert (a, b, c) ...; grant update (a, b, c) ...`), leaving out `id`, `created_at` and
   `created_by` (let the column defaults fill them). Otherwise a client can name a primary key,
   and the answer to a conflict (`23505` on a plain insert, `403 ... (USING expression)` on an
   upsert, against `201` for an unused id) tells a member of any organisation whether a uuid is a
   row of another one. With the column grant, naming the column is refused by the privilege check
   (`403 / 42501`) before any row is looked at, identically for every id. Keep `org_id` and the
   parent ids in the UPDATE list so the freeze trigger (item 3) stays the answer for a move.
   First done for `org_person_affiliations` (`20261031120000`; `063` and
   `tests/e2e/affiliations-id-oracle-live.spec.js` hold it). A function that must write a column
   the client may not (for example `merge_people` copying `created_by`) calls a narrow
   `SECURITY DEFINER` helper that opens with `app.refuse_non_member`. Tables that predate this
   rule still grant every column (24 other tables as of 2026-10-31, among them `people`, `events`,
   `event_entries`, the `ct_*` and `btc_*` tables, `sessions`, `person_merges`); the owner decides
   if and when each is narrowed, one migration per table.
5. **Two ids that must agree** (a child and a parent from two directions): a
   cross-reference trigger that opens with `refuse_non_member` (above).
6. **Views** are `security_invoker`. Anything anonymous people need is a narrow
   `SECURITY DEFINER` function that checks its own input, never a table grant.
7. **Add it to the matrices**: `supabase/tests/040_cross_org_matrix.sql` (read, update,
   delete, insert and move, for anon, a signed-in stranger, each organisation's member and
   a member of both, with exact row counts) and, for every RPC that takes an organisation,
   event, heat, match, stage, slot, entry or person id,
   `supabase/tests/041_cross_org_rpcs.sql` (six cross-organisation attempts, each refused
   with the function's own guard). The completeness guards in both fail until you do.
8. **Cloud**: merging the migration's PR only deploys the frontend. Push the migration
   with `apply_migration` as a separate, owner-approved step, then compare
   `list_migrations` and re-run the advisors.

### Platform tables and admin functions (the admin console; not tenant tables)

The admin console (`ADMIN-CONSOLE-SPEC.md`, local only) has tables that belong to no organisation:
`app.platform_admins` and `app.admin_audit_log`. **Do not copy the tenant-table checklist for
them, and do not add an exemption to `033`/`040`/`042`.** The rules are these.
`supabase/tests/050_platform_tables_contract.sql` fails CI for the breaks it lists; its header states
what it cannot see (an ungated function with an innocuous name, a new `app` helper with an
innocuous name, roles other than `anon`/`authenticated`/`service_role`), and those are reviewed.

1. **They live in the `app` schema, never `public`.** The API does not expose `app`; the tenant
   guards cover `public` only, so nothing needs exempting. A platform table in `public` makes
   `040` fail (every table in `public` must be in its matrix), and `050` fails on the name alone.
2. **Row-level security on, no policy at all, and an ACL that names only the owner.** Non-exposure
   is not the control (the cloud's exposed-schema setting is a dashboard value, and `anon` and
   `authenticated` hold `USAGE` on `app`): the revokes are. Revoke the table, its identity sequence
   and every function you add (`revoke all ... from public, anon, authenticated, service_role`).
   `050` checks every table, foreign table, sequence and view in `app`: table, column and
   sequence ACLs (a grant to `PUBLIC` included), the owner, and that no default privilege is set
   for the schema.
3. **No foreign keys to tenant tables** from a history table (an audit log must survive an org or a
   login being deleted); an audit table is **append-only for everyone**, including the owner (a
   `BEFORE UPDATE OR DELETE` row trigger and a `BEFORE TRUNCATE` statement trigger, both
   `ENABLE ALWAYS`; see `047`). Be honest in the migration header about what the owner can still do.
4. **An admin function is a public `SECURITY DEFINER` function that opens with
   `perform app.require_platform_admin();` and nothing before it**: no declare initialiser, no
   argument default that calls a function (a default runs before the body). `048` checks that shape
   for every `public.admin_*` function a signed-in caller can run, and `050` that every function that
   touches the platform tables is `SECURITY DEFINER` with `search_path = ''` and not executable by
   `anon` or the service role. A function that writes is `VOLATILE` (`049` checks the three write
   RPCs). The console calls these with **POST** (a convention: nothing tests it, because PostgREST
   also allows GET for a `STABLE` function, which would put ids and emails in URLs and logs).
5. **Every refusal keeps a stable hint** (`admin_required`, `admin_mfa_required`,
   `admin_self_target`, `member_password_unset`, `last_owner`, ...): the UI switches on the hint,
   never the text. A wrapper around an existing function lets that function's own refusals through
   untouched and remaps only the one it must (and only by SQLSTATE **and** exact message).
6. **A change and its audit row are one transaction** (`app.admin_audit` is called last, outside any
   exception handler); a refused call writes nothing; a no-op writes nothing. The audit `detail`
   holds only the pinned keys per action (`049`), and no key may name a secret
   (`app.admin_audit_detail_ok`).
7. **Add the function to the guards on purpose.** A public function that takes a uuid needs an entry in
   `041`'s exemption list (its authorisation is the platform admin, not an organisation, and its test
   file is named in the comment); a new function that is named like admin/platform work or touches the
   platform tables goes in `050`'s exact list; a new reader or writer of the audit table goes in
   `047`'s set; a new read RPC gets its result columns pinned in `048`.
8. **Tests are written to fail.** A catalog check that reads a nullable column (`proconfig`, `relacl`)
   wraps its predicate in `coalesce(..., false)`: `not (NULL)` silently drops the row and the check
   passes for an unpinned function. Set the claims with BOTH `request.jwt.claims` and
   `request.jwt.claim.sub` to the same user, and clear `claim.sub` when there is no user:
   `auth.uid()` reads the legacy `claim.sub` first, `auth.jwt()` reads `claim` then `claims`, and they
   disagree if only one is set (the helpers in `046` to `049` show the pattern). Look only at audit ids
   above a baseline. Exercise success as the `authenticated` role, not only as the owner. Hand-run
   mutants of every rule and confirm the test kills each one.
9. **Cloud and seeds**: as for any migration, merging does not push it. The first admin is inserted
   by SQL by the operator, never in a migration. **No seed inserts an admin** (each test inserts its
   own inside its transaction; a local admin is inserted by hand, as `postgres`): do not add one to
   `supabase/seed.sql`, whose own header warns that `db reset --linked` would apply it to a linked
   project. Confirm the cloud's exposed schemas do not include `app` before pushing.
10. **A second writer of an existing rule shares its body, it does not copy it.** When a new admin function must
    apply the same rules as an existing one (T-GATE.C: `admin_payment_confirm` and `admin_grant_create`), move the
    validation and insert into an `app.*` helper that both call (`app.grant_insert`), and keep the public function's
    gate, its hints and its audit row in its own body. The existing pgTAP file for the original function, left
    untouched and green, is the proof that the refactor changed no behaviour. A copied rule drifts; the helper cannot.

---

### Seduh ID link: the owner's runbook (T-ID.B2, 20261030140000)

`people.global_person_id` is written by the database only: `public.link_person_identity(p_org_id, p_person_id)` (members, own
organisation's person, finds an identity for the person's phone, never creates one, returns nothing) and the owner. The guard
trigger lets a change through only when the transaction-local flag `app.seduh_link_write` is `'on'` and the role is not an
API role; a change of `phone` sets the link to NULL. A new function that must write the column sets the flag itself, and
`062` fails until it is added to its "only writers" list. Since Admin World W7 (`20261225100000`) the console does unlink,
merge, opt-out and dispute decisions for people with an open item (audited `admin_identity_*`, `admin_dispute_decide`,
`admin_privacy_request_*`; `src/admin/CLAUDE.md`). What follows is for owner SQL, using the same bodies, in ONE
transaction. Never put a phone or a name in a note.

- **Unlink one organisation's person (durable).** `select app.seduh_person_unlink('<person>');` It blocks re-linking until
  the person's phone changes. To lift it: delete the `person_link_blocks` row.
- **Merge identity X into Y (duplicate identities).** `select app.seduh_identity_merge_apply('<Y kept>', '<X merged>', '<operator user id>', '<duplicate_person|phone_changed|recycled_number|other>');`
  It refuses an opted-out or already merged side, a merged side holding an account or reserved number, two claimed
  accounts and an open privacy request. The tombstone keeps its `display_name`. **A name is blanked only on an erasure or
  objection request for that person**; it is never a side effect of a merge.
- **Opt out (erasure/objection, E1).** `select app.seduh_identity_opt_out('<id>');` (completing an erasure or objection
  request in the console does the same). The
  phone stays as the suppression record. The link function still links an opted-out identity (inert), on purpose, so the
  readable link cannot tell a member which phones objected.
  **Time limits (owner decision 2026-11-03, published on the Privacy page):** acknowledge within 10 days and complete within 30 days of
  receiving the request. Requests arrive at the DPO address (`CONTACT_EMAIL` in `src/marketing/trustContent.js`); the owner runs the SQL above.
  **Queue review:** the owner reviews the Seduh ID feed queue (`app.seduh_feed_review()`) weekly, covering every podium published since the
  last review. The feed stays in `queue` mode; `auto` is not scheduled and is decided again only after several real reviews.
- **Accepted signals (spec 3.3):** a member can learn that an identity exists for a phone they type in (a published non-test
  result exists); a member of two organisations sees the same uuid for the same person.

### Seduh ID: the owner's own identity (#0001) and a phone correction (T-ID2.B2, owner SQL, no code)

Adding a person to a roster does NOT create an identity (`link_person_identity` only finds one); only the feed does, from a published,
non-test result. Two cases need owner SQL. Each is ONE transaction, run locally first, in the cloud only with the owner's approval. Never put
a phone or a name in a note.

**(a) Creating the owner's #0001 identity.** The owner has no published event. (1) In the owner's own organisation, add them to a roster (any
event, a test event is fine) with their real phone in international format; that gives a `people` row. (2) Create the identity and link it:

```sql
begin;
insert into app.seduh_identities (phone_e164, display_name, country, source, status)
select p.phone, p.display_name, nullif(btrim(p.country), ''), 'archive', 'active'
  from public.people p where p.id = '<owner person uuid>' and app.is_e164(p.phone)
on conflict (phone_e164) do nothing;                 -- reuses one that already exists
select set_config('app.seduh_link_write', 'on', true);
update public.people p set global_person_id = i.id
  from app.seduh_identities i
 where p.id = '<owner person uuid>' and i.phone_e164 = p.phone and i.status <> 'merged' and p.global_person_id is null;
select set_config('app.seduh_link_write', '', true);
select p.global_person_id from public.people p where p.id = '<owner person uuid>';   -- must be one uuid; if null the identity is a merged tombstone: link to its merged_into target instead
commit;
```

(3) Then reserve number 1 and claim, by "Seduh ID claim" below (the owner's full path; B3a replaced the hand `insert into app.seduh_accounts`).
A roster-only person with no published result has no record to show: the profile is the owner's self-reported entries (Phase C).

**(b) Re-creating or re-linking after a phone correction.** A change to `people.phone` sets `global_person_id` to null (the guard trigger), and
nothing re-links on its own: the new number has no identity until one is created. `link_person_identity` re-links only if an identity for the new
number already exists (the roster's own phone-edit asks it to, best effort). If none exists: run the same statement as (a) for that person
(`app.is_e164` guards the number); if the old identity is now wrong, unlink or merge by the "Seduh ID link" runbook above. A result published
before the correction still reaches the new link, because the door matches by name and café, not by phone. Check afterwards that the person's
`global_person_id` is the identity for the new number, and that the old number's identity is not left with nobody (the weekly review lists orphans).

### Seduh ID backfill: the owner's runbook (T-ID.B4, 20261031100000)

The one-time step that creates identities. `app.seduh_identity_backfill(p_apply boolean)` (owner only: no API role, `service_role`
included, can execute it, and it refuses one by name) reads the published, non-test results and answers with counts and uuids only
(never a phone or a name). `false` is a dry run that writes nothing; `true` creates and links. Three scripts in `supabase/scripts/`:
`seduh_identity_backfill_dry_run.sql` (read only), `seduh_identity_backfill.sql` (ends in ROLLBACK until you change it to COMMIT) and
`seduh_identity_backfill_undo.sql` (same). **"Named in a published result"** means: the payload's `podium` (or full `standings`, when
published) holds a name and cafe that exactly ONE entry of that non-test event matches (trimmed; payloads carry no ids and must not
start to), and that entry has a person of the event's organisation. Roster-only people, entries the payload does not name, walk-ups,
test and unpublished events create nothing; a slot that matches several entries, or none, is counted and skipped, never guessed.
Per named person: non-E.164 phone skipped and listed; an owner-blocked person left unlinked (no identity made for them); an existing
identity for the phone (any status, a tombstone resolved through `merged_into`) is reused and never overwritten; otherwise one is created
(`archive`, `active`, the earliest published record's name cut to 120). A person already linked to a different identity is left alone and
listed. A new function that writes `people.global_person_id` must be added to the "only writers" list in test `062`.

1. Push the migration (owner approval; compare `list_migrations`), then run the dry run and read it. Expected skips are listed by person id.
   **Vet the results first:** organisation members write payloads, entries and people, so a forged "published result" can name any phone
   (security review, confirmed). `creates_by_result` lists each result with its organisation, event and identities it would create; check them
   against events you know are real and pass only those result ids as the second argument (`array['<id>']::uuid[]`) in the dry run and the run.
2. Run `seduh_identity_backfill.sql` with ROLLBACK first; read both reports (the second must say 0 to create, 0 to link). **Save
   `created_identity_ids` and `linked_person_ids` from the first report** outside the repo, then change the last line to COMMIT and run again.
3. **Undo a committed run:** paste the two lists into `seduh_identity_backfill_undo.sql`. It unlinks only those people (and only if still linked
   to one of those identities) and deletes only those identities, and only while they are still `archive`/`active`, have no linked person and
   no tombstone points at them; an identity that gained a person since (the link function is legitimate) is kept and counted. Identities that
   existed before the run, and links made by anyone else, are never touched. Deleting an identity is irreversible.

### Seduh ID feed: the owner's runbook (T-ID.D1, 20261103100000 and 20261103110000)

The archive feed (Layer 1b) is how an identity gets created from a published podium or full standings after the one-time B4 backfill (T-ID2.B2, 20261117100000: the feed reads `standings` as well as `podium`). It is **review-queue
first**: a publish only puts the result's id on a queue, and the owner decides what runs. Everything is in the `app` schema, owned by the
database owner; no API role (`service_role` included) can read or write the queue or the mode or call a feed function, and each function
also refuses an API session by name (as B4's does).

- **`app.seduh_feed_mode`** (one row): `off` (the default; nothing is queued and the run is refused), `queue` (the first live mode) or `auto`
  (built, off), plus `org_daily_cap` (8) and `global_daily_cap` (40) for `auto`. Change it with owner SQL (`supabase/scripts/seduh_feed_mode.sql`)
  and record the change in the CHANGELOG or a note: nothing writes an audit row for it.
  The switch `app.seduh_feed_mode.console_actions` (default false) gates the admin console's Approve: while off, `admin_seduh_feed_approve` and the
  `p_via = 'admin'` path of `app.seduh_feed_apply` refuse everyone (`seduh_feed_console_off`). Owner SQL only. Since 2026-11-29 the console draws Approve while the switch is on; the call goes through the Worker route `/admin/api/seduh-feed-approve` and the database also requires the edge-key header (`app.seduh_feed_mode.console_gate_hash`, `app.require_edge_gate()`) and a plan equal to `admin_seduh_feed_preview`'s counts (`feed_plan_changed`). For `p_via = 'admin'` the API-role-by-name refusal is replaced by `app.require_platform_admin()` plus this switch, so `seduh_feed_apply` must never be granted to an API role.
- **`app.seduh_feed_queue`**: one row per published result of a non-test event that names people (a podium or full standings) (`result_id`, `org_id`, `state` = `queued` / `processed` /
  `rejected` / `undone`, times, and after a run the uuids of the identities created and the people linked). Ids only: no phone, name, cafe
  or free text (`last_error` is a SQLSTATE). A changed payload on a result already dealt with puts it back in the queue (the lists undo needs are kept);
  an identical re-save does not. A result with neither a `podium` nor `standings` (a stub) is never queued. A podium-only result later widened to full standings is a changed payload, so it is queued again and the next run creates only the added people. There is no foreign key, so the row outlives the result.
- **The trigger** `trg_public_results_seduh_feed` is an **AFTER ROW** trigger on insert and on update of `payload`, `SECURITY DEFINER`,
  `search_path ''`, and **fail open**: its body swallows every error, so a publish never fails because of the feed. It is AFTER, not BEFORE, so
  test `045`'s guard (SECURITY DEFINER BEFORE ROW triggers, which run ahead of row-level security) does not match it; `045` is run to confirm.
  Because an error is swallowed silently, `app.seduh_feed_review()` reports `podium_results_not_queued` (it also counts a standings result; the key keeps its old name).
- **The creating rules are B4's, podium and standings** (`app.seduh_feed_slots_internal` reads `podium` union `standings`, the same slots as B4's; since T-ID2.B2 the two plans are equal for every result). Test `071` pins that the two plans agree, and
  that the leftover identities and links of a run are the same as B4's for the same results; `081` pins the standings behaviour. In `auto` mode the default caps (8 per organisation, 40 in all per 24 hours) hold a full event of more than 8 new people queued: that is why the owner reviews and runs it in `queue` mode. Same skips (test event, bad phone, owner-blocked,
  merge cycle, ambiguous or unmatched name), same reuse (an `opted_out` identity is linked but inert and never un-opted; a tombstone resolves
  to the kept identity; an existing identity is never overwritten), same refusal to overwrite a link. A phone change after creation nulls the
  link (the existing guard) and nothing here re-links by itself: a processed result is not run again unless a changed payload re-queues it, and then the
  owner's next run reads the person's CURRENT phone, as B4 would (pinned in `071`; flagged for the owner). A member's republish re-queues only a
  `processed` result; it keeps `processed_at`, so the caps cannot be reset by republishing, and a result the owner rejected or undid stays that way.
- **THE FORGERY GAP IS NOT CLOSED.** Members write payloads, entries and people, and nothing validates a payload against the scores, so a member
  can stage a non-test event, a person holding any phone and a podium naming them, and publish it. That is why `queue` is first: the review
  below is the control. `auto` removes the human; its caps only bound the damage. At Layer 1 an identity is unreadable and cannot be claimed
  (Layer 2 needs proof of control), so the harm is pollution and a stronger phone-existence signal, not exposure. Do not describe it as closed.

**Order of the owner's rollout** (a separate approval; merging the PR does not touch the cloud database): (1) check `app` is still not an exposed schema;
(2) push the two migrations (`apply_migration`; compare `list_migrations`); (3) leave the mode `off`, check the review answers and the admin
console shows the four queue counts (zeros); (4) publish the Seduh ID wording (the D1d sentence in `design/copy/seduh-id-wording-DRAFT.md` 1g), then
`update app.seduh_feed_mode set mode = 'queue'`; (5) review, then run.

**Review and run** (`supabase/scripts/`): `seduh_feed_review.sql` (read only) prints, per queued result, the organisation, the event and what a run
would create, reuse and skip, plus `by_org`, the last-24-hours figure and the queue counts, ids and counts only. Check each organisation and event against
events you know are real, **reject** what you do not recognise (`seduh_feed_mode.sql`, block 2), and put the trusted result ids into
`seduh_feed_run.sql` (`app.seduh_identity_feed(uuid[])`: no "all", refused while `off`; it ends in ROLLBACK until you change it to COMMIT). A run is
planned over all the chosen ids together, exactly as B4's restricted run is. The report holds `created_identity_ids` and `linked_person_ids`; the same
lists are recorded on each queue row.

**Undo** (`seduh_feed_undo.sql`, `app.seduh_feed_undo(uuid[], boolean)`, dry run first): for the chosen processed rows it unlinks the recorded people who are
still linked to an identity one of those rows created, and deletes a created identity only if it is still `archive`/`active`, nobody is linked and no tombstone
points at it; an identity that gained a person since, was opted out since, or has a tombstone pointing at it is kept and counted. The rows become `undone`.
Undo the results of one run together: an identity is credited to the result holding the earliest record of its phone, so undoing only a later result that names the same person leaves that person linked. Deleting an identity is irreversible: reject before running rather than undo after.

**`auto`** (do not switch it on before the owner has answered the open points in the build brief: the opt-out procedure and its time limit, who reviews the queue
and how often, the DPO address): `app.seduh_feed_auto_run()` does nothing unless the mode is `auto`; it works the oldest queued results one at a time, each in its
own sub-transaction, and leaves a result queued when its new identities would take its organisation over `org_daily_cap`, or the platform over `global_daily_cap`,
counting what was created in the last 24 hours (a result processed twice can over-count, never under-count; one result that alone exceeds the cap waits for the
owner). It is **not scheduled** by the migration and `archive_tick` is not edited: add a `pg_cron` job for it as a separate owner step.

**Retention** (owner decision 9): queue rows older than 12 months can be purged (`seduh_feed_mode.sql`, block 3); a purge also drops the lists undo needs for those rows.
**Console:** `admin_seduh_id_counts()` adds four integers (`feed_queued`, `feed_processed`, `feed_rejected`, `feed_undone`); the Seduh ID screen shows them. Counts only.
**A new function that writes `people.global_person_id`** must be added to the "only writers" list in test `062` (the feed's creating step and undo are there).

### Country history: the owner's runbook (T-CTY.1 and T-CTY.2, 20261113120000)

What it is: past results that a competition's organiser supplies (first source: the ASEAN Coffee Federation's BTC 2023
to 2026), shown on public country pages as "From the organiser's records". The tables `app.historical_results` and
`app.historical_round_scores` are platform data (`app` schema, no policy, no API grant, owner SQL only), not tenant
tables, so `040` and `042` do not apply. The only readers are two anonymous doors, `public_country_record(code)` and
`public_country_index()`: they return LISTED rows only, with `provenance = 'organiser_archive'`, no ids and no source or
permission text; an unknown country gets an empty record, never an error. Counts, "best finish" and wins and losses are
derived in the door, never stored. **Live BTC events are not read yet**: `public_country_record` has a marked empty
branch (`v_live`, provenance `seduh_score`) for them, to be filled once `is_shadow` and the payload country exist.
Shadow-run results must never appear.

**The permission rule.** Loading is publishing: anyone holding the public anon key can call the doors, with or without
a page. So no row exists without a `permission_ref` (the database refuses NULL and blank), and the ref says who allowed
what and when (today: "ASEAN Coffee Federation, via the owner, 2026-11-13: approved for the Board presentation"). That
permission covers the Board only. A wider listing, or search indexing of the pages, needs a further OK (spec CP4). **The
real files and the generated SQL are never committed** (the repository is public): keep them outside the repo, or in
`scripts/country-history/out/`, which is gitignored; never `git add -f`.

**0. Intake** (optional): the `history-intake` skill (`.claude/skills/history-intake/SKILL.md`, `/history-intake`) turns
the organiser's images, PDFs or pages into the two CSVs, has a fresh agent re-transcribe them to catch misreadings,
runs step 1 until it passes and writes the questions file. It stops there; steps 2 onwards still need the owner.

**1. Preview** (changes nothing, connects to nothing):

```bash
node scripts/country-history/import.mjs --template <template.csv> --rounds <rounds.csv>   --permission-ref "<who allowed it, and when>" --supplied-on <YYYY-MM-DD>
```

It prints errors (they block a load), warnings (for you to decide) and the counts a load would give per year and per
country. It checks: ISO country names and codes, the stage and round vocabularies, a year from 2000 to this year,
R1 + R2 = the printed total, the bracket of each year (8 quarter-finalists, 4 semi-finalists, a final of 2 and a
third-place match of 2, the quarter-finalists the top 8 of the preliminaries), every pairing the same on both sides, the
stage and placement each team's rounds imply against the template, duplicate rows, and a missing `permission_ref`.
Warnings: a name that looks like a person's (spec 6.2), two spellings that look like one team (a team is the same team
only when the owner says so), a tie at the quarter-final cut. The template's `score_note` text is not loaded (the rounds
are the source of truth). Unit tests use fictional data only (`scripts/country-history/lib.test.js`).

**2. Load.** Add `--write-sql <file>`; it writes only when there are no errors. Read the file, then run it as owner SQL:
locally (`docker exec -i supabase_db_seduh-score-next psql -U postgres -v ON_ERROR_STOP=1 < file.sql`, after
`npm run db:reset`) to prove it; for the cloud, **only after the migration is merged and pushed, and only with the owner's
approval**, by the same owner-approved route as other owner SQL (the Supabase MCP's `execute_sql`). It is one
statement in one transaction and ends with a count per year: compare it with the preview.

**3. Correct.** Fix the source CSV and run steps 1 and 2 again: the load upserts on `(competition, edition_year,
country_code, team_name)` (a correction updates the row, never duplicates it), upserts the round scores, and deletes
round rows of the loaded teams that the file no longer has (only when a rounds file is given: a template-only load never removes round scores). A team is a new team when its name changes. It never touches
`listed`, so a row you unlisted stays unlisted when its file is loaded again.

**4. Unlist** (a removal is never a delete; the row and its rounds stay, both doors stop showing them at once):

```sql
update app.historical_results set listed = false where competition = 'btc' and edition_year = 2024;               -- a year
update app.historical_results set listed = false where competition = 'btc' and edition_year = 2024 and country_code = 'BN';
update app.historical_results set listed = true  where competition = 'btc' and edition_year = 2024;               -- list again
```

Corrections and removals asked for by the organiser: acknowledge within 10 days, finish within 30 (CP7).
**Adding a competition** (the database allows `btc` only, CP5) or a stage is a new migration, on purpose. A new
`app` table here must be added to `050`'s pinned list (done for these two).

**The pages on top (T-CTY.3 to T-CTY.5, v4.10.0).** `/id/country/` and `/id/country/<iso2>/` read the two doors; they are `noindex` and nothing public links to them. Every entry point is gated by the single constant `COUNTRY_PAGES_PUBLIC` (`src/core/countryPages.js`), false until the owner widens the permission (CP4). To look at the pages with real data: run the import above into the LOCAL stack only, then `npm run dev` and open `/id/country/bn/`. Never commit real data, generated SQL or screenshots of it.

### Archive pipeline: the tick (T-ARC.1, 20261101100000)

`app.archive_events` (one row per event, bare uuids, no foreign key) and `app.archive_tick(p_enqueue_from)` are database-owned: no API role,
`service_role` included, can read, write or call anything here, and the tick refuses an API session by name. The tick is the scheduler's one
entry point and is **dark** (does nothing) while `results_archive_optional` is unenforced. It is meant to be called by `pg_cron` every five
minutes as the database owner: `select cron.schedule('archive-tick', '*/5 * * * *', $$select app.archive_tick('<flip moment>')$$)`. The
**floor** argument matters: without it the tick makes no new rows (it only works existing ones), and with it too early the tick would publish
events that ended long before organisers were told. `pg_cron` is NOT created by any migration; creating it in the cloud is a separate,
owner-approved rollout step (T-ARC.7). Operating it: `select state, count(*) from app.archive_events group by 1` (owner SQL); a `failed` row
(five errors, `last_error` holds the SQLSTATE) is reset by `update app.archive_events set state = 'pending', attempts = 0, next_try_at = null`
after the cause is fixed. Every state but `pending` is terminal and never revisited, which is what makes a Community organiser's unpublish
stick. Tests call the tick directly (`066`); the skip-locked behaviour between two sessions is `supabase/tests/manual/archive-tick-concurrency.sh`.

**The podium comes from a snapshot the organiser's browser prepares (all formats since PR 830, 2026-12-25).** Without one the tick lists
the event by name only. A new format registers a builder with `registerArchiveSnapshotBuilder(format, buildPayload)` in its own
`archiveSnapshot.js` (`core/archiveStaging.js` never imports a format), returns null for an undecided podium, and calls
`stageArchiveSnapshotFor(event, handlers)` where its Final is confirmed and when a decided event's dashboard opens; finishing an event does
it for every format (`main.js`, `onEventFinished`). It never runs for a test event and never blocks the organiser. The tick's freshness check
must also read the new format's tables (`20270124100000`), or a Final undone after the snapshot would publish the old podium.

### Results-only hosting: the event, the door and the review (phase 1, 20261230100000, live since 5.14.0)

- **The event is the key.** A results-only event is `events.format = 'results_only'`. Readers, the archive tick and the feed must
  decide by the event's format. Never by `payload.format` or `payload.source` alone: `publish_event_results` accepts any payload for
  an ordinary event, so those labels are self-declared there. Only the database writes the labels, and only for this format.
- **One door to publish.** `trg_public_results_results_only_door` (guard `app.guard_results_only_publish`) on `public_results` refuses
  every API write for a results-only event. The only writers are the doors: `submit_results_only`, which stores the submission and
  auto-publishes only for an organisation with an earlier human-approved submission; and `admin_review_results_only`, which runs the
  platform-admin gate and writes an audit row (`results_only.approve` or `results_only.reject`). Unpublish (a delete) stays allowed.
- **Exact review version.** `admin_review_results_only(submission, decision, note, expected submitted_at)` refuses with
  `submission_changed` when the row was resubmitted after the admin opened it. The admin screen must send back the `submitted_at`
  string the database returned, with its microseconds. A JS `Date` drops them and would always fail the check.
- **Text.** Placing names, teams, event fields and notes go through the stricter set (C1 controls, soft hyphen, variation selectors,
  Unicode tag characters) before storage. Placings keep ties and gaps; a placing without a `place` is refused.
- **Plan key.** `results_only_hosting` is free and unenforced, like every key. No call site branches on it yet.
- **Tests:** pgTAP `120`, plus the matrices (`037`, `040`, `041`, `050`, `052`, `056`, `069`).

### Entitlement hooks (database checkpoints; T-GATE.B3, 054)

Gating is enforced in the database, never only in the client. The rules a new hook or cap must follow (the
pattern is in `20261023120000_entitlement_enforcement_hooks.sql`; the spec is `GATING-SPEC.md`, local only):

1. **Ask `app.has_entitlement` / `app.entitlement_limit` and nothing else.** A hook is a no-op while its key is
   unenforced (the seed), so it can ship dark and behaviour is unchanged until a key is flipped. A new key is
   seeded off.
2. **A tenant write's hook opens with `app.refuse_non_member(...)`** (a `BEFORE` row trigger runs before row-level
   security, so the standard refusal must come first; test `045`). A refusal is 42501 with a stable hint
   (`entitlement_required`, `entitlement_cap_reached`, ...) and the key in the DETAIL; the UI reads the hint.
3. **An exemption is an explicit allow-list of one, never a list of known values.** An unknown enum value (a
   format the database does not know) is capped or gated as the strictest branch (fail closed). B3's draft skipped
   the cap for any value off the known list; the first fix exempted `btc` and `guess_the_bean`, and an independent
   check found an off-list value still getting through; the final fix exempts `btc` alone.
4. **A cap is counted under a per-parent advisory lock**, over the rows that count (non-withdrawn), and applies to
   the insert AND to every path that adds a counted row back (a reinstate is an UPDATE, not an insert).
5. **A snapshot column is written only by a database definer function.** The trigger checks `current_user`, so a
   member's direct UPDATE is refused even for their own organisation (23001); the stamp itself is set once.
6. **A snapshot is a no-op until a key is enforced**, so events that go live while dark are not frozen at the
   lowest tier. A change of tier after go-live goes through an audited, upward-only admin function.
7. **A column that decides which cap or gate applies** (`events.format`) joins the immutable-parent trigger,
   or a Community organisation can change it to dodge the cap.
8. **A fact the database owns (T-GATE.B4, `events.ended_at`) is written by named definer functions only.** Three parts,
   all needed: the column is nulled on an API insert (a client cannot pre-set it), an API UPDATE of it is refused 23001
   (a `BEFORE UPDATE OF` trigger with a `current_user` check), and the definer functions that may set it are the
   only writers. A status change the client can also make (`concluded`) is accepted as the trigger's own stamp only
   when the organiser can already do the same thing through a definer function (the migration header says why).
9. **A gate that needs a child row is checked at the first transition that creates the child's state, not at the
   parent's creation.** A Per-event grant is scoped to an event, and an event does not exist until it is created, so
   B3's creation-time `btc_format` check refused the very buyer it was for. B4 moved it to first go-live (where the
   event exists and the snapshot is taken).
10. **A restrictive-policy lock binds every invoker path too, so a lock must be read by the definer paths it must leave
    open.** The Per-event window lock (T-GATE.B5, 056) is a RESTRICTIVE row-level-security policy on the event's child
    tables. Every invoker trigger and function that reads or deletes those rows then sees zero of them while the event
    is locked, and does nothing silently. B5's `app.btc_delete_event_children` (a BEFORE DELETE trigger on `events`) would
    have left a locked BTC event undeletable, with its bracket and match rows still in place; it is now SECURITY DEFINER,
    and refuses anything but that trigger (`tg_op`, `tg_table_name`). Rule: when a lock is added, list every invoker
    trigger or function that touches the locked tables, and for each one the lock must NOT close (here, the organiser's
    own delete of an event), run it as definer with a guard that refuses any other caller. Test 056 holds the delete case.

## Night mode: one theme for every console and dashboard (9 Dec 2026)

Owner decision: night mode is app-wide and consistent, not per screen. Rollout order: BTC screens first (before the 15 Dec
presentation), then the other organiser screens, then format screens, then public pages and tools.

**How it works (read this before adding or changing a screen).**

- **One rule:** this device's saved choice (`localStorage` `seduh.consoleSurface`), else the device's own dark setting, else day.
  Code: `src/core/consoleSurface.js` (`resolvePublicSurface`, `initConsoleSurface`, `buildSurfaceSwitch`).
- **One place it is set:** `<html data-surface="stage">`, by the app shell (`core/appShell.js`) on mount, and before first
  paint by `public/theme-init.js` (a blocking `<script src>` in `<head>`; the CSP allows `'self'` scripts only, so it cannot be
  inline). A new entry page (a console, dashboard or tool) adds that one script line (and links `core/consoleSurface.css` for the switch) and calls `initConsoleSurface()`.
- **One switch:** a compact pill ("Night" and a small track), once per console, inside the shell menu. A screen NEVER builds its
  own switch, never sets `data-surface` on `<html>` itself, and never restores it on unmount. (The BTC dashboard and the
  registration form each had their own; they now use the shell's.)
- **Stage on an ELEMENT is the projector;** stage on `<html>` is the console at night. CSS that is for big screens only must
  say so (`:not(html)[data-surface='stage']`), as the test-data bar's larger text does. This is why the bar was a different
  size at night (owner screenshots, 9 Dec).
- **Night is for console pages only.** `main.js` calls `shell.setPageNight(showChrome)` on every route change: audience pages
  (projector, phone, splash) and the public registration form (all `chrome: false`) have `<html>` cleared and keep their own look
  (the form handles its own day/night on its root). `public/theme-init.js` also skips `#/live/` and `#/register/`. Any new
  `chrome: false` page gets this for free; a page that wants night itself must set it on its own root.
- The admin console keeps its own session-only choice (spec D-A15). It does not use this module.

**Per-screen checklist.** (1) Colours come from tokens only (`--color-*`), never a hex, `white` or `--clr-*` step, unless the
thing must be fixed in both modes (a QR code, the test-data bar's violet). (2) Look at the screen at 360px in day AND night
before wider. (3) Text and controls meet contrast in both. (4) Nothing sets a size or shape per mode except through a token.
(5) No local switch. (6) Add the screen to the "done so far" list below.

**Traps found.** A shared class styled under `[data-surface='stage']` changes in the console at night unless scoped; a bar
whose dark stripes equal the night canvas loses its shape (frame it); a second `matchMedia` query breaks tests that count the
layout breakpoint (filter `prefers-color-scheme`).

**More traps (PC night pass, 9 Dec):** a plain `<a>` with no colour is browser-blue, unreadable at night (give it `--color-text`, underlined); native controls (checkbox, radio, date picker, scrollbars) follow `color-scheme`, which `base.css` now sets from the surface, with `accent-color` from the tokens; every organiser screen of a test event must draw the TEST strip (`renderStatusBand(event)`).

**Done so far:** shell menu and switch; BTC event dashboard; registration form; test-data bar. Registration setup and list (links, native controls, TEST strip). Community tools (Timer, Brew Planner, Random Selector, Throwdown Planner) and the Guess the Bean host page: one Night pill in the shared tool chrome (`community/toolChrome.js`), `theme-init.js` and `core/consoleSurface.css` linked in each entry. **Seduh ID pages (profile, hub, claim, My Seduh ID) have the pill too (23 Dec 2026), with ONE different rule: first visit is NIGHT** whatever the device says (`resolveDarkFirstSurface`), then the saved choice. Built by `marketing/idSurface.js` `themedPage` (the page root carries the surface, the pill sits in the public header; these standalone pages have no shell, so `themedPage` also sets `<html>` so the body behind a short page and an iPhone overscroll bounce are dark too). Already dark by design (no switch): the landing, Tour, Pricing, About and trust pages, Results, country pages, projector and audience screens. A card that must stay dark in day (the badge Latest unlock) sets `data-surface="stage"` on itself. Audience phone pages (Guess the Bean play) stay as they are.

## Testing

- **JS**: Vitest, `*.test.js` next to the file it tests. `npm test` runs everything
  under `src/**`, `supabase/functions/**`, and `eslint-rules/**` (see `vite.config.js`'s
  `test.include`). Pure logic in `core/` gets thorough unit coverage, including the
  exact negative cases each build-plan task names (handoff §14) — not just a happy path.
- **Testing a custom ESLint rule**: use `new Linter().verify(code, config)` inside plain
  Vitest `it()` blocks, not ESLint's `RuleTester` — `RuleTester` expects global
  `describe`/`it` (Mocha-style), which this project doesn't configure (`vitest.config`'s
  `test.globals` is unset), and silently produces "No test found in suite" instead of
  running anything. `eslint-rules/no-raw-elapsed-write.test.js` is the reference shape.
- **A grep-style "this module has no X" test can match its own comment.** A test reading
  a module's source and regex-checking for banned APIs will also match the module's own
  header comment explaining _why_ those APIs are absent (the exact trap
  `no-trio-vocabulary` hit in Phase 0, and `countdown.test.js`'s engine-purity test hit
  again in Phase 2). Require call-parens/property-access (`setInterval(`, `document.`)
  rather than bare word matches.
- **SQL**: pgTAP, `supabase/tests/NNN_description.sql`, numbered so
  `000_with_check_gate.sql` (the T1.4 CI gate) runs first. Every file wraps in
  `begin; ... select plan(N); ... select * from finish(); rollback;` so nothing persists
  between runs. Fixtures insert `auth.users` rows directly, then simulate a specific
  user via `set local role authenticated; set local request.jwt.claim.sub = '<uuid>';`
  — reset both after each block.
- **A pgTAP assertion on a `limit N` result needs distinct sort keys.** Inside one test
  transaction `now()` is frozen, so every row inserted with a default `updated_at` ties,
  and a tie-break on a random `gen_random_uuid()` id makes the test pass or fail by
  chance (`059_public_live_now.sql` test 22 failed about 4 runs in 10). Give the rows
  the test cares about explicit, different timestamps.
- **Phone numbers (T-ID.A3, database and client).** `src/core/phone.js` is the only place a typed phone
  is interpreted; the database only checks the E.164 shape (`app.is_e164`), so a new
  country rule or a library bump is a client change plus a case in
  `tests/fixtures/phone-cases.json`. Run `npm run fixtures:phone` to regenerate
  `supabase/tests/060b_phone_fixture_cases.sql` (the database is held to the same cases;
  a vitest test fails when it is stale). Never edit the generated SQL by hand. See
  `src/core/CLAUDE.md` (`phone`).
- **E2E**: Playwright, `tests/e2e/*.spec.js`. `test:e2e` runs against a production build
  served by `vite preview`. This is a real project dependency (D25, diverging from
  Kira-Kira's ad-hoc use) because three live surfaces — organiser, projector, phone —
  must be proven to agree on one countdown, which Vitest alone can't reach.
- **A test that only proves "it didn't throw" doesn't satisfy any task's acceptance
  criteria.** `test-auditor` exists specifically to catch this — read a task's AC before
  writing its test, and make sure the exact cases it names (e.g. T2.1's `N=2..12`
  table, T2.2's non-first-in-list tie) are present as separate cases, not folded into
  one assertion that could pass on a subset.
- **Windows note**: Vite's default dev/preview host resolves to the IPv6 loopback first
  on this machine, which breaks Playwright's `127.0.0.1` readiness check. `server.host`
  and `preview.host` are pinned to `127.0.0.1` in `vite.config.js` — don't remove this
  thinking it's redundant.

---

## Design tokens

`src/ui/tokens/*.css` — plain CSS custom properties, real as of 2026-08-22 (shipped
ahead of Phase 4; see `CHANGELOG.md`'s "Design system foundation" entry for what shipped
and what review found). `src/ui/tokens/DESIGN.md` is the source of rationale — this
section only records the conventions a new screen or token needs to follow.

- **Import order is fixed**: `index.css` pulls in `fonts.css` → `colors.css` →
  `typography.css` → `spacing.css` → `base.css`, in that order. A screen imports
  `index.css`, never an individual token file directly.
- **One neutral ramp, two surface modes.** `--clr-clay-50`–`950` is the only color ramp;
  `:root`/`[data-surface="paper"]` (light) and `[data-surface="stage"]` (dark) both draw
  from it. Every semantic token (`--color-accent`, `-danger`, `-success`, `-warning`,
  `-gold`) follows one symmetric rule across both modes — paper is a dark tone + white
  `-contrast`, stage is a light tone + `clay-950` `-contrast` — so a new semantic token
  must supply both mode's values in that shape, never a one-off exception.
  `data-surface="stage"` goes on the projector root only; don't hand-build a second dark
  theme anywhere else.
- **`--color-test` (violet, `#6b21c9`) is reserved exclusively for `is_test` indicators**
  (handoff D9) and is fixed across both surface modes. Never reused for a brand color,
  a semantic state, or a future feature's accent.
- **No `box-shadow` token exists, anywhere** (D31, `CHANGELOG.md`). Elevation is a
  border (`--color-border*`) or a background-color step, never a shadow — this is a
  convention enforced by review, not a lint rule, so watch for it specifically in any
  new component.
- **`--color-focus-ring` is the neutral `--color-border-strong`, deliberately not the
  accent hue** — an already-accent-colored element (a primary button, an active tab)
  still needs a focus state that reads as visually distinct from its own resting color.
- **`.tap-target` (`base.css`), not `--tap-target-min` alone**, on any icon-only
  control. The token alone only guarantees `min-height` on an already-wide text button;
  an icon-only button needs width guaranteed too.
- **Fonts are self-hosted only, never CDN-linked** (D30, `CHANGELOG.md`) — the app runs
  on unreliable venue wifi at live events, so a webfont request cannot be a point of
  failure. Adding a new weight/family means downloading the file into
  `src/ui/tokens/fonts/` and adding the `@font-face` rule to `fonts.css` with a full
  system-stack fallback, the same way the existing three (Cabinet Grotesk/Switzer/JetBrains
  Mono) are set up — never a `<link>` to Fontshare, Google Fonts, or any other font CDN.
  `--font-mono` pairs with `.tabular-nums`/`.font-mono-score` for every score/timer
  digit display as a belt-and-suspenders guarantee, even though `--font-mono` (JetBrains
  Mono) is already a genuine fixed-width monospace.
- **`--text-5xl`/`--text-6xl` are fixed-canvas-only** (the projector stage or a
  dedicated big-number panel) — dropping them into an arbitrary responsive container
  without its own step-down/scroll handling caused a real 360px overflow bug in
  `preview.html`; documented directly in `typography.css`.
- A screen introducing its own one-off color, spacing, or shadow value instead of a
  token is the same "local patch" anti-pattern described above, applied to design — the
  fix belongs in `src/ui/tokens/`, not in the screen that needed it. Reserved-hue and
  reserved-accent rules (violet, gold-as-fill-only) apply the same way: if no existing
  semantic token fits, that's a signal the token layer needs a new one, reasoned through
  and contrast-checked, not a hand-picked hex value in the consuming screen.
- **The shared screen-chrome shapes live in `src/ui/tokens/components.css`, once**: `.screen-container` (and
  its headings), `.card`, `.btn` /
  `.btn-primary` / `.btn-outline`, `.form-field` / `.form-field-label` / `.form-field-hint`, `.field-input`,
  `.screen-feedback` (and its tones). `core/dom.js` and `core/loginScreen.js` emit these class names, so a
  page that draws a form links the file **by hand, after `tokens/index.css` and before its own screen CSS**
  (`app/index.html`, `admin/index.html`, every `*.preview.html`). It is deliberately NOT imported by
  `tokens/index.css`: every page loads that, including ones with their own `.form-field` (the timer, Guess
  the Bean) or their own `.screen-feedback` styling (the public results page). A new surface restating one of
  these in its own CSS is the duplication this removed (four copies had drifted: one label colour differed and
  source order decided which rendered): `components.test.js` fails CI for it, and for a page that links a
  stylesheet relying on the shapes without linking this one. A surface that needs a different look overrides
  the specific property in its own CSS, after this file (see `src/admin/admin.css`), and says why.
- **An organiser screen gets the V6 look from three core stylesheets, not from its own CSS (25 Dec 2026).** `core/screenBand.css` turns a
  `.screen-container`'s direct-child `h1` into the green band, `core/openScreens.css` opens the body of a working screen, and
  `core/openBody.css` does the event dashboards and Events (a screen joins by being named in its `:is()`). They load last in
  `app/index.html`, in the order open body, open screens, band. A new screen stylesheet must be linked in `app/index.html`, not only in
  its `.preview.html`: `src/stylesheetLinks.test.js` fails otherwise. In a production build `components.css` can load after a screen's own
  CSS, so an override of `.btn` or `.card` needs two classes.
- **Projector motion is shared, never a format's own keyframes (24 Dec 2026).** A standings screen uses `core/stageVocabulary.js`'s
  `renderStandingsTable` (rows slide and a changed first number counts up, words held still, via `core/rankMotion.js` and `core/countUp.js`); a champion
  screen calls `core/stageChampionReveal.js`'s `revealChampion(frame.main)` once, right after mount. Both are decoration: the
  true text is in the DOM from the first moment, nothing waits on them, no motion under reduced motion, and a winner appears
  only through the format's own "decided" selector. Durations are `--dur-stage` and `--dur-step`. Guess the Bean's celebration
  is the one named exception (`DESIGN.md`).
- **State words and tab rows come from `src/ui/tokens/vocabulary.css` and `core/tablist.js`, not local classes (Petrol Kaizen P5).** A status mark is `.status` with a `data-state` (`live`, `queued`, `done`, `attention`, `failed`, `offline`, `test`); `test` is the only violet. A tab row is `buildTablist()`. A new badge, chip or pill class must use these or be listed in `LEFT_AS_IS` in `src/ui/tokens/tokenDrift.test.js` with its reason; the vocabulary drift guard fails otherwise.
- **An organiser's brand (BR-D1, BR-D2) follows three rules, each held by a test** (`brandColor.test.js`,
  `brandSlot.test.js`, `brandAttribution.test.js`). (1) **Brand styling goes only on nodes a surface owns, never on
  the shared audience root** (`applyBrandColors(node, brand, mode)` in `core/brandSlot.js`), because the root
  outlives the screen and would leak the colours into whatever is mounted next. (2) **There is one credit,
  "Powered by Seduh Score", built only by `core/poweredBy.js`** (`renderPoweredBy()`, and `poweredByText()` for a
  surface that spells it inside its own wording); a surface never builds its own, and `brandAttribution.test.js`
  requires exactly one visible credit on every branded surface in every state. (3) **A brand can set only
  `--color-accent`, `--color-accent-hover` and `--color-accent-contrast`**, so it can never reach `--color-test`
  or a status colour (`core/brandColor.js` returns only those three, and the colour is moved to stay at 4.5:1 on
  every surface of the mode).
- **Drift guard (Petrol V2, 2026-11-08).** `src/ui/tokens/tokenDrift.test.js` scans every stylesheet under `src/`
  outside `tokens/` (and inline `<style>` in HTML pages) for raw colours, off-token `border-radius`, time/easing
  literals in `transition`/`animation`, and `clip-path: polygon()`. A new literal must use a token. The only
  exceptions are the `ALLOWLIST` entries, each pinned to file, selector, literal and a named reason in
  `DESIGN.md`'s "Drift guard" section; an allowlisted rule's count is exact, so adding a second literal to it fails
  too. Changing an allowlist entry is a design decision, not a test fix.
- **Motion guard (2026-11-19, 4.20.2).** A new keyframe animation (not a transition) wraps its rule in its own
  `@media (prefers-reduced-motion: no-preference)` block, as `.screen-feedback:not(:empty)` does in `components.css`,
  and a test pins the wrap. `base.css`'s global reduce rule is the backstop (it cuts animation to 0.01ms), not the
  guard. Rules that still rely on the backstop alone are logged in `docs/backlog/tenancy.md`.
- **An organiser screen at night (4.30.0).** Night is `data-surface="stage"` on the shell, not a third mode; use
  `core/consoleSurface.js` (it restores the surface on unmount, and treats blocked storage as day) and the parts
  `.eyebrow`, `.queue`, `.runsheet`, `.cutline` and `--color-chrome` from `src/ui/tokens` (`DESIGN.md` "Night console and
  console parts"). Do not hand-pick hex for a night screen, and do not paint urgency with colour alone: a `.queue` row
  that is urgent carries a `.status` word. A status line that shows a time must say what the time is (a load, not a
  heartbeat) and may say "Connection lost" only from a signal the screen really has.
- `src/ui/tokens/preview.html` renders every token in both surface modes — open it
  (`npm run dev`, then `/src/ui/tokens/preview.html`) when changing any token value, and
  keep its demo copy format-agnostic (a leaked Cup-Taster-specific term here was
  `module-boundary-checker`'s one finding on the initial build — see "The module
  boundary" above).

---

## Versioning

**Moved to [`docs/versioning.md`](docs/versioning.md)** (2026-11-10): which part to bump (major for a new format or a
relaunch, minor for a new usable capability, patch for everything else), who bumps and when, the CI gate, the place
names, and what the Behind the Seduh page must match. In short: `package.json`'s `version` is the single source,
`kb-sync` bumps patch by default, a task that adds a capability bumps minor, a new format stops and asks the owner
before a major, and the release PR into `main` checks the choice.

---

## Git workflow

`dev` is the working branch; `main` is protected (direct pushes rejected, `GH006`) and
takes changes via PR only. See `CLAUDE.md`'s Git section for why this required making
the repo public.

### Response headers for one path: `public/_headers` (added with the admin console)

Workers Static Assets reads `public/_headers` from the build output (Vite copies `public/` into `dist/`). It is
used for **`/admin` and `/admin/*` only**: `X-Robots-Tag: noindex, nofollow`, `Cache-Control: no-store`,
`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` and a
script-restricting `Content-Security-Policy` (see `src/admin/CLAUDE.md`; `src/admin/headers.test.js` pins it).
It backs up, never replaces, the page's own tags (`admin/index.html` carries `<meta name="robots">` itself, so
the page is safe if the headers file ever does not take effect). Do not add a rule for a path that is shared
with other pages (the hashed `/assets/` files serve every entry), and do not use `_headers` to hide a path:
`robots.txt` lists nothing under `/admin/` on purpose, because listing it would announce it. Verified
locally 2026-10-15 with `wrangler dev` (headers present on `/admin/` and `/admin`, absent on `/community/`);
the first production response is checked at rollout (spec section 8). The Vite dev server does not apply this
file, so a dev-server run shows no such headers.

### Seduh ID profile door: `public.public_seduh_profile(p_handle text)` (T-ID2.B1, 20261116100000)

The ONE anonymous door behind `/id/<handle>/` (Phase C1 builds the page on it). `SECURITY DEFINER`, `STABLE`, empty
`search_path`, executable by `anon` and `authenticated` only; takes text, no uuid (so the `041` matrix has no entry; `037`
pins the door list; `080` pins the door). Derives everything on read, stores nothing, never errors on input.

**The invariant: a profile never shows a result the public results pages do not already show.** A result must come from a
`public_results` row (the published payload: full `standings` if the organiser published them, else the `podium`) of a
non-test event. A payload row belongs to a person only by the archive feed's rule (exactly one roster entry of the event has that
name and cafe, with a person linked to the identity; the same name and cafe twice in one publication names nobody). Anything
else is left off, so a renamed roster entry hides a result rather than guessing. **Known trust limit (owner decision, security review 2026-11-16):** the identity link is organiser-asserted (matched by phone, never verified) and the payload is not validated, so an organisation member could publish a result naming a roster entry whose phone is a stranger's; it would then show on that stranger's claimed page labelled `seduh_score`. This is the archive feed's existing rule made public. Mitigations today: the owner's queue review, and a person can hide recorded results. Softening the label or requiring the person's confirmation is a later decision. `is_shadow` does not exist: the marked seam in the
migration (two places) is where `and e.is_shadow is not true` goes the day it does.

```jsonc
{
  "has_profile": true, // false for EVERY non-page (unknown, closed, merged, opted out, reserved, malformed, NULL)
  "handle": "syafiqah", // null when has_profile is false; the input is never echoed
  "identity": {
    // all null when vis_identity is hidden, and for a non-page
    "display_name": "…",
    "country_code": "BN", // ISO alpha-2 or null
    "founding_number": 7,
    "claimed_on": "2026-11-20",
    "photo_url": null, // SEAM Phase C2
  },
  "recorded_results": [
    // newest first; [] when hidden, 'organisers', or none
    {
      "event_name": "…",
      "format": "cup_taster",
      "organiser_name": "…",
      "event_date": "2026-03-01" /* or null */,
      "placing": 4 /* int or null */,
      "stage": "Final" /* or null */,
      "correct": 3,
      "total": 6,
      "time_secs": 133, // each int or null
      "provenance": "seduh_score",
    },
  ],
  "knockout_record": {
    // zeros and [] when hidden or none: a hidden part looks like an empty one
    "won": 2,
    "lost": 2,
    "opponents": [{ "display_name": "…", "matches": 2, "won": 1, "lost": 1 }], // Throwdown only (T-ID2.TD), top 50, named only if that
  }, // opponent is claimed, open, active and public for BOTH vis_identity and vis_knockout_record
  "organiser_records": [], // the person's listed team links (T-ID2.D-a, see "a person's own record")
  "self_reported": [], // the person's own entries (T-ID2.D-a)
  "judging_roles": [], // SEAM: needs a judge-to-identity link (BTC judges have no people row)
  "cafe_affiliations": [], // SEAM: two-sided acceptance is not modelled
}
```

- **Visibility.** `public` shows a part; `organisers` is hidden for an anonymous caller (an organiser-scoped view is later); `hidden`
  is hidden. A hidden part keeps its keys, with zeros, `[]` or nulls. `has_profile` stays true for a claimed, open, attested,
  `active` account whose every part is hidden, so a printed QR code never breaks.
- **Formats.** Cup Taster and Throwdown return results (from the payload; Throwdown's `standings` row is the place and the round
  reached, with no score or time, and a shared place such as joint 3rd is shown as that place). BTC returns nothing: teams and
  judges have no person link. **Throwdown's `knockout_record` (T-ID2.TD, 20261127120000)** is read from the `matches` list of the
  published payload ONLY (never `td_matches`), by `app.seduh_knockout_record`: only decided, played, two-competitor matches count
  (the publisher omits byes and walkovers, owner 2026-11-20; a 3rd place match counts), and an opponent is named
  (`{display_name, matches, won, lost}`, no handle or id) only if claimed, open, active, 18-attested and public for BOTH
  `vis_identity` and `vis_knockout_record` and not disputing their own result for that event; otherwise the match counts and no
  name is given. A hidden `vis_knockout_record` gives zeros. "This isn't mine" on a Throwdown result hides that event's matches
  too (owner to confirm). Never added to the door: phone, email, any uuid, `org_id`, the token hash, a hidden part's setting, or an
  unpublished, test or shadow result (`080` scans the JSON text for all of these; `092` pins the Throwdown side).
- **To change the contract**, add a migration (`create or replace`), keep the keys (C1 reads them), and extend `080`.

### Seduh ID #0001: assign the owner's founding number (T-ID2.A2, 20261115120000)

What it is: claimed Seduh IDs live in `app.seduh_accounts` (owner-only, like the identities; also `app.seduh_profile_settings`
and `app.seduh_claim_links`). The **handle** is on the account (not the identity: most identities never claim), frozen
once set, and a closed account keeps its row, so its handle and **founding number** are retired, never reissued. Rows are
never deleted. The reserved handles are the **handle watch list**, a table read by one function, `app.seduh_handle_reserved` (see "Seduh ID handle watch list" at the end of this file: add a word by SQL, no release; it stops new claims only, handles being frozen). Owner aliases (`/id/<alias>` 301s to `/id/<handle>/`) live in `HANDLE_ALIASES` in `worker/idRoute.js`, and each alias must also be a `system` row of the watch list (`tools/seduh-handle-aliases.test.js` reads the migrations and fails otherwise); today `firdaus` to `mfosa` (owner decision 2026-11-16, migration `20261120100000`).

**Why #0001 is a runbook step.** The number comes from a sequence that starts at **2**, so no ordinary claim can get 1.
Only an explicit `founding_number = 1` can, and a trigger refuses it unless the transaction sets
`app.seduh_owner_assignment` to `on`. The unique constraint makes 1 single-use for ever. This guards against a slip or a
buggy claim function; it is not a security boundary (nobody but the owner role reaches the table).

**(Superseded by "Seduh ID claim" below, T-ID2.B3a: reserve the number and claim through `claim_seduh_id`. The direct insert still works and is the fallback.)** **The step (owner SQL, once, after the owner's identity exists).** The identity is the owner's
roster row (Layer 2 spec 14.4); the login is a competitor login, a different email from the platform-admin login:

```sql
begin;
select set_config('app.seduh_owner_assignment', 'on', true);  -- this transaction only
insert into app.seduh_accounts (identity_id, user_id, handle, founding_number, claim_method, adult_attested_at)
values ('<owner identity uuid>', '<owner competitor auth.users uuid>', '<handle>', 1, 'organiser_link', now());
select * from app.seduh_profile_settings
  where account_id = (select id from app.seduh_accounts where founding_number = 1);  -- made by the insert
commit;
```

Check: `select handle, founding_number from app.seduh_accounts where founding_number = 1;` returns the one row. If the
statement fails the number is not burnt (nothing was inserted). Do it locally first (`npm run db:reset`); for the cloud,
only after the migration is pushed and with the owner's approval. Do not run it through any API role. Cohort rules
(sizes, completeness bar, window) are not decided (L2-6, 2b), so there are no cohort columns.

Claim links hold only a SHA-256 hash (64 hex characters) of the token and expire within 72 hours; at most one link per
identity is open at a time (issuing a new one means revoking the old, and that includes an expired one: the index cannot see the clock); a used or revoked link cannot be reopened. They
carry the issuing `org_id`, frozen like any tenant parent. Phase B's issuing function must call `app.refuse_non_member`
for that organisation, and any policy ever added must use `app.is_org_member`.

### Seduh ID claim: issuing, redeeming, #0001 and undoing a claim (T-ID2.B3a, 20261118100000)

The backend of claiming; the screens are B3b. **Contract B3b builds on** (all `SECURITY DEFINER`, empty `search_path`; refusals are `P0001` with a snake_case `hint` the page translates, PostgREST answers 400; a non-member or a missing id is one `42501`, 403):

| Door                                                           | Who                                                                     | Returns                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `issue_seduh_claim_link(p_person_id uuid)`                     | an organiser of the person's organisation (org derived from the person) | the RAW token, a 43-character URL-safe string (256 bits), exactly once. B3b builds the link (put the token in the URL fragment, which never reaches a server log). Only its SHA-256 is stored; 72 hours; it revokes every open link of that identity first, expired ones included                                                                                                                                   |
| `revoke_seduh_claim_link(p_person_id uuid)`                    | same                                                                    | nothing; hint `no_open_link` if none                                                                                                                                                                                                                                                                                                                                                                                |
| `seduh_claim_statuses(p_org_id uuid, p_person_ids uuid[])`     | a member of `p_org_id`                                                  | rows `(person_id, state, expires_at, handle)`; `state` is `no_identity` (also an opted-out identity: nobody learns who objected), `unavailable` (a merged tombstone), `can_issue`, `link_open` (with `expires_at`), `claimed` (with the public `handle`, null once the account is closed). An id that is not a person of that organisation refuses the whole call. Never a token, a hash or a user. At most 500 ids |
| `seduh_handle_available(p_handle text)`                        | anyone (anon)                                                           | `available`, `taken` (any case; a closed account's handle stays taken), `reserved` or `invalid`; stable and cheap                                                                                                                                                                                                                                                                                                   |
| `claim_seduh_id(p_token text, p_handle text, p_adult boolean)` | the signed-in person                                                    | `{handle, founding_number, profile_path}`                                                                                                                                                                                                                                                                                                                                                                           |
| `seduh_claim_begin(p_token text)`                              | SERVICE ROLE ONLY (the Edge Function)                                   | `{status, display_name?}`, status `ok`, `invalid`, `used`, `revoked`, `expired`, `unavailable` or `too_many`; an `ok` counts one emailed code against the link (six at most)                                                                                                                                                                                                                                        |

Hints: `no_identity`, `identity_unavailable`, `identity_claimed`, `no_open_link`, `bad_input` (statuses); `link_invalid`, `link_used`, `link_revoked`, `link_expired`, `identity_unavailable`, `identity_claimed`, `handle_invalid`, `handle_reserved`, `handle_taken`, `adult_required`, `account_exists`, `admin_cannot_claim` (claim). Claim refuses a platform-admin login, a login that already has an account, and anything but `p_adult = true`; the handle is trimmed and lower-cased; a lost race for a handle or a login gives the same hint as a plain refusal. A refusal writes nothing.

**The sign-in must be by emailed code or link** (20270201100000): `claim_seduh_id`, like `join_seduh_id`, answers `signed_out` to a session opened with a password, so a login somebody else set a password on cannot take a claim. A test that calls it must put `amr` in `request.jwt.claims`.

**How a person with no login gets one.** The Edge Function `seduh-claim` (POST `{token, email}`, the project's anon key as the bearer; `supabase/functions/seduh-claim/`): checks the token with `seduh_claim_begin` FIRST (a bad token sends no email and makes no login), finds or creates the login with the service role (`createUser({email, email_confirm: true})`, no password; an existing email is fine and answers the same), then `signInWithOtp({email, options: {shouldCreateUser: false}})` emails a 6-digit code through Auth. The page then calls `verifyOtp({email, token: code, type: 'email'})` in the browser and `claim_seduh_id` with the new session. Responses: 200 `{ok, display_name}`; otherwise `{error, hint}` with 404 `link_invalid`, 410 `link_used` / `link_revoked` / `link_expired` / `identity_unavailable`, 429 `too_many_codes` / `email_rate_limited`, 400 `bad_email`, 502 `email_send_failed`, 400 `bad_request`, 405 not POST, 500 `server_error`. **This does not need public email signup.** Note that Guess the Bean's `signInWithOtp` creates a login for any address, so the cloud's email signup is probably ON already (check the dashboard before relying on either).

**Cloud rollout (manual, after merge; none of it is automatic).** (1) Push migration `20261118100000`. (2) Deploy the function: `deploy_edge_function` `seduh-claim` with `verify_jwt: true` (it needs only the three variables Supabase gives every function: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`; no secret to set). (3) Edit the dashboard's Magic Link email template to carry the code: use the body of `supabase/templates/magic_link.html` (it keeps the link, so Guess the Bean is unchanged; `{{ .Token }}` is the code). The default template has NO code, so without this step the person gets a link and no code. (4) The hourly email limit is 30 (Resend); each claim sends one email. (5) Check `list_migrations` that the migration is really there.

**The owner's full path to #0001.** The owner uses TWO logins: the platform-admin login, and a competitor email that is not it (claim refuses an admin login, `admin_cannot_claim`). (a) Add yourself to the Grey Matter Coffee Werks roster with your real phone (a test event is fine). (b) Create and link your identity ("Seduh ID: the owner's own identity", above). (c) Reserve number 1 for it, owner SQL:

```sql
insert into app.seduh_reserved_numbers (founding_number, identity_id, note)
values (1, (select global_person_id from public.people where id = '<your person uuid>'), 'owner');
```

(d) Issue a claim link to yourself: the People screen's button (B3b), or owner SQL now: `select public.issue_seduh_claim_link('<your person uuid>');` (the token prints once; `issued_by` is null). (e) Redeem it with the competitor email: the claim page (B3b), or by hand: POST `{token, email}` to `<project>/functions/v1/seduh-claim`, read the code from the email, POST `{type: 'email', email, token: <code>}` to `/auth/v1/verify`, then call `claim_seduh_id` with the returned `access_token`. The account gets founding number **1**: `claim_seduh_id` finds the reservation for that identity and, only then, sets `app.seduh_owner_assignment` for that one insert; every other claim takes the sequence (2 and up), and the table accepts only the number 1 as a reservation. (f) Check: `select handle, founding_number from app.seduh_accounts where founding_number = 1;` and `select * from app.seduh_reserved_numbers;` (consumed, names the account).

**Undo a claim (owner SQL, one transaction, audited by hand).** For a wrong person claiming, an account to withdraw, or a test (the person can then be sent a new link; they get a new handle and number):

```sql
begin;
with closed as (
  update app.seduh_accounts set closed_at = now(), user_id = null
   where handle = '<handle>' and closed_at is null
  returning id, identity_id, founding_number)
insert into app.seduh_claim_audit (action, identity_id, account_id, detail)
select 'claim.undo', identity_id, id, jsonb_build_object('founding_number', founding_number, 'reason', '<short reason>') from closed;
commit;
```

Closing hides the page at once (the profile door answers the empty shape), retires the handle and the number for ever (never reissued), and clears `user_id` so the login is free to claim a different identity; the login itself stays (delete it from Auth separately if it was made only for the claim). **The identity can be claimed again (T-ID2.B3b, `20261119100000`).** Only an OPEN account (`closed_at is null`) blocks a claim: `seduh_accounts_identity_id_key` is replaced by the partial unique index `seduh_accounts_identity_open_key`, so after the undo above the organiser's People screen shows the person as `can_issue` again, a new link works, and the re-claim makes a NEW row with a NEW handle and a NEW founding number (the closed row keeps its retired handle and number, is never deleted, and the first claim link still names it). #0001, once consumed, is never reissued: a re-claim of the owner's identity gets a sequence number. `seduh_accounts_id_identity_key`, the key the claim links and the reservation use, is untouched. Rolling that migration back fails on purpose once any identity has two rows. A person who simply wants out uses the PDPO close (C4), not this.

**The screens (T-ID2.B3b).** Organiser side: `src/core/seduhClaim.js` (statuses in chunks of 500, issue, revoke, the link `<origin>/id/claim/#<token>`, the WhatsApp share, every hint in words) and the People screen's claim line (`peopleScreen.js`): one state per person (`no_identity` says WHY there is no button, `can_issue` has "Send claim link", `link_open` says until when and offers "Make a new link" and "Cancel link", `claimed` links `@handle` to the person's page). The link is shown ONCE, with its warning (works once, for one person, whoever holds it can claim, send only to that person), Copy, WhatsApp and a QR; it lives only in the screen's memory until Done. If the status read fails (the migration is not in the cloud yet) the roster works and says the check could not be made. Person side: `/id/claim/#<token>` (`id/claim/index.html`, `src/marketing/claim*.js`, `claim.css`): welcome, email (`seduh-claim`), code (`verifyOtp`, type `email`), handle with live availability + "I am 18 or over" + claim (`claim_seduh_id`), then "Seduh ID #NNNN". Rules that hold: (1) the token is in the fragment, so it is in no server log; `claimMain.js` takes it out of the address bar at once and keeps it in memory only (a reload asks the person to open the link again; a second link pasted into the same tab is heard on `hashchange`); (2) the page has its OWN Supabase client (`claimClient.js`: storage key `seduh-competitor-auth`, `sessionStorage`, `detectSessionInUrl: false`), so it can never replace an organiser's or the admin console's session, and it signs that session out locally once the claim is made; (3) every refusal is a hint turned into words by `claimFlow.js` (never the server's text); a hint that ends the flow for the link (`link_*`, `identity_*`) shows a card with no form, one that sends the person back (`account_exists`, `admin_cannot_claim`, a lost session) returns to the email step; (4) the welcome step cannot show the person's name (only `seduh-claim` returns it, after the email), so the name appears from the code step on; (5) the Worker serves `/id/claim/` from its own built page with `X-Robots-Tag: noindex`, `Referrer-Policy: no-referrer` and `no-store` (`worker/index.js`, `worker/idRoute.js`: `claim` is also in the person-page shell's `NOT_A_HANDLE`, and a reserved handle in the database). Tests: unit (`claimFlow`, `claimScreen`, `claimApi`, `seduhClaim`, `peopleScreen.claim`), pgTAP `083`, Playwright `seduh-claim-ui-live.spec.js` (the whole flow at 360px, with Mailpit; `CLAIM_SHOTS=<dir>` saves a screenshot of every step).

**Audit:** `app.seduh_claim_audit` (its own table, not the admin audit log: that one is admin-gated, the console reads it, and `047` pins its writers). Written by issue, revoke and claim in the same transaction; append-only by `ENABLE ALWAYS` triggers (the table owner could still drop them: the admin log's honest limit); ids and short codes only, never a token, an email or a phone (`app.admin_audit_detail_ok` refuses those key names); refusals write nothing. Read it as the owner: `select * from app.seduh_claim_audit order by id desc limit 50;`.

**Security notes.** Since F-01 (migration `20270101100000`) the claimant must be the person: `claim_seduh_id` refuses the issuer and any member of an organisation holding the person (`organiser_cannot_claim`), and, when a roster person has an email, requires the claimant's confirmed login email to match it (`email_mismatch`). Closed by operator approval (migration `20270103100000`, test `124`): a claim completes at once only when a roster person's email equals the claimant's confirmed email AND that email never passed through a signed-in person's hands (`people.email_edited_at`: trigger-only, set when a signed-in caller writes an email on insert or update, never writable by a client; emails on file when the migration ran were backfilled as edited, so only intake or import paths with no signed-in caller leave it clear). Otherwise `claim_seduh_id` returns `{status:'pending', handle}` and parks a row in `app.seduh_claim_requests` (reason `no_roster_email` or `email_edited`; the handle is held; one waiting request per person, login and handle). A platform admin decides in the console's Seduh ID screen (`admin_claim_requests`, `admin_claim_decide(id, 'approve'|'reject', note)`; a note is required; audit `claim.approve` / `claim.reject`; a waiting claim counts as an open item for `app.seduh_open_identities()`, so the console may name the person, the organisation and the handle). Approve creates the account the same way a direct claim does (`app.seduh_claim_make_account`); reject cancels the link. Owner switch `app.seduh_claim_settings.review_mode` (`on` default; `off` only for legacy tests). In practice EVERY claim waits for the operator: no app path marks a roster email trusted, and none should be added (decision 2026-12-22: a Seduh ID is linked by phone number and no phone is verified, so a registration or import email could be someone else's; see the DO NOT note in the migration). Only owner SQL and the service role write an unmarked email, which the e2e tests use as a stand-in. The admin confirms with the organiser or the person out of band. Approving a claim whose link the organiser cancelled answers `link_revoked`: reject it. An organiser who is that person claims through the owner (owner SQL). Test `122`. Before F-01: whoever holds it and reads a mailbox can claim, once, within 72 hours (an organiser sends it privately; a person who sees a name that is not theirs stops). The cloud OTP has Auth's own per-address frequency limit and verification rate limit, and each link allows six emailed codes. Links are identity-wide: if one identity is linked to people in two organisations, either organisation's issue or revoke replaces or cancels the other's open link (nothing is disclosed). Two parallel claims of one link make exactly one account (issue, revoke and claim all lock the identity row first: one lock order). `claim_seduh_id` never trusts a user id from the client: it uses `auth.uid()`.

### Seduh ID: open sign-up, a person with no roster entry (20270128100000, DRAFT 26 Dec 2026)

A person who never competed on Seduh makes their own Seduh ID at `/id/claim/#join` (the claim page in `join` mode; the fragment is the word, not a token). Owner decision: numbers start at **#0026**, so Pioneer #0002 to #0025 stay for invited people. What a later change must keep:

- **The door is shut by default.** `app.seduh_join_config` (one row, owner SQL only, `050` pins the table): `enabled` false, `daily_cap` 40 (new sign-ups per Brunei day), `codes_per_10_min` 40 (emailed codes for the whole door; the project's email limit is shared with claims). Open it: `update app.seduh_join_config set enabled = true;` lower the cap: `... set daily_cap = 10;`. Shut it again with `enabled = false`.
- **Two doors.** `public.seduh_join_begin()` (service role only): `{status: ok | closed | full, codes_per_10_min}`. `public.join_seduh_id(handle, name, country_code, adult)` (authenticated): needs a CONFIRMED login email, no admin login, no existing account; makes ONE identity (`source = 'self_signup'`, **no phone**) and ONE account (`claim_method = 'self_signup'`) in one transaction and writes the audit row `join.create` (number only). Hints: `join_closed`, `join_full`, `join_not_started`, `adult_required`, `handle_invalid`, `handle_reserved`, `handle_taken`, `bad_name`, `bad_country`, `account_exists`, `signed_out`, `admin_cannot_claim`. pgTAP `150`.
- **Edge Function `seduh-join`** (POST `{email, token}`, project key): per-caller budget, Cloudflare Turnstile (`TURNSTILE_SECRET_KEY`, the org-signup secret), then `seduh_join_begin` BEFORE any login or email exists, then per-email and whole-door budgets (`public.signup_allow`), then the same find-or-create login and emailed code as `seduh-claim`. Deploy after the key switch, like the other functions (`verify_jwt: false`, as in `config.toml`: `requireProjectKey` proves the caller).
- **The ticket.** Auth sign-up may be on, so a confirmed email proves nothing: `join_seduh_id` refuses (`join_not_started`) unless `app.seduh_join_tickets` holds a live ticket (30 minutes) for the login's email, written only by `public.seduh_join_ticket` (service role) AFTER Turnstile and every budget passed, and consumed by the join. A script that calls the door directly gets no ticket. The door also refuses a login whose token was not opened by an emailed code (`amr` method `otp` or `magiclink`, hint `signed_out`), so a password set by someone who signed up with a victim's address while Auth sign-up was open cannot join. **Before opening the door, make one real sign-up with a real mailbox** to prove the method name on the live project. **Known gap, closed by configuration, not code:** while the project's Auth "Allow new users to sign up" switch is ON, someone can register a victim's address with a password of their own, and an emailed-code sign-in by the real owner does not remove it. A database check for "login holds a password" was tried and removed: real GoTrue stores a non-empty `encrypted_password` even for logins made without one, so it refused every real sign-up. Open the door only with that switch OFF (Monday's steps check it with one anonymous `/auth/v1/signup` call that must answer 422).
- **No phone means no roster match.** `people.global_person_id` is matched by phone, so a self-signup identity receives no organiser result and no recorded badge. It keeps only what the person adds themselves (labelled Self-reported). Linking such a person to their verified results, and merging two Seduh IDs, are NOT built: the plan is `/mnt/project-files/specs/open-seduh-id/OPEN-SEDUH-ID-PLAN.md` (admin-approved, audited). Until then `app.seduh_identity_merge_apply` still refuses two claimed accounts.
- **Numbers.** A self-signup takes `max(25, highest so far) + 1` under an advisory lock and passes it explicitly (the shared sequence is not touched); `app.seduh_claim_make_account` makes an invited claim skip any number already taken (an explicit duplicate is still refused by the unique constraint).
- **Class of 2026** is granted by `claimed_at`, so a sign-up before 2027-01-01 Brunei earns it (owner to confirm that is wanted).
- `phone_e164` is now nullable (only for `self_signup`, a check). Every reader of `seduh_identities.phone_e164` must tolerate null.

### Seduh ID handle watch list: who may not claim which handle (owner decision 2026-11-16, 20261121100000)

`app.seduh_handle_blocklist (term, kind, match_mode, note, created_at)`, unique `(term, kind)`, owner-only (row-level security on, no policy, no API grant; `050` pins it), platform data with no `org_id` so it is in no tenant matrix. `app.seduh_handle_reserved(handle)` (STABLE, invoker, execute revoked from every API role) answers whether ANY row blocks the handle; its callers are `seduh_handle_available`, `claim_seduh_id`, the reclaim path, `public_seduh_profile` and the account `before insert` trigger. **One neutral answer for every kind**: `seduh_handle_available` says `reserved`, a claim raises `handle_reserved`, the page says "That handle isn't available, try another." Never make the answer depend on the kind.

| kind            | rule                                                                                                     | who writes it                                                                             |
| --------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `system`        | EXACT match on the handle (routes, infrastructure, owner aliases: `claim`, `country`, `firdaus` ...)     | the migration seeds today's 56 words; add one by SQL (a `HANDLE_ALIASES` entry needs one) |
| `impersonation` | the term appears ANYWHERE in the normalised handle (`admin`, `seduh`, `root`, `official`, `support` ...) | seeded; add by SQL                                                                        |
| `profanity`     | per row: `exact` (whole handle) or `contains` (anywhere)                                                 | the OWNER, from a local file (below); never the repository (it is public)                 |
| `allow`         | exact handle the owner permits; **beats every block**                                                    | the owner, by SQL                                                                         |

**Normalising** (impersonation and profanity): lower case, hyphens removed, look-alikes mapped `0 o, 1 i, 3 e, 4 a, 5 s, 7 t, 8 b, @ a, $ s`. A term is turned into a pattern in which each character may repeat (`admin` is `a+d+m+i+n+`), so `adm1n`, `the-admin`, `s3duh`, `seduh-0fficial` and `aaadmiin` are caught, while `root` does not catch `carrot` (collapsing repeats on both sides would). Terms are plain lowercase letters and digits; a term of fewer than 4 characters must be `exact`. **Scunthorpe rule:** a short or ambiguous word is `exact` (the Scunthorpe problem: a short word hidden inside an innocent name; the placeholders in the tests are `zork` and `zorkland`); only a word that is unmistakable inside any longer word is `contains`. Every `impersonation` term is `contains`, so `help` blocks `helpful`, `admin` blocks `badminton` and `ahmad-min` (hyphens are removed before matching), `staff` blocks `stafford`, `root` blocks `groot`: allow-list the real name that clashes.

**Allow list.** Same table, `kind = 'allow'`, `match_mode = 'exact'` (one place, one loader, one key; a second table would have meant two lookups to explain). It beats system, impersonation and profanity for that exact handle only. A guard trigger refuses an allow row equal to a `system` word and the reverse, so a route word or the owner's alias is never allowed by accident; to free a system word, delete its system row on purpose.

**Add or remove a term (owner SQL, local first with `npm run db:reset`; the cloud only with the owner's approval).**

```sql
insert into app.seduh_handle_blocklist (term, kind, match_mode, note)
values ('<term>', 'impersonation', 'contains', '<why>');           -- or 'profanity' + 'exact'|'contains', 'system' + 'exact'
insert into app.seduh_handle_blocklist (term, kind, match_mode, note)
values ('<real-handle>', 'allow', 'exact', '<whose name it is>');   -- the allow list
delete from app.seduh_handle_blocklist where term = '<term>' and kind = '<kind>';
```

A new term stops NEW claims only. **Existing handles are never re-checked automatically** (handles are permanent). To review them: `select * from app.seduh_handle_blocklist_clashes();` lists each account (handle, founding number, closed or not) the CURRENT list would block, with the row that matched. To close one, use the undo runbook under "Seduh ID claim" (a human decision; allow-list the handle instead if it is fine). To see what blocks a word: `select * from app.seduh_handle_blocked_by('<handle>');` (empty means free).

**Load the profanity list from the local file.** The words are NOT in this repository. The owner's file is `Handoffs and Specs/seduh-handle-profanity-DRAFT.csv` (gitignored; columns `term,match_mode,language,note`; `#` lines are comments; review it first, ideally with a native speaker for Malay, Indonesian and Tagalog). Turn it into SQL, read the output, then run it as the owner against local first, then the cloud (the Supabase MCP's `execute_sql`, or the dashboard's SQL editor: paste the file's text):

```bash
node tools/seduh-handle-blocklist-sql.mjs "Handoffs and Specs/seduh-handle-profanity-DRAFT.csv" > "Handoffs and Specs/load-profanity.sql"
```

The tool refuses the whole file on the first bad row (nothing is half-loaded) and prints one transaction: an upsert, so loading again changes nothing and a changed mode or note is updated; it ends with a count by mode. Keep the `.sql` out of git too (`Handoffs and Specs/` is ignored; never `git add -f`). Run `select * from app.seduh_handle_blocklist_clashes();` afterwards. Tests use fictional placeholders only (`zork`, `quuxfrob`); `084` proves every kind, the allow list, the neutral answers at every door and the report.

**Rollback** (in the migration header): restores the previous fixed-array function and drops the table, losing any loaded profanity (keep the CSV). A handle claimed while the table stood stays valid.

### Seduh ID: a person's own record, the backend D-b builds on (T-ID2.D-a, 20261122100000)

A claimed person's own record: **self-reported entries** and **team links**. The screens ("My Seduh ID": add and edit entries, link teams, set privacy) are D-b; this is the contract they call. Tables (`app`, owner-only, RLS on, no policy, no API grant; `050` pins them): `app.seduh_self_reported_entries` (id `bigint`, account, year 1980 to 2100, competition name, location, `kind` in competed / judged / organised / coached / volunteered, role, result text, optional placement 1 to 500, note; text trimmed, length-capped, no control or direction-override characters) and `app.seduh_team_memberships` (id `bigint`, account, one `app.historical_results` row, `role` in member / captain / coach / reserve, `status` `self_reported` or `confirmed`, `confirmed_via` `owner` or `teammate`, `confirmed_by_account`, unique per account and result, parents frozen). Counts are derived on read; there is no count column.

**The person's doors** (`public`, `SECURITY DEFINER`, empty `search_path`, `authenticated` only; pgTAP `085`, Playwright `seduh-my-record-live`). Each opens with `app.seduh_my_account()`: the caller's `auth.uid()` must own an OPEN, attested account on an `active` identity. Anything else (anon, no account, an organiser with no account, a closed account, a merged identity) is ONE `42501` with hint `no_account` (PostgREST 403; anon has no grant: 401). No signature takes a uuid, so the `041` matrix has nothing to add; ids of entries and links are `bigint`, meaningful only with the caller's own account, and another person's id answers `not_found` exactly like a missing one. Refusals are `P0001` (400) with a snake_case `hint` the page turns into words.

| Door                                                                                                                                 | Returns                                                                                                                                                                                                                                             | Hints                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `seduh_my_record()`                                                                                                                  | `{account:{handle,founding_number,display_name,country_code,claimed_on,profile_path}, settings:{the 7 vis_* and listed_on_country_pages}, entries:[…], team_links:[…], counts:{entries,by_kind{5},team_links}, limits:{entries:200,team_links:40}}` | `no_account`                                                                                                                                                                      |
| `seduh_add_entry(p_year, p_competition_name, p_kind, p_location, p_role, p_result_text, p_placement, p_note)` (last five optional)   | the entry `{id,year,competition_name,location,kind,role,result_text,placement,note,provenance:'self_reported'}`                                                                                                                                     | `bad_year` (1980 to this year, anywhere on Earth), `bad_kind`, `bad_competition`, `bad_location`, `bad_role`, `bad_result`, `bad_placement`, `bad_note`, `too_many_entries` (200) |
| `seduh_update_entry(p_entry_id, …same fields…)`                                                                                      | the entry; a FULL replace (an omitted optional field becomes null)                                                                                                                                                                                  | the same, and `not_found`                                                                                                                                                         |
| `seduh_delete_entry(p_entry_id)`                                                                                                     | nothing (204)                                                                                                                                                                                                                                       | `not_found`                                                                                                                                                                       |
| `seduh_team_options(p_country_code, p_competition)` (both optional)                                                                  | `{teams:[{team_key,team_name,country_code,competition,competition_name,edition_year,stage_reached,placement,linked,provenance:'organiser_archive'}], truncated}`; LISTED rows only, newest first, 300 at most                                       | `bad_input` (a code that is not two letters)                                                                                                                                      |
| `seduh_add_team_link(p_team_key, p_role default 'member')`                                                                           | the link `{id,team_key,team_name,country_code,competition,competition_name,edition_year,stage_reached,placement,listed,role,membership,team_provenance}`; always `membership: 'self_reported'`                                                      | `team_not_found` (unknown, malformed or UNLISTED: one answer), `bad_role`, `already_linked`, `too_many_links` (40)                                                                |
| `seduh_remove_team_link(p_link_id)`                                                                                                  | nothing (204)                                                                                                                                                                                                                                       | `not_found`                                                                                                                                                                       |
| `seduh_set_my_settings(p_settings jsonb)`: a partial update, `{"vis_self_reported_results":"hidden","listed_on_country_pages":true}` | the settings as they now stand                                                                                                                                                                                                                      | `bad_input` (empty or not an object), `bad_setting` (an unknown key, a value outside its vocabulary, a non-boolean)                                                               |

**The team picker's key** is `left(sha256('seduh-team:' || result uuid), 32)` in hex (`app.seduh_team_key`): opaque, stable (the result's id never changes, so a corrected team name keeps its links), no internal id leaves the database, and only a LISTED row resolves. A link is ONE team-year, never a team name across years. A person may link a team of any country (a member can play for another country); nothing checks their own. **A membership is created only by the person on it** (nobody is listed because someone else named them) and is `self_reported` until the OWNER confirms it. Changing a role is remove and add again, which also drops a confirmation. A link whose team result is later unlisted stays in `seduh_my_record` with `listed: false` (so the person can remove it) and leaves the public page at once. Settings vocabularies: `vis_identity`, `vis_cafe_affiliations`, `vis_knockout_record` take `public` / `hidden`; `vis_recorded_results`, `vis_organiser_results`, `vis_self_reported_results`, `vis_judging_roles` take `public` / `organisers` / `hidden` ('organisers' is hidden to an anonymous caller).

**What the public doors now show.** `public_seduh_profile` (shape unchanged; no new keys): `self_reported` follows `vis_self_reported_results` and holds `{year,competition_name,location,kind,role,result_text,placement,note,provenance:'self_reported'}`, newest year first; `organiser_records` follows `vis_organiser_results` and holds the person's LISTED team links as `{competition,competition_name,edition_year,team_name,country_code,stage_reached,placement,role,membership,provenance:'organiser_archive'}` where `membership` is `self_reported` or `confirmed` (the two-part provenance: the team result is the organiser's, the membership is the person's until confirmed). Neither is ever in `recorded_results`, which still comes only from published payloads. `public_country_record`: each team row of `championships[].teams[]` gains `members: [{handle,display_name,membership}]`, only for a person with `listed_on_country_pages` (default false) AND `vis_identity = 'public'` AND `vis_organiser_results = 'public'` AND an open, attested, active account. The front end's `seamEntry` (`src/core/seduhProfile.js`) already reads both shapes (title from `competition_name`, never the competition code); D-b pins the final rendering and MUST label a `self_reported` membership as such (anon sees it before the owner confirms).

**Owner-only, audited** (`app`, executable by no API role; pgTAP `085`; the audit is `app.seduh_claim_audit`, three actions added: `membership.confirm`, `membership.unconfirm`, `membership.remove`). `app.seduh_memberships_overview()` lists every membership, unconfirmed first (`membership_id` is what the next three take). `app.seduh_membership_confirm(id, reason)` sets `confirmed` with `confirmed_via = 'owner'`; `app.seduh_membership_unconfirm(id, reason)` puts it back; `app.seduh_membership_remove(id, reason)` deletes a false membership (spec 14.5). A reason (1 to 200 characters) is required; a refusal writes nothing. **SEAM, a claimed teammate's confirmation:** the columns and their shape check exist (`confirmed_via = 'teammate'` needs a different `confirmed_by_account`), but no function writes them yet.

**Runbook: load a person's own record, and confirm a membership (owner).** (1) The person must already hold an OPEN claimed Seduh ID ("Seduh ID claim", above); for #0001, claim first. (2) Preview, writing nothing: `node scripts/seduh-id-record/load.mjs --csv "<record.csv>" --handle <handle>`. It reads the columns `edition_year, competition_name, kind, role, result, team_link, location, provenance_now, provenance_possible, notes`. A row without a `team_link` becomes an entry (a placing is read from `2nd`, `4th place` or `Champion`, never from `Quarter-final`). A row with a `team_link` like `Bean Bandits (BN) 2024` is NOT an entry: it becomes a team link to the matching `app.historical_results` row (competition `btc` unless `--competition`), role member unless the role says captain, coach or reserve, status `self_reported`. (3) Write the SQL: add `--write-sql scripts/seduh-id-record/out/<handle>.sql` (the tool refuses any other path inside the repository; that folder is gitignored; **the file holds a real person's record: never commit it, never `git add -f`**). (4) Read the SQL, then run it as owner SQL: locally with `docker exec -i supabase_db_seduh-score-next psql -U postgres -v ON_ERROR_STOP=1 < file.sql`, and in the cloud only after the migration is pushed and with the owner's approval (the Supabase MCP's `execute_sql`). It is one transaction and idempotent (a second run changes nothing; an edited CSV row updates the entry that matches on year, competition and kind); it raises, loading nothing, if the account is not open or a team-year is not in `historical_results`. It confirms nothing. A team link already there is left as it is (an edited role in the CSV is NOT applied: remove the link and load again). (5) To confirm a membership once the owner has checked it (a teammate or the organiser vouched): `select * from app.seduh_memberships_overview();` then `select app.seduh_membership_confirm(<membership_id>, '<who confirmed, how>');`. To undo, `app.seduh_membership_unconfirm`; to remove a false one, `app.seduh_membership_remove`. Each writes an audit row: `select * from app.seduh_claim_audit where action like 'membership.%' order by id desc;`. Unit tests (`scripts/seduh-id-record/lib.test.js`) use fictional data only.

### Seduh ID: My Seduh ID, the screens that call the person's doors (T-ID2.D-b, 4.13.0)

`/id/me/` is the front end of the contract above (`src/marketing/me*.js`, details in `src/marketing/CLAUDE.md`). What a later change must keep: the page uses only the competitor client (`claimClient.js`); sign-in is an emailed code with `shouldCreateUser: false` and an answer that never depends on whether the email has an account; every hint of the eight doors has its own words in `meFlow.js` (add a hint there in the same change as a new one in SQL; `meFlow.test.js` lists them); a destructive action asks inside the page; every write is followed by a reload of `seduh_my_record`. The Privacy page describes the settings and the self-reported entries ("What you add to your Seduh ID yourself"): change it in the same release as any change to what a person can add or hide. The person page (`/id/<handle>/`) draws the two record shapes as pinned in `core/seduhProfile.js`.

### Seduh ID: courses and certificates (T-ID2.C6a and C6b, 20261126110000, 4.19.0)

A claimed person lists training they completed (SCA Barista Skills, Q Arabica Grader). Owner decisions D1 to D3 (2026-11-18). What a later change must keep:

- **Not an entry.** `app.seduh_courses` (owner-only, RLS on, no policy, no API grant; `050` pins it): `id bigint`, `account_id` (parent frozen), `title` 1-120, `provider` 1-80, `completed_year` (1980 to next year anywhere on Earth), `valid_until_year` (not before `completed_year`, at most 2100), `level` 1-40, `note` 1-300, `status` `self_reported` | `confirmed` (+ `confirmed_by`, `confirmed_at`: the SEAM for a provider confirming a course, nothing writes them), `on_card`. Text rules are the entries' (`app.seduh_clean_text`). No certificate number, image or link, on purpose. Cap 60 per person under a lock on the account row. Courses never reach `counts.entries`, `by_kind`, the page's headline stats, podiums or `self_reported`; they have their own `counts.courses`.
- **Doors** (authenticated only, each opens with `app.seduh_my_account()`, no uuid; pgTAP `089`, Playwright `seduh-courses-live`): `seduh_add_course`, `seduh_update_course` (a FULL replace), `seduh_delete_course`, `seduh_set_card_course(id | null)`. Hints: `bad_title`, `bad_provider`, `bad_year`, `bad_valid_until`, `bad_level`, `bad_note`, `too_many_courses`, `not_found` (another person's id answers like a missing one), `not_current`. Add a hint to `meFlow.js` in the same change. `seduh_my_record` returns `courses` (all of them, whatever `vis_courses` says), `counts.courses`, `limits.courses`.
- **Privacy.** `vis_courses` (`public` | `hidden`, public by default) through `seduh_set_my_settings`. `public_seduh_profile` returns `courses` ONLY while it is `public` (else `[]`); a row has no id and carries `current` and `on_card`, both decided in SQL.
- **"Current"** = no end year, or one that has not passed anywhere on Earth (`app.seduh_course_current`: year of now() minus 12 hours). Expired courses stay visible (muted, "Expired <year>"), cannot be chosen for the card, and an update that expires the chosen one clears the choice.
- **The card line (C6b).** At most ONE `on_card` course per account (partial unique index plus the door). The public door reports `on_card` only while current, so the page cannot draw an expired or hidden certificate; `profileStory.js` `certifiedLine()` puts "Certified: <title>" in the card's reserved `tagline` and adds "Certificate self-reported." to the provenance line. Off unless the person chooses it in My Seduh ID, Courses.
- **Three functions are redefined by this migration and carry every earlier change** (`public_seduh_profile` from 20261123100000, `seduh_set_my_settings` and `app.seduh_my_record_json` from 20261125100000). Any later migration that redefines them must start from THIS body.
- The Privacy page ("Courses and certificates, if you add them") changes in the same release as any change to what a person can add, show or hide here. Providers confirming courses is not built.

### Seduh ID: discovery (T-ID2.C5, 20261125100000)

The hub at `/id/` (the same shell as the person pages: `profileMain.js` mounts `hubScreen.js` for the bare path), the landing page's "Find a competitor" box and the claimed-name links on the results pages. **One switch, `app.seduh_discovery_switch.enabled`, OFF until the owner opens it** ([docs/runbooks/seduh-discovery.md](docs/runbooks/seduh-discovery.md) is how). It is enforced in SQL: `app.seduh_discovery_people(boolean)` is the one place that decides who can be found and returns nobody while the switch is off, and the four anonymous doors (`seduh_discovery_open`, `seduh_discovery_search`, `seduh_discovery_countries`, `seduh_results_profile_links`) are built on it. What a later change must keep: a person is returned only if the account is open, attested, on an active identity, `vis_identity = 'public'` and (for search and browse) `listed_in_search` (the new setting, ON by default, edited through `seduh_set_my_settings`); a door returns only what the profile already shows (handle, public name, country, photo path), never an id; every field is rebuilt and checked in `core/seduhDiscovery.js` and a closed, failed or malformed answer shows nothing; the pages never test the switch themselves (they ask a door). The cafe match and the results-page link reuse the profile's matching rule in one helper (`app.seduh_published_matches`); change that rule in the profile door and the helper together. A new discovery door goes into pgTAP `088`, `037`'s anonymous list and (if it takes a uuid) `041`'s exemption list. The Privacy page ("Being found in Seduh ID search") changes in the same release as any change to what search shows.

### Seduh ID: "This isn't mine" on a recorded result (T-ID2.NM, 20261126120000)

A person disputes ONE "Recorded by Seduh Score" result; it leaves their profile at once and waits for the owner ([runbook](docs/runbooks/seduh-result-disputes.md)). Table `app.seduh_result_disputes` (`app`, RLS on, no policy, no API grant; `050` pins it): `account_id`, `event_id` (cascade), `result_key` (32 hex), `status` pending / stands / link_wrong, optional `reason` (200, the usual text rules), frozen parents, unique per account, event and key. **The result is named by `result_key` = `left(sha256('seduh-result:' || event || '|' || name || '|' || cafe), 32)`** (`app.seduh_result_key`): opaque and one-way, handed out only by `seduh_my_record` (`recorded_results[].result_key` with `dispute: null | {status, opened_on}`) and resolved only among the CALLER's own recorded rows, so someone else's key, an unknown or malformed one, a self-reported entry and an unpublished or test event are all one `not_found`. Doors (`authenticated` only, each opens with `app.seduh_my_account(true)`, no uuid; pgTAP `090`, Playwright `seduh-not-mine-live`): `seduh_dispute_result(p_result_key, p_reason)` (hints `not_found`, `already_disputed`, `too_many_disputes` at 50, `bad_reason`) and `seduh_withdraw_dispute(p_result_key)` (`not_found`; `not_undoable` after the owner decided `link_wrong`). **One hide rule:** a result is hidden when the identity's OPEN account has any dispute on it (`app.seduh_result_hidden`). The profile's recorded-results query now lives in `app.seduh_recorded_rows` (and `app.seduh_recorded_results` for the public list and the owner's own list); `public_seduh_profile` calls it, and `app.seduh_published_matches` (search by cafe, results-page links) applies the hide rule. **A change to who a recorded result belongs to is made in `seduh_recorded_rows` and `seduh_published_matches` together.** Owner functions (audited, actions `result_dispute.open|withdraw|resolve`): `app.seduh_disputes_overview()` and `app.seduh_dispute_resolve(id, 'stands'|'link_wrong', note)`; resolving never unlinks anyone (the runbook does that first). The screen is the **Recorded results** tab of My Seduh ID (a confirm step inside the page, an optional reason). The Privacy page ("If a recorded result is not yours") changes in the same release as any change to this.

**Café links, pilot only (T-ID2.CF1, migration `20270123100000`).** A person's own list of cafés they say they work with: a café NAME in their own words (no café table, page or login), a role (barista, head_barista, owner, manager), `self_reported` (the `confirmed` status exists for a later café-side acceptance, and nothing writes it). **Only an account listed in `app.seduh_cafe_pilot` can use it**, and the database decides, not the screen: `seduh_my_cafes()` answers `available: false` (the My café tab stays hidden), `seduh_add_cafe(name, role)` refuses with 42501 `not_available`, and `public_seduh_profile` returns no café for an account outside the pilot even if a row exists. `seduh_remove_cafe(id)` works for the caller's own rows whatever the pilot says. The public page's `cafe_affiliations` is `[{name, role, status}]` and follows the existing `vis_cafe_affiliations` setting (default public). `seduh_my_record` is unchanged on purpose. Switch a person on or off by owner SQL: `insert into app.seduh_cafe_pilot (account_id) select id from app.seduh_accounts where handle = '<handle>';` and `delete from app.seduh_cafe_pilot where account_id = (select id from app.seduh_accounts where handle = '<handle>');`. Caps: 10 links, one per name (any case). Drop the allow-list only once the café can accept a link (the plan's Phase 3). pgTAP `146`; `050`, `079` and `085` know the two tables.

### Seduh ID: the person story card (T-ID2.C3, 4.16.0)

A "Share" button on the person page draws a 1080 x 1920 picture on a canvas and shares it (`navigator.share` with the file where `canShare` accepts it, else a download). No migration, no Instagram API. What a later change must keep:

- **One drawing implementation.** `core/storyCard.js` draws the country card and the person card; the person's tile is a photo cropped square from its middle (`assets.photo`) or `spec.tileInitials`, the country's is a flag. Do not fork it.
- **Content is the page's own, highlights only** (`marketing/profileStory.js`, pure): name, `#` founding number, country, up to four headline counts (competed, judged, organised, podiums, as `computeStats` derives them), ONE result, address and QR. The result is `bestResult()` ("Whole record") or the newest placed competed entry ("Latest result"; offered only when one exists). Its provenance words are the entry's own labels, plus "Totals include self-reported entries." when any are; a result is called verified only by `bestResult`'s own rule (recorded by Seduh Score, or a confirmed membership).
- **A hidden name means no card:** `profile.identity` is null, so `buildShareControl` returns null (no button).
- **Photo:** the door's relative path made absolute by `photoSrc` and loaded with `crossOrigin = 'anonymous'` so the canvas is not tainted (a server without CORS makes the load fail, which shows the initials). Nothing about the person leaves the device: the card is made in the browser.
- **The share tap must stay a gesture:** the picture is drawn when the dialog opens or the style changes, never on the share tap.

### The results story card (4.32.0)

A "Share" button on the Latest result card of `/results/` draws a 1080 x 1920 podium picture and shares it (`navigator.share` with the file where `canShare` accepts it, else a download). No migration, no Instagram API, nothing leaves the device. What a later change must keep:

- **One render and share pipeline.** `core/storyCard.js` `renderStoryCard(spec, { draw })` and `shareStoryCard`; the results layout is `core/resultsStoryCard.js` `drawResultsStoryCard`. Do not fork the pipeline or hand-draw a second card elsewhere.
- **Content is the published payload only** (`marketing/resultsStory.js`, pure): event name, format label, winner (name, cafe), the next places, venue (with city, once), date, the page address. No winner means no button. It must work for every format that publishes a podium.
- **Look:** paper surface (tokens read from the document root, never typed), the page-hero grid-lines backdrop, square corners, **no QR code** (owner decision: nobody scans a code off the phone they are holding). Venue and date are separate labelled lines.
- **The share tap must stay a gesture:** the picture is drawn when the dialog opens, never on the tap.
- Spec fields use `place`, not `rank` (the `no-derived-storage` rule rejects `rank:`).

### Seduh ID: the profile photo (T-ID2.C2, 20261123100000, 4.14.0)

A claimed person may add one photo. Spec section 5; the design choices are in the migration header. What a later change must keep:

- **The bucket is the limit.** `seduh-avatars` is public-read, `file_size_limit` 204800, `allowed_mime_types` webp and jpeg, made by the migration (so a fresh database and the cloud get it the same way; nothing to set in the dashboard). The page also shrinks and re-encodes, but the Storage API refuses anything else whatever the page does (`seduh-photo-live.spec.js` proves a PNG and 200 KB + 1 byte are refused).
- **Path** `<handle>/<32 random hex>.<webp|jpg>`: the handle is already public and never reissued, so no internal uuid is in a public image address; the random name changes on every upload, so a replaced or removed photo's address is not predictable. The Storage policies (insert, delete, select, `authenticated` only, the caller's own folder, a name of that shape, at most 5 objects in the folder) call `app.seduh_my_photo_folder()`, which is the caller's OPEN, attested account's handle. There is no UPDATE policy and no anon policy: anon reads an object by exact path, and cannot list.
- **The reference** is `app.seduh_account_photos` (owner-only table). Doors: `seduh_set_my_photo(p_path)` (own folder, the object exists, 200 KB, webp or jpeg; records it and deletes every other object in the folder), `seduh_remove_my_photo()`. Owner: `app.seduh_photo_remove(handle, reason)`, audited as `photo.remove` (the audit keeps the handle and reason, not the path). `public_seduh_profile` returns `identity.photo_url` as a RELATIVE path under `/storage/v1/object/public/seduh-avatars/`, only while `vis_identity = 'public'` (the door already needs an open, attested account); the page prefixes its own Supabase address (`core/seduhProfile.js` `photoSrc`, https or this machine only, and accepts only the exact shape).
- **Deleting.** Supabase refuses `delete from storage.objects` unless `storage.allow_delete_query` is `'true'`; the helper sets it for one statement. A deleted row kills the public address at once; only a Storage API delete frees the bytes, so the page removes the old file through the API first (`meApi.setPhoto`, `removePhoto`). An owner removal by SQL leaves the file in the backing store, unreachable: free it from the dashboard (Storage, `seduh-avatars`, the person's folder) when convenient.
- **Hidden or closed does not delete the file.** Hiding the name only stops the page showing it; the file stays at its (unguessable) address until the person removes or replaces it. A CLOSED account's person can no longer reach the Storage policies, so when closing or undoing a claim run `app.seduh_photo_remove` for that handle too.
- **Owner runbook: a reported photo.** `select app.seduh_photo_remove('<handle>', '<why>');` as the owner role. The person can add another photo afterwards (it is not a ban).
- **Browser pipeline** (`photoPipeline.js`): centre-square crop, 512 x 512, WebP (JPEG where the browser cannot write WebP), quality lowered until 200 KB or less, up to 10 MB accepted. Only the canvas pixels are uploaded, which removes EXIF and GPS data; `seduh-photo-live.spec.js` checks the stored file has none.

## Seduh ID: linking results and joining two IDs (20270203100000)

A person only asks; a platform admin decides on the Seduh ID screen. `seduh_ask_link_results(phone)` matches the number at
once, never stores it and answers the same either way. `seduh_merge_code()` then `seduh_ask_merge(code)` proves a second ID.
One waiting request per account, five in 30 days. Approval of `results` is `app.seduh_identity_merge_apply` (the phone
identity must be unclaimed); of `account`, `app.seduh_account_merge_apply`, which copies the account's rows to the kept
account, closes the other (handle and number stay retired) and tombstones its identity. Not undoable without owner SQL.
A new table with an `account_id` must be added to `app.seduh_account_merge_apply`.
