# Admin console: operator runbooks and rollout record

Moved verbatim out of the root `CLAUDE.md` ("Platform administration"); nothing edited. The rules that must hold in every
session (the gate is the database's, metadata only, the only way to add an admin) stay in `CLAUDE.md`.

- **Add the first or another admin (the only way: no API, migration or seed makes one).** As the database owner (the
  Supabase MCP's `execute_sql` or the SQL editor), in this order, so the window in which a password alone is enough is
  as short as possible: (a) set a temporary random password on the person's login with the service key
  (`PUT /auth/v1/admin/users/<id>` with `{ "password": ... }`; the old one stops working) or, from the Supabase MCP
  (which holds no service key), `update auth.users set encrypted_password = extensions.crypt('<temp>',
extensions.gen_salt('bf', 10)) where id = '<id>'` (the same bcrypt hash, and `encrypted_password =
extensions.crypt('<temp>', encrypted_password)` proves it took; check first that the login has no live session and
  no factor); (b)
  `insert into app.platform_admins (user_id, note) values ('<auth.users.id>', '<who, why, when>');`; (c) they sign in
  at `/admin/` with the temporary password and **enrol their authenticator app at once**; (d) **replace the temporary password at once through the console's "Change password" panel** (`#/password`, needs
  the `aal2` session they just reached; asks for the current password, minimum 12 characters, ends their other
  sessions); make it long and random and keep it in a password manager. **Do NOT use the dashboard's "send a password
  recovery email" for an admin with an authenticator:** that link signs in at `aal1`, GoTrue refuses a password change
  from a password-only session once a factor is verified (`insufficient_aal`), and the link lands on a page with
  nothing listening. Rotation by someone else is by the Auth admin API with the service key or by SQL (step a), which
  leaves the value known to the operator's tooling, so follow it with the panel and then "Sign out everywhere". **If their first sign-in shows a CHALLENGE screen instead of the enrolment screen,
  someone else has already enrolled a factor: the account is compromised.** Delete that factor in the dashboard,
  rotate the password and start again. Until a factor is verified, anyone holding only the password could enrol
  their own. To remove an admin: `delete from app.platform_admins where user_id = '<id>';` cuts a live session off on
  its next call. Never reset an admin's password through the organiser Team screen (it refuses admins): use the Auth
  admin API.
- **Lost or stolen authenticator or session (the order matters).** (1) End every session of the login first: a
  global sign-out through the Auth admin API (`POST /auth/v1/logout?scope=global` with a token, or the console's
  "Sign out everywhere"), or a password reset (which deletes sessions). A ban only PAUSES the admin functions; it does
  not end sessions, so lift it only after step 3. (2) Remove the factor in the dashboard (Authentication, Users).
  (3) Enrol again yourself immediately. Reversed, a thief holding the old session is offered the enrolment screen the
  moment the factor goes. Provisioning by the SQL runbook below keeps working throughout. While the console is open
  it asks the database again whenever the tab becomes visible and every five minutes, so a revoked admin loses the
  screen without a reload.
- **TOTP is switched on for the whole project, so:** any signed-in user can enrol a factor on their own account;
  a person with a verified factor cannot change their password from a password-only session (`insufficient_aal`);
  and whoever knows a NEW login's one-time password could enrol a factor first and block the real owner's forced
  password change. The blast radius is small (the creator is already trusted) and it is a ROADMAP open item.
- **Known limits, accepted** (threat model, spec section 7): a stolen admin session is bounded by the 60-minute
  window and "Sign out everywhere", not prevented; `account.create` is two transactions, so a crash can leave an
  **orphan login** that nobody can sign in to (no function returns its password), belongs to no organisation and
  has no audit row: it blocks that email (a retry answers "already has an account") until the operator resets its
  password or removes it, and `admin_find_user` finds it (the console words these cases `account_state_unknown`,
  `account_record_failed` and `account_stranded`); refused calls write no audit row; audit ids have gaps that do not
  mean deletion; an admin who attaches someone to an organisation has given them its data.
- **Tests that hold this.** pgTAP `046` to `051` (identity, audit, read and write RPCs, the platform-tables
  contract, the audit writer); Playwright `dev-admin` (the console, plus `admin-console-adversarial.spec.js`: the
  attack list over HTTP, which a new admin function or door must be added to); and, for the Edge Function (not
  served in CI), `supabase/tests/manual/admin-accounts-e2e.mjs`, to run before every rollout.
- **Rollout status (2026-10-17): in the cloud and live (v3.4.0).** Done in order on 2026-10-16/17, each by the owner's
  approval: (1) the pre-checks (the exposed schemas exclude `app`, `pg_graphql` is off, `pg_default_acl` has no `app`
  entry, `postgres` can read `auth.sessions`); (2) the six migrations pushed with the Supabase MCP (cloud versions
  `20261016080210` to `20261016080352`, compared with `list_migrations`; advisors showed only the expected findings:
  `rls_enabled_no_policy` on the two `app` tables, lint 0029 on the admin functions, one unused index); (3) TOTP: the
  hosted dashboard had no switch to flip (Supabase documents TOTP as on by default), an organiser still signed in, and
  it was proven at the first enrolment (step 6); (4) `admin-accounts` deployed (version 1, `verify_jwt` true; the manual
  script had passed 35 of 35 against local first; probes: no auth 401, anon-key bearer 401, GET 405); (5) release PR
  #285 merged and `/admin/` checked live: 200, `no-store`, `X-Robots-Tag: noindex, nofollow`, the CSP with `connect-src
'self' https://*.supabase.co`, the meta robots tag, `/admin` redirecting to `/admin/`, and no link from `/`, `/app/`,
  `/tour/`, `/community/`, the sitemap or `robots.txt`; (6) the first admin, by the temporary-password procedure above,
  with the authenticator factor verified and one `aal2` session; (7) a smoke test on a throwaway organisation
  `console-smoke`, removed afterwards by SQL (the organisation, then the login a Team-screen add had made; the audit rows
  stay, by design).
  **Every console write path has now run against the cloud.** The first smoke test (2026-10-17) proved `org.create`
  with an existing account and `member.role_set` twice (an owner swapped between two accounts, which keeps one owner
  throughout, so `last_owner` never fired). On 2026-10-22 the owner proved the rest with throwaway organisations
  "Noice Test" and "Noice 2 Test": `account.create` with a NEW login (audit rows 4 and 5), `member.role_set` again
  (rows 6 and 7), `org.create` with an existing account and the attestation ticked (row 8) and `member.add` of an
  account whose one-time password was still unset, attestation ticked (row 9, `attested: true`). The two throwaway
  organisations and their two logins were then removed by SQL the same day (with the owner's old "Grey Matter
  Rehearsal" organisation, which held no events); the audit rows stay, by design.
  **The console cannot disable or delete anything**
  (organisation, member or login): a throwaway is removed by SQL, and a requested admin function for it is logged in
  ROADMAP.md ("Admin console: disable or delete", 2026-10-22).

## Turning on Seduh ID Approve (owner steps, 2026-11-29)

The Approve button is built and stays hidden until every step below is done. Order matters: the key and the Worker settings first, the switch last.

1. **Pick an edge key**: a long random string (32+ characters). Keep it only in the password manager and the Worker secret below.
2. **Worker settings** (Cloudflare dashboard, Workers, seduh-score-next, Settings, Variables and secrets):
   `CF_ACCESS_TEAM_DOMAIN` (the Zero Trust team domain, like `yourteam.cloudflareaccess.com`), `CF_ACCESS_AUD` (the AUD tag of the "Seduh admin" Access application), `SEDUH_EDGE_KEY` (secret, the key from step 1), `SUPABASE_URL`, `SUPABASE_ANON_KEY` (the same public values the site is built with). Missing one makes Approve answer "not set up on the server yet".
3. **Make sure the Access application covers `/admin/api/*`**: it already covers `/admin*` on all three hostnames, so nothing to change; check that the path really asks for a login in a private window.
4. **Store the key's hash in the database** (owner SQL, never the key itself):
   `update app.seduh_feed_mode set console_gate_hash = encode(sha256(convert_to('<the key>', 'UTF8')), 'hex');`
5. **Push the migration `20261203100000` to the cloud** (separate from merging), then deploy.
6. **Switch on**: `update app.seduh_feed_mode set console_actions = true;` (switch off again with `false`: the button disappears and the database refuses Approve).

To rotate the key: new key in the Worker secret, then step 4 again. A call straight to Supabase (no Worker) is refused with "Approve only works through the admin page", whatever login it carries.

## Edge limits and password hardening (owner steps, 2026-12-16)

Free Cloudflare plan only. Do these in the Cloudflare dashboard, zone `seduhscore.com`, Security, WAF.

1. **Rate limiting rule (the free plan allows one).** Name `admin-rate-limit`. Expression (edit expression):
   `starts_with(http.request.uri.path, "/admin")`. Same IP, **30 requests per 10 seconds**, then block for 10 seconds
   (the only choices the free plan offers). The console loads a few dozen files on first open, so do not go lower than 30.
2. **Custom rule 1: only POST to the Approve route.** Block when
   `http.request.uri.path eq "/admin/api/seduh-feed-approve" and http.request.method ne "POST"`. The Worker already answers 405; this stops it earlier.
3. **Custom rule 2: challenge outside Brunei.** Managed Challenge when
   `starts_with(http.request.uri.path, "/admin") and ip.src.country ne "BN"`. Travelling: pause this rule first, or expect one extra tick box.
4. **Known limit.** Zone rules do not cover `seduh-score-next.greymatter-cw.workers.dev` (not in the zone). That hostname stays behind Cloudflare Access only. To close it, turn off the workers.dev route (Worker, Settings, Domains and routes) once the owner no longer needs it.
5. **Supabase's own address** (`<project>.supabase.co`) is not behind Cloudflare, so these rules cannot cover it. Supabase Auth has its own rate limits (dashboard, Authentication, Rate limits); leave the defaults on.
6. **Require current password** (the server half of the Change password panel): Supabase dashboard, Authentication, Providers, Email (or Sign In / Providers), turn on "Secure password change" or "Require current password when updating" where the plan offers it. Then test: Change password with a wrong current password must say "That is not your current password". If the plan has no such switch, note it here; the form's own check is UI-only (see `src/admin/currentPassword.js`).
7. **Rotate the admin password.** In the console: Change password (12+ characters, from the password manager). That ends the other sessions. Then rotate the Approve edge key per the section above only if it was ever pasted anywhere outside the password manager.

Test after step 1 to 3: open `/admin/` in a private window (must still ask for the Access login), and refresh the console 40 times fast (expect a short block, then normal).

## Phase 2 plan switches for outside organisations

Each key is global. Only the owner changes it, one at a time in **Plans**, with fresh MFA. After review and merge,
the owner applies `20261223100000_onboarding_plan_gates.sql` then `20261224100000_registration_lookup_errors.sql`
through the normal migration workflow, deploys the
console and checks that analytics now says Per-event. No new secrets. Record the current switch states first.
Keep existing switches as found. Do not run a bulk change.

### Before every individual flip

1. Check the precondition in the table. In Plans preview the exact key (`admin_gating_preview(key)`). Review
   `would_lose` and each affected organisation. The preview uses organisation tiers, only counts event grants
   and lists up to 200 organisations. Check individual events and their live snapshots separately. Stop if
   the list is incomplete or a paid event would be refused.
2. **Grandfather before switching.** Reconcile the paid customer list including Brunei. Verify or issue dated
   `manual` grants in Plans for every honoured BND 18 purchase (Per-event on the specific event, check its date
   and five-day Brunei window) and BND 350 purchase (Annual on the organisation through its agreed end date).
   Record the payment reference and check the grant scope and end date. No complimentary grants. Registration
   ignores the event window, so review expired grants and revocations too. A grant alone cannot replace a lower
   live snapshot. Resolve those cases through the audited upward resnapshot process first.
3. Preview **again** after grants. Stop on unexplained losses or a changed count. Confirm only this key with
   the fresh count. Check a paid and a Community event, the organiser message, the pricing link and the audit
   record before considering the next key. Leave a blocked key off.

### Owner rollout order

| Order | Key                      | Preconditions and check                                                                                                                                                                               |
| ----- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | `throwdown_participants` | Check active rosters and reinstatements against eight. Resolve over-limit paid rosters before the switch. Community retains Throwdown.                                                                |
| 2     | `btc_format`             | **Never while any BTC event is live.** Check again just before confirming. Creation remains free. Verify first go-live with the event grant.                                                          |
| 3     | `registration_page`      | Hold for the owner's existing-form decision. Inventory open forms, deadlines and March pilot event grants. Verify that existing submissions still work and only paid organisers can create or reopen. |
| 4     | `cup_taster_report`      | Hold for a reviewed server check on print and CSV. Verify Community scoring, publishing and archive remain available.                                                                                 |
| 5     | `cup_taster_analytics`   | Hold for a separate reviewed server check on per-cupper and per-set analysis. Verify Per-event access on the named event only and Annual across the organisation.                                     |
| 6     | `audience_branding_plus` | Check Annual coverage for sponsor displays and printed sheets, including the underlying branding configuration. Wait for active displays to finish. Leave basic branding as found.                    |

Verify existing `cup_taster_participants` (eight active entries), `events_open` (one open event, resolve forgotten events
with a reason) and `results_archive_optional` (Community listing) before rollout. Leave tools, season history,
window lock and other switches alone. See [T-GATE](../backlog/admin-gating-branding.md) for earlier checks.

**Rollback** in Plans by setting the affected key to **unenforced**. Verify the audit entry and retry the
affected action. Keep paid grants intact. Record the incident and repeat the full preview before any retry.
