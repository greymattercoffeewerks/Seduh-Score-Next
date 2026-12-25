# Open results submission: build contract

Status: database door, Edge Function and tests drafted (this PR). Browser screens: Codex (section 5). Not linked from anywhere
until launch. Mockups: https://claude.ai/artifact/HsA3X2myeQG7NT6hhqgmbi. Owner decisions (Firdaus, 24 Dec 2026): banner "Ran a
competition? Share your results on Seduh."; someone other than the organiser may send results if they name the organiser;
rejected entries are deleted after 30 days; the owner approves every entry; CSV upload with a sample (PR 804).

## 1. What it is

A public page, no account. Anyone who ran a competition elsewhere sends the final placings. A 6-digit emailed code proves the
sender controls the inbox. Nothing is public until the owner approves it in the World Console. An approved entry becomes a
results-only event under ONE platform-owned organisation (the "community organisation") and is published through the existing
`app.results_only_publish`, labelled Organiser-reported, with `organiser_name` shown as "Organised by ...".

## 2. Database (migration `20270127100000_results_public_submissions.sql`)

- `app.results_public_submissions`: platform data in `app`, RLS on, **no API role has any table privilege**. The page can only add a
  row through `public.submit_results_public` (service role only). Statuses pending / approved / rejected / expired. Placings and event
  fields are rebuilt by `app.results_public_rebuild_placings` / `app.results_public_event` (copies of the checks in
  `submit_results_only`, which is left untouched; fold them together later).
- `app.results_public_settings`: one row, `community_org_id`. Empty until the OWNER sets it by SQL (see section 7). Approve refuses
  with `community_org_missing` until then.
- Codes and rate limits reuse `public.signup_code` / `public.signup_allow`; the code is stored under the key `'results:' || email`
  so a code for organiser sign-up never opens this door and the reverse.
- `public.admin_list_results_public(status)` and `public.admin_review_results_public(...)`: `require_platform_admin()` AND
  `app.signup_owner_only()` (the owner, not any admin). Approve needs a check method (`confirmed_with_contact`,
  `found_on_group_page`, `known_to_me`), compares the exact `created_at` text the list returned (stale check, like
  `admin_review_results_only`), writes the audit row. The reply to the Edge Function carries the sender's address for the email;
  the Edge Function never returns it to a browser.
- `results_only_submissions.organiser_name` (new, not granted to members) and `organiser_name` in the public payload.
- Purge: rejected and expired rows (and their names) are deleted 30 days after review or expiry, lazily (by the public door and the
  admin list). Pending rows expire after 30 days. Approved rows are kept (audit).
- D-A4: the owner sees names and the sender's email on this screen. Owner-approved 24 Dec 2026 (the review needs them); record it in
  `src/admin/CLAUDE.md` and `CLAUDE.md` Non-negotiables when this ships.

## 3. Edge Function `results-submit` (copy of the `org-signup` pattern)

`code` and `submit` (public): per-address limit (30 per 10 min), Turnstile, per-email limit (3 codes / 6 submits per 10 min), then
the database. `approve` / `reject` (owner): runs `admin_review_results_public` as the caller's JWT, then emails the sender. Emails
have fixed subjects (nothing typed goes into a header); bodies are escaped by the shared layout. Body cap 30 KB. Only known keys are
forwarded. `verify_jwt = false`, `requireProjectKey` like the other public doors.

## 4. Security rules (the reviewer must try to break each one)

1. A browser or anon/authenticated role cannot read, write or call anything new except through the Edge Function.
2. `submit_results_public` refuses without a valid, unexpired, single-use code for that exact address, and without consent.
3. A code issued for organiser sign-up (`signup_code(email)`) does not open `submit_results_public`, and the reverse.
4. No markup or script runs anywhere a value is shown: console, public page, sheet, emails. Test each field with `<img onerror>`,
   `javascript:` in `proof_url` (refused: https only), bidi and zero-width characters (stripped or refused), and formula cells
   (`=`, `+`, `-`, `@`) kept as text.
5. Limits: 64 placings, 120 chars per name, request under 30 KB, at most 3 pending per address, 200 pending in total,
   one pending entry per address + event name + date.
6. A non-owner platform admin cannot list or decide (`signup_owner_required`); a non-admin gets the gate refusal.
7. Approve cannot publish twice, cannot run on a changed row (`submission_changed`), and always writes one audit row.
8. The sender's address and the source fingerprint never appear in any reply to a browser except the owner's own list.

## 5. Browser (Codex)

- `src/community/results-submit/` (a new surface, like Guess the Bean: no roster, no scoring): the form in 4 steps from the mockups,
  reusing `src/formats/results-only/entryScreen.js` rows, `csv.js` (+ sample) and `words.js`; Turnstile via `src/core/turnstile.js`
  like `registrationFormScreen.js`; talks only to the Edge Function. Entry `results-submit/index.html`, noindex, **not linked**.
- Banner on the public results page (`src/marketing/resultsScreen.js`): the owner's wording, links to the page. Add at launch only.
- World Console panel "Results submissions" (`src/admin/`), next to Results review: queue, detail, the "Is this the organiser?"
  checks from the list's computed columns, the check-method choice, Approve and Reject, via the Edge Function. Add to the leak
  check and the adversarial list.
