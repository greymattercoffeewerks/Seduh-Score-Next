# src/admin/ — the platform operator's console (`/admin/`)

Root non-negotiables apply here too. The spec is `Handoffs and Specs/ADMIN-CONSOLE-SPEC.md` (local, not in
git); the database half is described in `CONVENTIONS.md` ("Platform tables and admin functions").

This is a **fourth kind of surface**, beside `src/tools/`, `src/community/` and `src/formats/`: for the
person who runs the platform, not for an organisation. It reads and writes **no organisation's data**. It
shows organisation metadata (name, slug, members, an event count) and makes organisations and memberships,
all through `SECURITY DEFINER` admin functions that the database gates itself.

## The boundary (enforced by `boundary.test.js`, which fails CI)

- `src/admin/` may import `src/core/` and itself. **Never** a format, never another surface.
- **Nothing outside `src/admin/` may import from it.** The organiser console and the audience pages ship to
  people who must never receive admin code; one stray import from `main.js` would put it in their bundle.
- It does **not** use `core/supabaseClient.js`'s `getSupabase()` (that client shares one localStorage session
  with `/app/` and `/guess-the-bean/`). It builds its own in `adminClient.js` (spec D-A15): its own
  `storageKey`, **sessionStorage** (this tab only), no session read from the URL. It never touches
  `localStorage`. `fetchWithTimeout` from core is reused.
- `core/loginScreen.js` supplies the sign-in **form** (`renderLoginForm`, `validateCredentials`,
  `isInvalidCredentials`). Its `mountLoginScreen` is not used (it is wired to the shared client).
- The shipped build is checked too: `npm run check:admin-leak` (`tools/check-admin-bundle-leak.mjs`, run by CI after the
  build) fails when any built file other than `assets/admin-<hash>.js` contains an admin-only string
  (`admin-accounts`, `admin_create_org`, `New organisation`). A new admin-only call or heading belongs in its list.

## How the gate works (do not shortcut it)

`gate.js` `checkAccess(client)` answers one of six states; the screens draw it and never decide it.

- **`ready` needs `admin_can_provision()` to return true.** `am_i_platform_admin()` reads the signed token
  only: it still says `{ is_admin: true, aal: 'aal2' }` for a session that was signed out everywhere or whose
  second factor is over an hour old. It is used to learn "admin?" and "which level?", never as proof of a live
  session. A refusal from any later admin call (`isGateRefusal`: `admin_required`, `admin_mfa_required`,
  `admin_session_ended`) is the same signal: a panel calls `ctx.onGateRefused()` and the console runs the check
  again, instead of showing it as an error.
- The database is the authority on who is an admin and whether the second factor is fresh
  (`app.require_platform_admin()`: aal2, a TOTP verification in the last 60 minutes, a live aal2 session row).
  The UI only translates (`adminErrors.js`: hint → words, never matching on a message).
- Enrolment (`mfa.js`) first removes **unverified** factors (they count against `max_enrolled_factors`), and
  only runs for a login with no verified factor (it refuses outright when one exists: with one present an aal1
  session may not unenrol anything). What GoTrue returns is validated before it is drawn.
- **`ready` is not a snapshot.** While the console is open the gate is asked again when the tab becomes visible
  and every five minutes (`console.js`); a changed answer replaces the console, an unchanged one leaves it alone.
- **Sign-out is retried against the server.** auth-js drops the local session even when its logout request
  fails, so `gate.js signOut` keeps the token in memory after a failure and the next attempt revokes THAT token
  on the server (`auth.admin.signOut(token, scope)`), never reporting success on its own. "Sign out everywhere"
  is the stolen-token response; do not "simplify" this back to `auth.signOut()`.

## The Organisations panel (`orgsPanel.js`, Batch 9)

`#/orgs` is the list, `#/orgs/<organisation id>` one organisation (members, counts, its recent audit
entries). The shell routes by the FIRST segment of the hash; this panel listens for hash changes itself to move
between its two views and ignores a hash that does not change what it shows (a `hashchange` can arrive for a hash
set just before it mounted). An id that is not a UUID is "not found" without asking the database.

- It draws **only the fields it names** (name, link name, dates, counts, member email and role, audit action and
  actor): never an event name, a score, or a person who is not a member (spec D-A4). The functions do not return
  them (pgTAP 048); `tests/e2e/admin-console-orgs.spec.js` proves, against the real database, that an event the
  organisation ran appears neither on the page nor in any admin response. Keep it that way: a new field is a
  deliberate edit here, not something that appears because a function started returning it.
- Every request goes through `ctx.callAdmin` and every failure is translated by `adminErrors.js`; a gate refusal
  draws nothing of its own (the console is re-checking access and replaces the panel). A failed audit load does
  not hide the organisation.
- Text only (`el()`), never `innerHTML`; dates are UTC `YYYY-MM-DD` (`format.js`), so they read the same on every
  machine.

## The New organisation panel (`createOrgPanel.js`, Batch 10)

`#/new-org`: a name, a link name and an owner, where the owner is a NEW login (the `admin-accounts` Edge Function,
through `ctx.callFunction`) or an EXISTING account (`admin_find_user`, then a confirmation). It ends in
`admin_create_org`. Things that must stay true:

- **The database is the authority.** `orgRules.js` says what a name and link name look like while a person types
  (`orgRules.test.js` reads the newest migration and fails when the reserved list drifts from `create_org`'s), but a
  refusal is always shown by its stable hint through `adminErrors.js`, never by a message, and a value the page
  called fine can still be refused (a taken link name, the operator's own account).
- **A login is never made twice.** The login is made first, then the organisation. If the organisation step fails,
  the login and its password stay on screen (`created`), the form stays editable, and the next press attaches THAT
  login. A timeout or a dropped connection on either step is its own sentence ("may exist"), not "nothing was changed".
- **The one-time password lives only in `created` / `done.login` and the node that shows it.** Not in storage, a URL,
  an attribute or a log; dropped (memory and page) on `unmount`, on a gate refusal and on Done; not re-shown after a
  reload. In the real console a gate refusal makes the console unmount the panel before the answer is read, so
  `stepAside` is the same clean-up for when it has not. While the password is the only copy: the browser is asked
  before the page is closed or reloaded (`beforeunload`), and the shell asks before another panel or a sign-out
  replaces the panel (`leaveWarning()` on the mount handle, `shell.js`). If it is lost anyway (a gate refusal, or
  the person said yes), the next opening of the panel says so once, naming the login (`lostPassword`, the email only).
  A login whose organisation was never made is an orphan: attach it with "Use an existing account" and set a password
  for it in the Supabase dashboard.
- **A request that may have been carried out is never reported as "nothing changed".** An error with no hint (a
  dropped connection, a timeout, a gateway error) at either step says the login or organisation MAY exist
  (`loginFailureMessage`, `orgFailureMessage`); only an error the database raised (it has a hint) is "refused". The
  login request waits 30 seconds, not the page-load 10 (`adminFunction.js`): giving up on a request that is still
  running throws away the only copy of the password.
- **Existing accounts:** `needs_attestation` (the SAME predicate the database enforces) decides whether the box to
  tick is shown; the panel also handles the database refusing with `member_password_unset` for an account that gained
  a membership after the lookup (it looks again, so the box appears). A lookup answers for the address it was asked
  about: typing another address, or switching the owner kind, throws the answer (and a request still out) away.
- The owner section is built once and its parts shown or hidden: rebuilding the radios would take keyboard focus away
  from the radio being used.
- `ctx.callFunction(name, body)` is what a panel uses for an Edge Function (`adminFunction.js`, on `core/edgeFunction.js`):
  same `{ data, error }` shape as `callAdmin`, the error carries only `{ status, hint, timedOut, offline }` (an allow-list:
  never the function's text, which the transport also returns as `payload`), and a gate refusal or HTTP 401 sends the
  whole console back through the access check.
- The one-time password card is `core/oneTimePasswordCard.js` (shared with the organiser's Team screen); `passwordCard.js`
  only binds this console's ids, classes and words to it. Copy is the main button here and Done the quieter one, set apart
  from Copy; the Team screen has them the other way round, so the classes are parameters. Clipboard is
  `core/clipboard.js`; the email check is `core/email.js`.
- `tests/e2e/admin-console-create-org.spec.js` runs the organisation step against the real database. CI does not
  serve the Edge Function, so that spec answers `admin-accounts` at the network edge; the real function is covered by
  `supabase/tests/manual/admin-accounts-e2e.mjs` before rollout.

## Members, roles and the Audit log (Batch 11)

- **On an organisation's detail** (`orgsPanel.js`, with `memberActions.js`): "Add a member" attaches an EXISTING
  account (`accountLookup.js`: exact-email `admin_find_user`, a confirmation of what was found, the attestation box
  when `needs_attestation`) with a role, through `admin_add_member`; each member has a role button (the other role,
  after a "Change X from A to B?" confirmation) through `admin_set_role`. Making a NEW login stays in the New
  organisation panel only. After either change the detail is drawn again from the database with a one-line notice,
  so what is shown is what the database now says, not what the page believes it asked for.
- **The database decides every refusal** (the last owner is `last_owner`, the operator's own account is
  `admin_self_target`, an account whose password someone else may know is `member_password_unset`): this code only
  translates the hint (`adminErrors.js`). A request that may have been carried out is never reported as "nothing
  changed": an error with no hint says the member may have been added / the role may have changed
  (`ADD_STATE_UNKNOWN`, `ROLE_STATE_UNKNOWN`).
- **`accountLookup.js` is the lookup the Add member form uses.** The New organisation panel still has its own copy of
  the same logic (a known duplication, to be folded into this module in a follow-up: its tests refer to `#adm-attest`
  where this module's box is `#adm-member-attest`, and the two differ on whether an error clears on every keystroke);
  the four messages are shared, change the rest of both together until they are one.
- **One change at a time on a detail**: `memberActions.js` takes a page-wide claim (`writes.begin()`) so two role
  changes, or one and an add, never run at once; the second is told to wait instead of being dropped when the first
  redraws the page. A failure frees the claim; a success leaves it to the redraw.
- **Labels and focus (reviewed):** the role button's accessible name starts with its visible words ("Make owner:
  <email>", WCAG 2.5.3); empty live error lines stay in the accessibility tree (clipped, never `display:none`); a
  refusal moves focus to its own message, a failed page of the Audit log to its Retry.
- **The Audit log** (`auditPanel.js`, route `#/audit`): newest first, 50 at a time, paged with `p_before` = the
  SMALLEST id shown. A failed page keeps what is shown and retries that same page. `auditView.js` is the one place an
  entry is worded and drawn (shared with the detail's recent changes); it draws only the documented fields (never a
  `detail` value beyond `role`, `from`, `to`, `attested`) and links the organisation only while its link name still
  resolves.
- A role this console does not know (`steward`, `constructor`) gets no role button; role lookups use own properties
  only (`Object.hasOwn`), because a role is data from a server.

## The frame: left rail (Admin World W1a, 2026-12-04; `shell.js`, the "console frame" block of `admin.css`)

The console frame is the app-wide left rail (adopted 27 Nov from the PDS night concept), petrol on both surfaces:
brand lockup and "Admin" tag, the navigation (built from `panels.js`, unchanged), then Sign out and Sign out everywhere
and the sign-out feedback line at the foot, above them who is signed in with the "Verified (AAL2)" mark (moved here from the top bar on 2026-12-06 to match the prototype). The top bar (`<header class="adm-bar">`) holds the search and the tools, and below 861px the Menu button. Rules that hold:

- **From 861px the rail is beside the page; below it the same rail is a drawer** (260px at most, never wider than the
  screen minus 4.5rem, so the Menu button stays in view and nothing scrolls sideways at 360px). Closed, it is
  `visibility: hidden` after its 200ms slide, so its links and buttons are out of the tab order and the accessibility
  tree. Menu toggles `aria-expanded`; opening puts focus on the current screen's link; Escape (not while a leave
  question is up), the scrim and choosing a screen close it; closing by Menu or Escape returns focus to Menu.
- **The skip button stays the first child of the root, and the panel host is still `#admin-main`.**
- **Playwright at 360px must open the drawer before clicking in the rail:** `tests/e2e/support/adminRail.js`
  `openRail(page)`. `expectFitsAndTappable` waits for a closed drawer to finish leaving first.
- **Sections (W2 nav, 2026-12-05).** Each `panels.js` entry has a `group`; the shell draws one labelled `role="group"` per section (Platform, Oversight, Account), in the order the first panel of each appears (`panels.test.js` keeps sections contiguous and requires a group on every panel). A panel with no group is drawn above the sections. Chips and moving Change password to the footer menu are later stages.
- **The Organisations list (W3, 2026-12-06; `orgsPanel.js` + `orgsTable.js`).** Beside `admin_list_orgs` the list reads `admin_plan_orgs`, `admin_org_activity` (migration `20261209110000`, pgTAP `103`; id, last active, live-now, roster COUNT, all-test, no name or phone) and the window rows of `admin_attention_list`, in parallel; a failed extra leaves its part out, never the list. Status order and wording live in `orgsTable.js` `orgStatus`; an unknown state would throw in `statusMark`, so a new status needs a vocabulary state.
- **Page head (W4, 2026-12-07; `pageHead.js`).** `pageHead(eyebrow, h1, actions)` is the shared head (eyebrow, title, actions on the right); the caller keeps focus on the h1. Used by the Organisations list and detail and New organisation; the overview builds the same classes itself.
- **The Audit timeline (W5, 2026-12-07; `auditPanel.js`, migration `20261212100000`).** The filter is `p_category` on `admin_list_audit` (organisations = `org.*`; members = `member.*`, `account.*`; identity = `seduh_feed.*`, `identity.*`, `dispute.*`, `privacy.*`; plans = `grant.*`, `payment.*`, `gating.*`, `event.*`), applied in SQL so paging keeps working; an action under another prefix shows only under All. A change of filter bumps a generation so an answer for the filter just left is dropped. Days are Brunei days (`dayKey`, `dayLabel`) and one day continues across pages. A new audit action under a new prefix needs a place in the migration's CASE.
- **Admins and access (W6, 2026-12-07; `adminsPanel.js`, route `#/admins`, migration `20261212110000`, pgTAP `104`).** Read only: `admin_list_admins()` returns email, is_caller, factor_enrolled_at (oldest VERIFIED TOTP) and login_active, nothing else. The four checks restate the database gate; the panel is only drawn while the gate is `ready`, so three read Pass and the TOTP one counts down from the token (information only, like the ring). Adding or removing an admin stays owner SQL.
- **The World overview (W2, 2026-12-06; `overviewPanel.js`, route `#/overview`, the first panel so the console opens on it).** Draws three COUNTS-ONLY reads (`admin_world_summary`, `admin_event_activity`, `admin_attention_list`, migration `20261209100000`, pgTAP `101`) plus organisation NAMES from `admin_list_orgs` (a failed list falls back to "an organisation"). Each answer is validated before anything is drawn (`readSummary`, `readActivity`, `readAttention`); an unknown attention kind is left out. W8 (5.12.0, migration `20261228100000`, pgTAP `117`) added three Seduh ID kinds (`identity_candidates`, `privacy_requests`, `disputes`: counts and dates only, buttons to `#/seduh-id`). Results reviews (migration `20270104100000`, pgTAP `125`) added `results_review` (count and oldest submitted time, a Review button to `#/results-review`). Claims (migration `20270106100000`, pgTAP `127`) add `claims` (count and oldest request, a button to `#/seduh-id`). This list is the operator's "what is waiting for me" view; access requests come from `ctx.pending`, not the database list. A new attention kind is a database change plus a reader and a row here; the page never shows an event name, person, phone or email (D-A4). Not built: sparklines, cross-organisation share, countries, Platform health, rail chips.
- Not in W1a (later Admin World stages, spec `WORLD-CONSOLE-SPEC-DRAFT.md`, local only): grouped navigation with chips, moving Change password into
  the rail footer menu, and the World overview.

## The top bar (Admin World W1b, 2026-12-04; `search.js`, `mfaRing.js` + `mfaClock.js`, `environmentTag.js`, `theme.js` + `themeButton.js`)

The top bar is one row (2026-12-06, matching the prototype): the search (with its magnifier and "/" hint inside the field), then the second-factor ring, the environment tag, the light/dark icon button (named "Dark mode", `aria-pressed`) and (below 861px) Menu. Each is a small module the shell mounts; a shell given no `ctx.client` or
`ctx.callAdmin` (a test of the frame alone) simply has no ring or search. Rules that hold:

- **Search finds, it does not enumerate.** Organisations by name or link name from the list `admin_list_orgs` returns (asked
  once, on first focus, through `ctx.callAdmin`, so a gate refusal is the console's). An account by its EXACT email, on
  Enter only, never as you type (`admin_find_user`); the result is a status line (name, count of organisations), not a
  link, because there is no account screen yet. Nothing typed goes in the URL; only an organisation's id does
  (`#/orgs/<id>`). `/` focuses it unless a field has focus. A Seduh number (digits only) is looked up on Enter only (`admin_identity_find_number`, W8) and opens `#/seduh-id/person/<id>` for ANY open account (owner, 2026-12-28: an exact number opens the person even with nothing waiting; migration `20270129100000`, pgTAP `151`; still no list, no name search, no export). A number nobody holds, or a closed account, is "No Seduh ID has that number." The person page then shows `open_item` false read-only (no unlink); the WRITES still need an open item.
- **The ring is information only.** `mfaClock.js` reads the newest `totp` entry of the token's `amr` claim (the token is
  already in the browser; nothing is verified here) and counts the 60-minute window down; the database still decides. It
  warns at five minutes and calls `onExpired` once at zero, which runs the console's ordinary access check
  (`onGateRefused`). A token with no TOTP time draws no ring. Its name is its time, changed once a minute (no live region);
  the words show from 861px.
- **The environment tag is on at every width** (`Production` for `www.seduhscore.com` / `seduhscore.com`, `Local` for this
  machine, `Preview` for anything else). Words in an outline, red for production.
- **Light or dark is `data-surface` on `<html>`** (`stage` is dark). The default follows the system; the choice is kept in
  `sessionStorage` (`seduh-admin-surface`, this tab only; the console never touches `localStorage`, a test reads the
  sources for it). `main.js` applies it before the console draws, so the sign-in screen follows it too.
- Tests: `search.test.js`, `mfaClock.test.js`, `mfaRing.test.js`, `environmentTag.test.js`, `theme.test.js`,
  `tests/e2e/admin-console-top-bar.spec.js` (360px: tag, ring name, theme kept through a reload, `/` then a link name opens
  the organisation).

## The V6 look (2026-12-25)

- Every screen, sign in included, opens on the green title band with the logo's arches; the rail and top bar stay as they were. The band is the
  screen's own title (`.adm-head`, or its `h1`), so a new panel gets it without markup. `admin.css.test.js` holds its colours to
  `tokens/field.css`.
- Bodies are open ruled lists, not boxes, with sentence-case labels. A row's own action is an underlined word; a decision between two (Approve or
  Reject) keeps its button edges.

## Adding a panel

An entry in `panels.js` (`{ id, label, route, mount(host, ctx) }`) plus a screen module. `shell.js` draws the
navigation from the registry and routes by hash; nothing in it changes (`ctx` also carries `callFunction(name, body)`
for an Edge Function; `panelRequest.js` `ask` wraps `callAdmin` so it never rejects and times out). **A panel calls admin functions through
`ctx.callAdmin(name, args)`, never `ctx.client.rpc`**: a gate refusal in the answer (stale second factor, ended
session) then sends the whole console back through the access check, so no panel has to remember to look for it
(an ordinary refusal such as `org_not_found` is the panel's own business, translated with `adminErrors.js`).
Panels get their own screen module. The shell's skip button already takes a keyboard user to the content. A
panel that creates something must
**disable its submit control after the first click** and keep the result on screen (the Edge Function answers
a double submit with `[500, 500, 201]`, and the 201 carries the one-time password, which is shown once).

## The Plan panel (gating step 3, T-GATE.C; `planPanel.js`, `planKeys.js`, `planOrg.js`, `planParts.js`, `planFormat.js`)

The operator's view of gating: the Keys section (`#/plan`: every capability, dark or enforced, and the flip) and one
organisation's plan (`#/plan/<organisation id>`: tier now, grants, events, the keys it would pass). Migration
`20261023150000` (057) and `supabase/tests/057_admin_plan_panel.sql` are its database half; the spec is
`Handoffs and Specs/GATING-SPEC.md` (local). The rules, each one a judgement the code and the e2e spec hold:

- **Only existing audited functions, plus the Plan reads and one payment write.** The panel calls the grant
  writers (`admin_grant_create`, extend, revoke), the key preview and flip (`admin_gating_preview`,
  `admin_set_key_enforced`), and the event re-snapshot and release, all through `ctx.callAdmin`. Its own database
  additions are the three reads (`admin_list_keys`, `admin_plan_orgs`, `admin_plan_org`) and `admin_payment_confirm`.
  Nothing else is a write. A new Plan write is a new audited function with the admin gate, not a new branch here.
- **Metadata only, and no event names (D-A4).** An event is drawn as a label (format, date, first characters of its
  id), with its date, format and state. `admin_plan_org` returns no name, and `admin_payment_confirm` returns no
  participant data. Restoring a name is a one-line change in the function plus a D-A4 amendment: the owner's call,
  not a UI change. The e2e spec asserts that no event name appears in any admin response.
- **Preview before flip, and the count is the one previewed.** A key is turned on only after its preview is shown
  (`admin_gating_preview`), and the flip sends the count the operator saw, so a count that moved since the preview
  is visible, not silent. Turning a key off is one confirmed step. **The panel never flips a key on its own**; the
  flip is by hand, after the cloud push and the backfill, under the preconditions in the ROADMAP.
- **Payment is recorded, not processed.** "Payment received" is a grant with source `'payment'` and a required
  amount note of at most 200 characters (hints `amount_required`, `amount_too_long`), written with one `payment.confirm`
  audit row. There is no billing code. The database refuses `source 'payment'` on `admin_grant_create`, so a payment
  is recorded only through `admin_payment_confirm`.
- **The grant rules have one home: `app.grant_insert`.** `admin_grant_create` and `admin_payment_confirm` both call it;
  do not copy the validation into either function.
- **One change at a time, page-wide, and the claim survives navigation.** `planParts.js` takes the same claim as
  `memberActions.js` (`writes.begin()`): a second change is told to wait, and the claim is kept when the operator moves
  between the Keys section and an organisation's plan, so a change in flight cannot be raced by a new page. A failure
  frees it; a success leaves it to the redraw. A form's submit control is taken once.
- **Times: Brunei for a window, UTC elsewhere.** A Per-event window is counted in Brunei days, so `planFormat.js` shows
  its start and end in Asia/Brunei (`endOfBruneiDay`, `windowDays`). Every other date in the console stays UTC
  (`format.js`).
- **Hints are translated in `adminErrors.js`, and the gating hints are no longer in `NOT_FOR_THE_CONSOLE`.** All
  gating hints (the key, window, amount and cap hints) have copy in the map. A hint with no copy stays unknown and the
  panel says so, as any other unknown refusal.
- **Accessibility and wording** follow the rest of the console: accessible names start with the visible words and say
  which key or plan they act on; a failed keys load has a Retry; a refusal moves focus to its own message. Keys
  are drawn by plain name (`planFormat.js` `keyName`, with the id as small text; a catalog test fails when a key has no
  name), key notes are shown without their decision codes (`keyNote`), and "frozen plan" is "plan fixed when the event
  went live". A new key needs a name in `KEY_NAMES` and, to sit in an area, a group in `KEY_GROUP_OF` (`keyGroup`; unknown keys land in Other). The Keys list is grouped by area with a "Find a key" search that hides cards (never rebuilds them, so an open preview survives); each plan has a one-line summary (`tierSummary`). Wording lives in `planFormat.js` and `planKeys.js`. Below the search, "Recently changed" (`recentStrip`) reads the last key changes from `admin_list_audit` and offers Undo only for a key that is on and was last turned on (one confirmed `admin_set_key_enforced(false)`; turning a key back on always goes through its preview).
- **Tests:** `planFormat.test.js`, `planPanel.test.js` (vitest, fake client), `tests/e2e/admin-console-plan.spec.js`
  (real page at 360px: a preview changes nothing; give and revoke an Annual plan; no event name in any response), and
  the adversarial attack list (the Plan functions were added to it).

## The Seduh ID screens (T-ID.C3, Admin World W7; `seduhIdPanel.js`, routes `#/seduh-id` and `#/seduh-id/person/<id>`)

**D-A4 as amended 2026-12-16 (owner, "names on open items only"; plus, 2026-12-28, an EXACT Seduh number opens that person's page read-only).** The console names, and may change, only a person
with an **open item**: a merge candidate, an open privacy request or a pending dispute. The database is the one rule
(`app.seduh_open_identities()`, migration `20261225100000`, pgTAP `114`): every read lists only them, every write
refuses anyone else, and the person page answers an unknown id and a person without an open item alike. Never a phone
number, a score, a placing or an event name. A new read or write here goes through the same rule or it is a new D-A4
amendment.

- **Modules.** `seduhIdData.js` (readers, pure: a wrong shape draws nothing), `seduhIdParts.js` (status marks, panel, the
  connection drawing and its text list, `createWriter`: one change at a time, and an answer with no hint is never "nothing
  changed"), `seduhIdItems.js` ("needs your decision" card, privacy requests, disputes, candidate, register), `seduhIdPerson.js`.
- **Every change is one audited database function**, confirmed first where it is hard to undo, then everything is read
  again. Actions: `identity.merge`, `identity.not_duplicate`, `identity.unlink`, `dispute.decide`,
  `privacy.request_record|acknowledge|complete|close`; audit detail holds ids and reason codes, never a name or phone.
- **Owner SQL still:** merging two claimed accounts, a request from someone who never claimed (no Seduh number), and
  closing an account before an erasure can be completed (`identity_account_open`).
- **Layout (2026-12-16, owner asked for decisions first).** What needs a decision leads; an empty section is not drawn;
  two cards (Seduh IDs, organisers' people) replace the wall of numbers; published podiums and all counts are folds.
  A redraw keeps typed values and the open register fold. The `hidden` attribute needs its CSS rule on
  `.adm-panel-body` (the class sets `display`).
- **Claims waiting for approval (migration `20270103100000`, pgTAP `124`).** `admin_claim_requests()` lists claims that nothing independent backs (no roster email, or one the organiser edited): person name, organisation, handle, reason, date. The card and panel in `seduhIdItems.js` call `admin_claim_decide(id, 'approve'|'reject', note)` after a confirmation; the note is required (it is logged). A waiting claim is an open item, so naming the person is within the 2026-12-16 D-A4 rule. Never a phone, email or score.
- **Claim rate (5.13.0, `claimRates.js`, migration `20261229100000`, pgTAP `119`).** A fold on this screen reads `admin_seduh_claim_rates()`: per organisation, claimed and unclaimed people (active identities only, once per organisation, an open account = claimed). Numbers and the organisation name only; the reader drops any other field. A failure shows in its own section.
- **The counts** (`admin_seduh_id_counts`, pgTAP `065`) are unchanged and still numbers only; the needs card also
  uses `admin_identity_queue_counts`. The open items are read only after the counts are good.

- **Results review (D-A4 exception, owner decision 2026-12-20).** Only for the owner's review of an organiser's first upload,
  `resultsOnlyPanel.js` shows the names and places on a submitted result with its public team and country fields.
  Never show a phone, email or person id.
- **The queue (2026-11-28, `feedQueue.js`, migration `20261202120000`, pgTAP `098`).** Below the counts, "Waiting for review" lists the published podiums in the feed queue with their NAMES and places (owner amendment of D-A4: never a phone, a cafe or a person id; the view's column list is pinned by 098) and a Reject button (audited `seduh_feed.reject`; creates nothing). **Approve (2026-11-29, migration `20261203100000`, pgTAP `098`):** the button is drawn only while the queue answer says the owner's switch (`app.seduh_feed_mode.console_actions`) is on, so with the switch off nothing changes on screen. Press: `admin_seduh_feed_preview` (counts only) -> a confirmation naming event, organisation, podium and counts -> POST to the Worker route `/admin/api/seduh-feed-approve` (`worker/adminApi.js`; Cloudflare Access covers it, the Worker verifies the Access token and adds the secret `x-seduh-edge-key`), which calls `admin_seduh_feed_approve(id, expect_create, expect_link)`. The database refuses without the admin gate, the switch, the edge key hash (`console_gate_hash`) and a plan equal to the previewed counts. The browser never calls `admin_seduh_feed_approve` itself. Owner setup and the switch: `docs/runbooks/admin-console.md`, "Turning on Seduh ID Approve". Do not set the switch or the key without the owner. The rest of this section describes the counts.
- **No audit row**: like every admin read, it writes nothing (STABLE); a count returns no identity.
- States: loading, the empty directory ("There are no Seduh ID identities yet", people figures still shown), and a
  failure with Retry, worded from the hint by `adminErrors.js`; a gate refusal is the console's to handle.
- Tests: `seduhIdPanel.test.js`, `seduhIdItems.test.js`, `tests/e2e/admin-console-seduh-id.spec.js` (360px; a row added behind the page shows on
  Refresh; no name or phone in the page or any response) and a row in the adversarial attack list.

## The Change password panel (`passwordPanel.js`, `currentPassword.js`; route `#/password`)

The operator replaces their own password inside the console (design: `Handoffs and Specs/ADMIN-PASSWORD-DESIGN.md`,
option a; recovery by email, option b, is deliberately not built). **Not an admin function:** the change goes to GoTrue
(`PUT /auth/v1/user` through `ctx.client`), so it adds no server capability, writes no audit row (the Auth log is the
record) and the gate is untouched (the session stays `aal2`, so the gate stays `ready`; `admin-console-password.spec.js` A3).

- **Built on core**: `mountPasswordFormScreen` (with the optional `minLength: 12` and `askCurrent: true`; the defaults are 12 and off;
  the organiser screens ask for the current password too since 2026-10-29) and `savePasswordAndEndOtherSessions` (optional `{ currentPassword }`). The shared
  save still writes `must_change_password: false` (harmless here). `describePasswordPanelError` words every code;
  `insufficient_aal` never says "ask the team" (the operator is the team).
- **Current password: two checks, only one is the server's.** `current_password` goes to `updateUser` (GoTrue enforces it only
  if the dashboard setting "require current password" is on). The form ALSO checks it with a throwaway client
  (`adminClient.js createCheckClient`: `persistSession: false`, its own storage key, `signInWithPassword`, then
  `signOut({ scope: 'local' })`). **That second check is UI-only**: anyone with an `aal2` token can call `PUT /auth/v1/user`
  themselves. It stops a walk-up at an unlocked console, nothing else. Do not describe it as more.
- **Failure wording**: a timeout or dropped connection while CHECKING says nothing changed; while SAVING it says the password
  may be saved, and a later "not your current password" / "same password" answer then adds that the earlier attempt may
  already be in effect. A failed sign-out of the other sessions says so and points at "Sign out everywhere".
- **Stays signed in** after a save (`scope: 'others'` keeps this tab's session, proven with the real auth client in
  `passwordPanel.test.js` U-7). A `session_not_found`-style answer calls `ctx.onGateRefused()`.
- **Known gap, pinned by test X2:** GoTrue's rule is "is the session aal2", not our 60-minute TOTP window, so a stale-TOTP
  session can still change the password (and `insufficient_aal` is HTTP 401 here, not 403). See ROADMAP.
- **Tests:** `passwordPanel.test.js` (U-1 to U-10), `core/passwordForm.test.js`, `tests/e2e/admin-console-password.spec.js`
  (A1 to A6, 360px, a second browser context) and adversarial rows X1 to X4. The admin-only strings `seduh-admin-check` and
  `Sign out everywhere` are in the leak list.

## The adversarial pass (`tests/e2e/admin-console-adversarial.spec.js`, T-ADM.E1)

An attack list run over HTTP against the real local stack, with no browser: every admin and inner function called
with no token, as an organiser (also one who enrolled an authenticator app), as an admin who has not answered the
second factor, with edited, re-signed, unsigned and identity-swapped tokens, the admin tables and the `app` schema
asked for by name, the inner service-role functions called directly, self-targeting, hostile inputs, a token replayed
after "sign out everywhere", an admin revoked mid-session, and the D-A9 attestation. Each attempt is pinned to the
refusal the database gives (status, SQLSTATE, hint). **Adding an admin function or opening any door means adding it
to this list**: the function tables at the top of the file are the place. The Edge Function's own attack list is
`supabase/tests/manual/admin-accounts-e2e.mjs` (the function is not served in CI). Checked to bite by briefly granting
the local database a right it must not have (an inner function to `authenticated`, `insert` on `org_members` to
`authenticated`, `admin_list_orgs` to `anon`): each made the spec fail. Granting a right on an `app` table alone does
NOT open the API, because the schema is not exposed: that is the first wall and the privileges the second (D-A10).

## Tests

Vitest with a fake client (`console.test.js`, `gate.test.js`, `mfa.test.js`) and a real browser against the real
local stack (`tests/e2e/admin-console.spec.js`, Playwright project `dev-admin`). The e2e admin is made by SQL
(`tests/e2e/support/admins.js`), never by the seed. TOTP codes come from `otplib` (dev dependency).

## Headers

`public/_headers` (Workers Static Assets) gives `/admin` and `/admin/*` `X-Robots-Tag: noindex`, `no-store`,
`X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `nosniff`, and a script-restricting
`Content-Security-Policy` (scripts, styles and fonts from this site only, connections to this site and
`*.supabase.co` only, no inline code: the admin session sits in sessionStorage, readable by any script that runs
on the page). `headers.test.js` pins it. **A change that adds an inline style or script, an off-site resource, or
a Supabase address that is not under `*.supabase.co` must change that policy in the same commit.** The Vite dev
server does not apply the file, so local runs and Playwright never see the policy: check it with `npm run build`
and `npx wrangler dev`. `admin/index.html` carries the `robots` meta tag
too, which is the guarantee if the headers file ever does not take effect. `robots.txt` deliberately does NOT
list `/admin/`: it would announce the path, and `noindex` is the control.

## Duplication closed (2026-10-15 and 2026-10-16)

Batch 10 had forked four core primitives (the one-time password card, the clipboard write, the Edge Function transport,
the email-shape check). They are now `src/core/oneTimePasswordCard.js`, `clipboard.js`, `edgeFunction.js` and `email.js`,
used by both consoles (2026-10-16).

None is left of the two that were accepted at Batch 8: the generic `.card`, `.btn*`, `.form-field*`, `.field-input`
and `.screen-feedback` shapes now live once in `src/ui/tokens/components.css` (linked first by `admin/index.html`;
`admin.css` keeps only the three places the console differs, see its "where the admin console differs" block), and
the sign-in and sign-out requests are `src/core/signInRequest.js` and `src/core/signOutRequest.js`, shared with the
organiser console. `gate.js signOut` still adds the server-side revocation retry on top of the shared request.
Proposed for the shared shapes too, and held back so the organiser console does not change: a busy button that
keeps its colour (the dimmed `opacity: 0.6` is about 3:1) and control borders at 3:1 or better (WCAG 1.4.11);
raise it with the owner, then delete the overrides here.