- Sheet: for a results-only payload show `organiser_name` ("Organised by ...") when present, else `org_name` (do this after PR 802).

## 6. Tests

pgTAP (new file, next number): table privileges (no API role), every door's gate, code reuse across the two flows, every refusal
hint, rebuild rules, limits, stale check, audit, purge, approve creates one event under the community org and one public row with
the payload keys (plus `organiser_name`), reject keeps nothing public. Update `040`/`041` (cross-organisation matrices), `048`/`050`
(admin doors) and the adversarial Playwright list if their guards fail. Vitest for the handler (done) and the browser parts.

## 7. Rollout (each step needs the owner's yes)

1. Merge to `dev`; PC runs full e2e on a reset database.
2. Cloud: apply the migration; deploy `results-submit` (`verify_jwt: false`); secrets `TURNSTILE_SECRET_KEY`, `RESEND_API_KEY` exist.
3. Owner SQL: create the community organisation (admin console) and `insert into app.results_public_settings values (true, '<org id>')`.
   Its plan must not cap events (the event-create entitlement hook), and the OWNER must be a member of it (approve creates the event
   through the normal membership gate; the owner cannot be added through the console, so owner SQL adds the `org_members` row).
4. Live test with a throwaway sender, approve, check the public page and sheet, then reject-path. This is the ONLY place the
   Edge Function's own decide path and its emails run for real (the PC has no mail, and pgTAP and the PC run call the database
   functions directly): do ONE real approve and ONE real reject from the console, and check both emails arrive (the approved one
   links the results page, the declined one carries the owner's reason), with the code email and the receipt on the way in.
5. Hold: keep PR 805 unmerged until 6.0.0 is out on 1 Jan (that release takes everything on dev live); then merge dev in, add its
   CHANGELOG and STATUS.md entries, and ask the owner for the merge. Release; only then link the page and add the banner. Fallback if not ready by 8 Jan: an organiser account for Borneo Coffee
   Collective on the signed-in results-only page.

## 8. Known limits

- A third party can send as "organiser"; the consent payload says `by_role: organiser`. The owner's check method is the control.
- The community organisation owns every approved event; a group that later signs up cannot move one (a row never changes
  organisation): republish under their account and retire the old one by hand.
- Claim and dispute for these results arrive with the Seduh ID phase 3; until then a "Report a problem" link emails the owner.

- The forwarded address (`x-forwarded-for` last hop) is assumed to be the caller's. If the gateway shares one address for everyone, the per-address limit (30 per 10 minutes) becomes a global one. Check by logging two clients at the live test; the per-source figure is only a review signal.

## 9. Next phase: Seduh ID claim links (owner decision, 25 Dec 2026)

Not part of this build and not started. At launch the names in a sent-in result are plain text and link to no Seduh ID, new or
existing, and are never matched by name (an "Ali" who wins in Kota Kinabalu must not be given to an unrelated "Ali" in Brunei).
Order the owner chose: the reporting page first (16 January 2027), then claim links, which may start earlier if there is spare
capacity over the new year. Shape of the later phase: the organiser gets a claim link per person, the person opens it and signs in to
or creates their Seduh ID, and the result then shows on their page marked Organiser-reported. It needs its own migration, its own
security review (the link is the only proof of identity), and its own tests. Day one's "Report a problem" email stays until then.

### 9.1 Phase A, built on its own branch (`claude/results-public-claims`, on top of PR 805)

Phase A covers a person who ALREADY has a Seduh ID. Creating an ID from a result link (phase B) is a separate build and review.

- **What the sender gets.** When the owner approves, the Edge Function (service role) calls `results_public_make_claims`, which makes
  one 64-hex secret per result and stores only hashes. The approval email links to `/results-claims/#<secret>` (the secret is in the
  URL fragment, so no server ever sees it). The links page asks `results_claim_list(secret)` for the already-public placings and
  derives each person's token in the browser: `token_i = sha256(secret + ':' + i)`. The database stores `sha256(token_i)` only, so a
  token cannot be shown again by anyone but the holder of the secret. If making the links fails, the result is still approved and
  the email goes out without them (the reply says `claim_links: false`).
- **What the person does.** Opens `/id/me/#claim-result=<token>`, signs in as usual, and sees "An organiser sent you a result". Only
  their yes calls `seduh_claim_result`, which adds one entry to their OWN record, marked organiser-reported. They can delete it, not
  edit it (`seduh_update_entry` answers `not_editable`). It shows on their public page labelled Organiser-reported only while their
  own results setting is public. One placing per person per result; a link works once; links expire after 60 days.
- **Never by name.** Nothing compares names. The link is the only proof, so the sender must give each link to the right person.
- **Revoking** a link or an entry is owner SQL, not an API. A claimed row stays claimed after the person deletes their entry.
- **Launch steps added:** apply migration `20270128100000` after `20270127100000`; redeploy `results-submit`; real approve: check
  the links email, open one link signed in as a test Seduh ID, add it, check the page; real reject sends no links.
- **Tests:** pgTAP `149`, Edge Function tests, `meScreen`/`claimsScreen` unit tests. Not yet run on the PC.
