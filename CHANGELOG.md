# Changelog — Seduh Score Next

Newest first. **This file holds only the last ~two weeks.** Older entries are moved verbatim to `docs/archive/changelog/<period>.md`; find one by task id or title in
[`CHANGELOG-INDEX.md`](CHANGELOG-INDEX.md) (one line per archived entry), or `grep -r` the directory.
A new entry goes at the top of this file. When it passes ~200 KB, move the oldest entries to the
archive and add them to the index (CI's `check:docs` enforces the budget).

---

## Release 6.2.1, patch · 2027-01-02

Sessions host setup page, in two columns (PR 871; no migration, no RLS change, no cloud step). The real "New tasting session" page and the sample page's Host tab share one layout (`src/sessions/setupLayout.js`, `setup.css`), in the shape of Score's organiser dashboards: numbered steps on the left ("Set up the night", "Your cups"), a sticky rail on the right with the plan's facts, the next step and the one primary button. Each cup is a ruled row with its letter in its own gutter, so one cup no longer runs into the next; the band's words share a left edge with the page under it. **A patch:** nothing here is a new capability (hosts could already create a session); the layout of a page they already use changed, so this is polish. Not a visible redesign in the versioning table's sense.

**Tested:** `src/sessions` and token tests (232), lint, Prettier, `check:docs`; Chromium at 360 and 1280px in day and night (no sideways scroll, no console errors). Real phone and the signed-in live page: owed. **Reviews:** none run on the draft; the browser suite runs on GitHub for this PR into `main`.

## Release 6.2.0, minor · 2027-01-02

Three pieces ship together (PRs 864, 866, 868). A minor: hosts get a page they could not use before (My sessions), and organisers get a new way in (instant sign-up, **switched off** until the owner turns it on). Migrations `20270215100000` (My sessions) then `20270216100000` (instant sign-up); deploy the `org-signup` function BEFORE the frontend.

### Sessions landing page at `/sessions/` (PR 864, plus the move)

The Seduh Sessions landing page is served at **`/sessions/`** in its finished form: no "draft" bar, every row's Live or Coming label true for this release ("Your sessions, saved" is Live because My sessions ships here), the host link goes to `/sessions-live/#/host` and the sign-up link to `/start/?from=sessions`. `/sessions-landing/` (its old draft address) only redirects. Still `noindex`, not in the sitemap, and linked from nowhere else on the site; no new route clashes (`sessions-live` and `sessions-preview` are separate folders). The owner points `sessions.seduhscore.com` at it in Cloudflare.

### My sessions for Sessions hosts (PR 866)

Hosts could only reach a session from the same browser tab; closing it lost the way back, even mid-tasting. The host page now opens on **My sessions**: the organisation's sessions newest first, running ones on top with Carry on, finished ones with See results and **Summary and downloads**. The summary is a one-page sheet (browser Print, Save as PDF, like every other printed sheet here; no guest names or contacts on it) and a spreadsheet (CSV) that also lists guests who ticked "share my details". Test sessions are tagged everywhere, the file name starts `TEST-`. Free for every host (owner, 2 Jan 2027).

- **Database:** `public.tasting_my_sessions(p_org_id)` (members only, counts only, latest 200, `authenticated` only); `tasting_host_view` also returns `createdAt`. pgTAP `185` written, NOT run on a real stack (no Docker in the cloud session); run against a stub schema in Postgres 16: 13 of 13. Apply before release; additive.
- **Page:** address routes `#/host`, `#/host/new`, `#/host/session/<id>`, `#/host/session/<id>/summary`; the sessionStorage "last session" memory is gone. Spreadsheet cells from guest text get a leading apostrophe against formula injection. An ended session no longer polls or shows the join code.
- **Fixed on the way:** a late poll answer or a still-loading mount could paint over a page the host had left.
- **Reviews:** security-reviewer (one ACL mismatch with test 185, fixed: also revoked from `service_role`), ui-accessibility-reviewer (no blocking; tap targets and a load timeout fixed), code-reviewer (one stale-paint race, fixed, two tests). Owed: real pgTAP run, a 20-cup sheet print check, a real-phone check.

### Instant Community sign-up, step 1 (PR 868, switch OFF)

A new organiser joins the free Community plan in minutes instead of waiting up to 2 working days. Owner decisions 2 Jan 2027 (plan: five recommendations accepted). **Nothing is live:** the switch ships OFF (`app.org_signup_config.instant = false`), so every request still waits for review until the owner turns it on.

- **`/start/`** is now: email and robot check, a six-digit code, organisation name, web address (suggested from the name, checked live), one 18+ and terms tick. An instant join signs the person in and opens `/app/`, or the Sessions host page when they came from Sessions (`/start/?from=sessions`; only that fixed word is read, never a path).
- **Checks that fall back to review** (never a refusal): switch off, daily cap (20 in 24 hours, 0 to 200), a name or address on the Seduh ID handle watch list, a watched brand as whole words (ABTC, ACF, ASEAN, SCA, WBC and others), a throwaway email domain. An email that already has a login is refused until the one-email change (draft PR 845) ships.
- **Sign-in with no password:** the console login gets "Email me a code instead" (`src/core/codeSignIn.js`); it only signs in an existing login and answers the same for any address.
- **Admin:** Requests shows "Joined instantly" (switch state, cap, 24-hour count, the reason for each held request) and a Pause button (owner only, audited). Pausing a BAD ACCOUNT is owner SQL: the console cannot disable anything (runbook `docs/runbooks/instant-signup.md`).
- **Database:** migration `20270216100000_instant_org_signup` (tables `org_signup_config`, `org_signup_watch`; doors `instant_org_signup` and `signup_auto_approve` service-role only; `admin_signup_recent`, `admin_signup_pause`). Edge Function `org-signup` gained the `instant` action (deploy it BEFORE the frontend).
- **Plan locks (owner SQL, not in the migration):** `registration_page` and `audience_branding` enforcement. Checked read-only: no existing organisation loses anything; the March BTC organisation's Annual grant ends 2027-03-31 16:00 UTC, so renew it after the run.
- **Tested:** unit suites (org-signup handler, start flow, code sign-in, login screen, admin errors), lint, Prettier. pgTAP `186` and the pinned lists in `047` and `050` NOT run here (no database in the cloud session): the PC run decides.

---

## Release 6.1.0, minor · 2027-01-01

Found when the Seduh ID search was switched on: 11 of the 14 people it lists had no country, because `seduh_identities.country_code` was added empty and only the open sign-up form ever wrote it (claim links and the archive never did, and `/me` could not edit it). No stored data holds a reliable country for them (`people.country` and the older free-text `country` are empty), so the person says it. New door `public.seduh_set_my_country(text)` (authenticated; the caller's own identity only; migration `20270214100000`, **not yet in the cloud**; pgTAP `184`). `/id/me/` My record: a "My country" card, shown as "Add your country" while empty. The claim step: an optional country, saved right after the claim while the person is still signed in (best effort; skipped while a claim awaits approval). No code path changes existing data. Separately, on 1 Jan the owner confirmed 11 listed people's countries (10 BN, 1 ID, from phone prefixes) and they were set in the cloud by SQL, only where empty.
**Live order:** apply the migration first (additive, nothing live calls it), then release; no Edge Function redeploy (`seduh-claim` unchanged).
**Tested:** unit suites for the claim and My Seduh ID screens and APIs, lint, Prettier; screens checked in Chromium at 360 and 1280px. pgTAP `184` NOT run here (no database in the cloud session): CI and the owner's PC run it. **Reviews:** `security-reviewer` ran by reading: clean (no database available; the pgTAP run is the second check).

---

## Release 6.0.4, patch · 2027-01-01

Sign-in dead ends closed (PRs 858 and 859; no migration, no RLS change, no cloud step). Found when a wrong login got stuck on the live Sessions host page with no way out; the other sign-in surfaces were read for the same trap.

- **Sessions host page (PR 858):** every host screen now has "Signed in as …", Sign out (back to the sign-in form, so a wrong login can be swapped) and Back to Seduh; the sign-in form, the no-organisation message and the create form sit under a Sessions band (rust, the round table) in day and night. The Night switch moved into the band (no strip of its own) and to the foot of guest pages; the projector has none. Host page only; the sign-in form is still core's.
- **Guess the Bean organiser page and `/me` (PR 859):** a "Signed in as … Sign out" strip (`src/core/accountStrip.js`) outside every Guess the Bean screen, and Sign out beside Try again on `/me`'s could-not-load screen. The console, `/claim` and the admin console already had a way out.

**Tested:** full unit suite, lint, Prettier, `check:docs`, build; the browser suite on GitHub with both PRs combined; Sessions screens checked in Chromium at 360 and 1280px in day and night. Real phone: owed. **Reviews:** see each PR; `code-reviewer` not run; Graphify's four real findings on PR 859 fixed. Handbook: no change needed.

## Release 6.0.3, patch · 2027-01-01

Seduh Sessions groundwork (PR 851, draft until now): a live-session tool for tastings, with its own screens, logic and database part. **Unlinked and noindex: nothing on the site or in the organiser screens points to it, and no paid tier can be switched on except by owner SQL.** A patch under `docs/versioning.md` ("groundwork nobody can use yet"); the public launch is the minor, Sessions 1.0 Penyaram.

- **What exists:** `src/sessions/` (pure logic: limits, scales, descriptors, sample details, places), three pages (`/sessions-live/` on the real database, `/sessions-preview/` on sample data, `/sessions-landing/` a draft), the Ember palette (`sessions.css`, nothing in Score loads it), and migration `20270213100000_tasting_sessions.sql`: four tables and one owner-only paid list in `app`, eight doors (`tasting_create`, `_set_phase`, `_host_view` for organisation members; `_join`, `_answer`, `_guest_view`, `_projector_view` for anyone with the code).
- **Limits:** free 20 guests and 4 samples; paid 60 and 12 (paid only by an owner row in `app.tasting_paid_orgs`, no billing yet). Blind sessions send no sample detail or result to a guest or the projector before the reveal; only a guest who ticked the share box has an email the host can see.
- **Cloud step (separate from the merge):** apply `20270213100000_tasting_sessions` with its rollback block ready; pgTAP 183, run from scratch and on the owner's PC; nothing else changes.
- **Not built yet:** saving a night to Seduh ID, registration and event pages, host colours and logo in the live host form, an Admin World Sessions area, billing, a delete door.

**Tested:** full unit suite, lint, Prettier, `check:docs`, build; database 8,742 tests and the migration's rollback on the owner's PC (seven runs, last at d886536); the browser suite incl. every cup count 1 to 12 and 20 at 1280 and 1920. Real phones and a real projector: owed. **Reviews:** `security-reviewer` and `schema-guardian` ran on the first draft (by reading); the full review round before this release: owed, see STATUS. Handbook: no change needed.

---

## Release 6.0.2, patch · 2027-01-01

The public menu stays at the top again (PR 855; no migration, no cloud step). Owner request: V6 put the public pages' menu inside the green band, so it scrolled away with it. It now stays at the top of
the screen on every page with that header (main page, sub pages, Behind the Seduh, the free tools, Guess the Bean). Look only.

- **How:** the bar sticks inside its band, then `keepOnScreen` (`publicHeader.js`) pins it with a solid green fill once the
  page scrolls under it. Nothing below moves, and there is no scroll listener.
- **With it:** links that jump down a page and controls reached by Tab stop clear of the bar (`scroll-padding-top`); the open
  phone menu scrolls inside itself on a short screen; very large text lets the bar scroll away instead of covering the page;
  it never prints on every sheet.

**Tested:** the full unit suite, lint, Prettier, `check:docs` and the build. In Chromium against the production build: thirteen
public pages at 360px (day) and 1280px (night), at rest, scrolled and back; the phone menu, also in landscape; the search
link; 320px; 200% text; layout shift unchanged. The browser suite runs on GitHub, on the release PR. **Reviews:** `code-reviewer`
one 🔴, fixed (with enlarged text the open phone menu ran off the screen); `ui-accessibility-reviewer` one nit, fixed (the bar's
edge in forced colours), and one pre-existing (no skip link on most public pages), logged here; `test-auditor` two nits, fixed;
`module-boundary-checker` clean.

## Release 6.0.1, patch · 2026-12-31

New Year confetti on the public landing page for 1 to 5 January 2027, Brunei time (owner request, PR 853). One burst of about 2.8 seconds, 0.6 seconds after the page has loaded, once per visitor per day (localStorage; blocked storage plays once per load). It reads the day in Asia/Brunei (UTC+8) and switches itself off after 5 January, so nothing has to be removed; `src/marketing/newYearConfetti.js` and its call in `src/marketing/main.js` can be deleted afterwards. One canvas, about 70 pieces, colours from the gold and teal tokens, no library. Not played for reduced motion or in the prerender; the canvas ignores taps and scrolling. No migration, no cloud step.

**Tested:** unit tests for the window edges, once a day, reduced motion and blocked storage; full unit suite, lint and Prettier clean; the PC run passed; looked at mid-burst on a phone and a desktop. **Reviews:** none of the gated reviewers apply (no RLS, scoring or sync); the change is marketing-only. Owner wants a yearly tradition (Hari Raya, Chinese New Year, Brunei National Day, International Coffee Day), each at most 5 days; screen suggestions after 10 January.

## Release 6.0.0 (Muara), major · prepared 2026-12-25, for 1 January 2027

The new look on every screen of the site, and Liga Seduh as the fourth live format. A major under `docs/versioning.md` (a whole new format); the place moves from Menglait to Muara. Carries PR 825 (the redesign, with PR 789's Liga launch pages inside it) and PRs 826, 829 and 830 from `dev`, on top of the live 5.23.1 (open Seduh ID sign-up, PRs 836 and 838). The entries below say what changed. Emails and the Android widget keep the old look until January.

**Launch order.** Nothing here is done by merging.

1. Apply two migrations to the cloud, in this order: `20270124100000_archive_freshness_all_formats` (PR 830), then `20270125100000_seduh_badge_all_rounder_awardable` (PR 826; needs `20270118100000`, already there). The owner approved both (2026-12-25). Check both with `list_migrations`.
2. Redeploy the `org-signup` Edge Function BEFORE the frontend, or ticking Liga Seduh on `/start/` is refused. Approved by the owner (2026-12-25), for just before the release.
3. Merge the release into `main`: Cloudflare deploys the frontend.
4. Switch on the Liga plan key `liga_participants` (8 brewers on Community). Approved by the owner (2026-12-25), for 1 January.

`20270128100000_seduh_self_signup` (5.23.0) reached the cloud before the two in step 1, although its number is higher. That is safe: they replace different functions. `org-signup` must be deployed from the 6.0.0 commit, which also accepts `PUBLIC_KEYS_EXTRA` (`docs/runbooks/legacy-key-exit.md`).

**Tested:** the full PC run passed on 31d8c4d (8,677 database tests, 9,896 unit tests, all 14 browser projects). 5.23.0 and 5.23.1 were merged in after it (27 and 28 December); their sign-up screens (`/id/claim/#join`) took the V6 look without a change, checked in Chromium at 360px and 1280px, day and night, with a stand-in for the robot check. **Owed:** a full PC run on the merged branch, and a look on a real phone and a real projector.

## V6 clean-up: seven small fixes before launch · 2026-12-28

Owner request, after a review of the V6 look against twenty common signs of a careless interface. One commit per fix, so any can be dropped. Look and wording only; no migration, rule or permission changed.

- **Loading:** Behind the Seduh no longer moves when its header arrives (layout shift at 1280px 0.265, now 0); Results shows an outline of the podium, so the footer no longer jumps.
- **Audience screens:** drawn icons (`core/holdingIcons.js`) replace emoji on the five holding cards; Cup Taster places are numerals without medals, which also leaves room for the name on a phone.
- **Events:** the whole row opens the event; Manage and its panel stay above that link.
- **Buttons:** "Send my scores" (judge's phone), "Submit results", "Yes, make owner", "Record the refund", "Yes, cancel the payment", "The result stands".
- **Messages:** long dashes out of the messages and Cup Taster headings ("Scoring, heat 3"). Left as they are: the test banner, page titles, report and printed sheet titles, and the owner's own copy on the trust pages and Behind the Seduh.
- **Stripes and sizes:** five decorative side stripes removed; the main page uses three text sizes fewer.
- **Not done:** fewer words on Formats and Pricing (owner-approved copy). The Guess the Bean emoji stay.
- **Reviews:** `code-reviewer` and `test-auditor`: one Important between them, fixed (three `main.test.js` checks still held an old message); `test-auditor`: a second Important, fixed (the row test now holds the row's `position` too); four nits, fixed. `ui-accessibility-reviewer`: one nit, intentional (role in lower case, as on the button before it). `module-boundary-checker`: one nit, intentional (the podium outline is this page's own shape). **Owed:** the full PC run.

## Every Community podium publishes itself · 2026-12-25

PR 830 (owner decision, 2026-12-25). The archive publishes a Community podium about 24 hours after an event ends, but only from a snapshot the organiser's browser prepares, and only Cup Taster prepared one; the other formats were listed by name only.

- **`core/archiveStaging.js`** holds a registry of snapshot builders, one per format (`archiveSnapshot.js` in each); core still imports no format. An intent queued before this has no format and is read as Cup Taster's.
- **When it is prepared:** when the organiser finishes the event, when the Final is confirmed, and when a decided event's dashboard opens. Never for a test event or an undecided podium, and it never blocks the organiser's own work.
- **Migration `20270124100000`:** the freshness check also reads the Throwdown and Liga tables, so a Final undone afterwards cannot publish the old podium. Not in the cloud yet.
- **Wording:** the finish note no longer says the report must be opened first. Pricing and the main page keep the promise for every format.
- **Known limit:** a Throwdown or Liga name changed after the snapshot is not noticed until the dashboard is opened again.
- **Reviews:** `security-reviewer` and `code-reviewer`: no findings.

## Liga: Start the Final enables as you type · 2026-12-25

PR 829. "Start the Final" stayed unavailable after both judges' names were typed, because the button was only drawn again on a reload. It now follows the two fields without redrawing the screen, so the cursor stays where it is, and it is no longer announced as busy while it waits. Checked again in the V6 look at 360px and 1280px.

## All-Rounder becomes awardable · unreleased · 2026-12-25

No bump; goes out with Liga Seduh. Owner decision (25 Dec): Liga counts towards All-Rounder (recorded results in three formats). The rule already did: `seduh_badge_state` counts distinct formats in the recorded rows, and `seduh_recorded_rows` has accepted `liga_seduh` since `20270118100000`. Migration `20270125100000_seduh_badge_all_rounder_awardable` flips the catalogue flag and locks the count to the four original formats (`cup_taster`, `btc`, `throwdown`, `liga_seduh`): it replaces `seduh_badge_state` with the Behind the Bar body, only the two All-Rounder format lines changed, so a format added later cannot move the goal post (rollback: flag off and the previous body restored). **Apply it after the Liga profile migration (`20270118100000`).** The badge text now says it is about the four original formats (Cup Taster, BTC, Throwdown, Liga Seduh) and that new formats will not change it; the rule is still any three of those four (BTC is not in the recorded feed yet). pgTAP 142 gains a three-format fixture (Golf) and a check that the function names only the four. Reviews: security-reviewer found nothing (function diffed against Behind the Bar, rollback diffed against it, no grant change); its one nit, that the new test matches source text, stands because a fifth format cannot be fed through `seduh_recorded_rows` today. Not applied to the cloud yet. Also: the badge description box opens above the badge when there is no room below it in the window (the PC found the last lines fell off a 1280x800 window), `tipTop` in `profileBadges.js`.

## The admin console, the country pages and the judge's phone in the V6 look · 2026-12-25

On the redesign branch (PR 825). Look only; the gates, words and rules are unchanged, and the console and country pages stay noindex and unlinked. No migration.

- **Admin console:** every screen, sign in included, opens on the green title band; figures, members, the audit log, plans and Seduh ID are open ruled lists without mono capitals. A row's own action is an underlined word; a decision between two (Approve or Reject) keeps its edges.
- **Country pages** join the shared band (`themedPage`), with the flag, the totals, the best finish and Share in the first screen, and follow day and night, the share picture too (they were dark only). `main.country-page` stays, for the browser tests.
- **Judge's phone page** (`/judge/`): band, one reading column, each sample a ruled section; "This is me" is the filled button.
- **Retired:** `.page-hero` and its parts (`base.css`), last used by the country pages.
- **Reviews:** `code-reviewer`: four nits, fixed (the review queue's rows kept their boxes and touched; Reject lost its edges there; a gap above Change password's band; stale comments). `test-auditor`: one Important, fixed (the band test restated the focus ring instead of reading it). `ui-accessibility-reviewer`: two nits, one fixed (hover on underlined actions), one intentional. `module-boundary-checker`: clean. Playwright passed in the full PC run on 31d8c4d.

## The organiser's working screens in the V6 look · 2026-12-25

On the redesign branch (PR 825). Look only; every control, label and rule is the screen's own. No migration.

- **`core/openScreens.css`** (new, linked just before `screenBand.css`) opens the body of every working screen: a section is a rule and a large heading, rows are ruled, a row's own actions are underlined words, one filled button leads. Dashboards and Events keep `openBody.css`.
- **The four formats** (set up, roster, heats, matches, timing, scoring, standings, cut, bracket) and Results-only: large names, sentence case, no boxes; on a phone a standings row reads as a name with its figures under it. Gold marks only a decided champion.
- **The rest:** sign in and passwords, New event, People, Team, Branding, Banners, Sponsors, Registrations, Billing. The event's section links are tabs with a green underline; a test receipt is violet, not gold.
- **BTC scoring:** the title now comes before the sticky progress strip.
- **Reviews:** `code-reviewer`: four nits, fixed (the Liga champion's size reached its dashboard; the Throwdown score sheet had lost its cup dividers; dead frames; stale comments). `ui-accessibility-reviewer` and `module-boundary-checker`: clean. Playwright passed in the full PC run on 31d8c4d.

## Guess the Bean, the free tools and the public forms in the V6 look · 2026-12-25

On the redesign branch (PR 825). Look only; no rule, address or stored value changed. No migration.

- **Guess the Bean:** the player's number shows on the green band as it is typed and fills it once locked in; the host's screens are open ruled sections; on the big screen gold marks only the Live dot and the winner, with the winner's line.
- **Free tools:** `toolChrome.js` puts the tool's name, one sentence and an optional live figure on the band (the Throwdown planner's rounds and matches). The bodies lose their boxes and mono capitals.
- **Forms:** Request access writes the organisation's name on the band; the claim page and My Seduh ID are open, with underlined tabs.
- **One share picture**, `public/share-seduh.jpg` (1200x630), for every page but the badge one.
- **Cup Taster before the first score** (PC finding): the phone and the projector no longer show medals, "tied", "0/4" or a leader; places appear with the first result.
- **Reviews:** `code-reviewer`: one Important, fixed (the open phone menu sat under the Timer's and the Random Selector's own parts) and two nits, fixed. `ui-accessibility-reviewer`: nothing Important; display names clip early on a portrait phone (the display is 16:9 by design, left).

## Behind the Seduh in the V6 look · 2026-12-24

On the redesign branch (PR 825) until 1 January. Look only: the same words, moved in two places (the opening paragraphs sit under the band, the page's name above the title). No migration.

- **Band** with the shared header and arches (`btsFrame.js`); the page now follows day and night (it was dark only) and still reads in full without script.
- **The first live run is drawn:** one line per competitor, each stopping where they did, the champion's in gold.
- **The places are a road:** across on a desktop, down the page on a phone, so nothing there scrolls sideways. Entries lead with "Felt like"; boxes and mono capitals are gone. Chips use the shared `.filter-bar` (`watchEdges` exported from `chipFilter.js`).
- **Its words** followed the next day: the V6 and Liga chapters, and Kiarong's chapter count (entry below, version 6.0.0).
- **Reviews:** `code-reviewer` (three nits, fixed), `ui-accessibility-reviewer` (two Important, fixed: no focus ring on a chapter opened by keyboard, a focused chip under the edge fade), `test-auditor` (one nit, fixed), `module-boundary-checker` clean. Playwright passed in the full PC run on 31d8c4d.

## Every organiser screen opens on the green band · 2026-12-25

On the redesign branch (PR 825). Look only: one stylesheet, no screen's markup, wording, buttons or reading order changed.

- **`src/core/screenBand.css`** turns the title of every console screen (sign in and passwords, Events, New event, Team, People, Branding, Banners, Sponsors, Billing, Registrations, Results-only, and the working screens of the four formats) into a slim edge-to-edge green band with the logo's arches (`public/arches.svg`), day and night. Where a test event's banner opens the screen it stays above the band, whole. Nothing prints. The loaded BTC sign-off sheet keeps its title in its print toolbar, so it has no band.
- **Events** drops its small capitals and mono counts for plain text; the "Events" link on New event was the browser's default blue.
- **Reviews:** `code-reviewer`: one Important, fixed (on compact screens the band covered part of the event's links), two wording nits fixed. `ui-accessibility-reviewer`: contrast passes day and night (lowest 5.4:1); its unchecked items (forced colours, long names, print) were then run in the browser.
- `screenBand.test.js` holds its colours to `tokens/field.css` and keeps it the console's last stylesheet.

## The venue projector, champion screen and splash in the V6 look · 2026-12-25

On the redesign branch (PR 825). Look only, all four formats, through the shared stage parts; what each screen shows and when is unchanged.

- **Open, not boxed:** one rule over each side, station or row, larger display-font names, sentence-case labels. The side that won has the gold line; the Live dot is gold. "Updated 13:31" moved under the footer; "connection lost" stays on top.
- **Champion:** the logo's arches behind the name (one sweep, then still) and a gold line that draws once. A snapshot during the reveal no longer replays it.
- **Splash:** the arches replace the drifting glow and take the organiser's accent. The pill was off centre (its entrance animation overrode its centring): fixed.
- **Liga's band** says "Round 2" or "Final" where it said "Live" twice.
- **Reviews:** `code-reviewer`: 1 Important (two brand tests still named the old glow, fixed) and 5 nits, fixed. `ui-accessibility-reviewer`: nothing Important; text over the arches is 4.7:1 or better; the winner's line in forced colours fixed. Left: a 60-letter champion name with no spaces runs into the footer. Pre-existing: the splash pill says "Live" for any event, even before it starts.

## Organiser screens, open body: Events and the Throwdown dashboard · 2026-12-25

On the redesign branch (PR 825). The owner found the organiser screens "a bit far from the prototypes": they had the green band over the old boxed body. Two screens first, to be shown before the rest follow.

- **`src/core/openBody.css` (new):** the body under a band is ruled lists on the page, large names, sentence-case words and quiet underlined second-rank actions. It covers the four event dashboards and Events; a screen joins by being named in its `:is()`.
- **Throwdown dashboard:** a match list (`dashboardMatches.js`: open matches first, then the newest results, six at most), read from the bracket already loaded. The next step names the match and how far it has got ("Level at 2–2", "1 of 3 votes"). It still only opens the Matches page: the dashboard writes nothing.
- **Fixed after the first PC run:** `throwdown/eventDashboardScreen.css` was linked only by the preview page, never by `app/index.html` (older than this work), so the match list had no styling in the real app. `src/stylesheetLinks.test.js` now fails for any stylesheet that only a preview loads.
- **Events:** the live or next event moves into the band beside the heading, with the one filled button. Finish, Delete, the filter and the lists are unchanged.
- **"Share with your audience"** is an accordion (owner's comment on the pictures): three closed lines, one open at a time, native `<details>`. `organiser-flow.spec.js` opens Phone view before it looks for the QR code. Reviews: `code-reviewer` clean; `ui-accessibility-reviewer` one nit, wrong (HTML allows a heading in a `<summary>`).
- **`core/runSheet.js`:** an action may carry `subject` and `detail`, the next-step card's words. Other formats give none and read as before.
- **Reviews:** `code-reviewer` found 1 Important (a winner from the second slot read "Omar beat Aina, 1 to 2"; fixed, with a test) and 5 nits (4 fixed; solo and group rows are checked by hand, not by a test). `ui-accessibility-reviewer` found nothing Important and 1 nit (reading order, fixed). Unverified: Events in forced colours keeps its green after a redraw; it stays readable.

## Behind the Seduh: the V6 and Liga chapters, version 6.0.0 · 2026-12-25

On the redesign branch (PR 825) until 1 January. Three chapters (18 entries, words read by the owner): Liga Seduh, the new look, and a closing Menglait chapter. The version becomes 6.0.0 and the place moves.

- **The place is Muara** (owner decision, 2026-12-25): the port, where things open outward.
- **Corrected against the code before landing:** in the Final the three brewers vote with the two Final judges; a team link is confirmed by Seduh, not by the team; "Accept this email" shipped in 5.20.0. Kiarong has 13 chapters, not 12.
- **Results-only events are live since 5.14.0**; the 5.20.2 note and `STATUS.md` called them unreleased.

## Liga Seduh's launch pages in the V6 look · 2026-12-24

Merges PR 789's branch (28961095) into the redesign branch (PR 825); both go live on 1 January. No migration.

- **Public pages say four live formats:** main page, Formats, Pricing, Request access, About. Formats draws a sample **league table** that settles round by round (`leagueStage` in `formatStages.js`; its points are worked out from the groups) instead of PR 789's screenshot.
- **Pricing** now has a row for Throwdown and for Liga Seduh, and says which formats take the registration page (not Liga).
- **Wording fixed against the rules:** in a round the brewers vote blind; two judges join them only in the Final. The number of rounds depends on the field (six brewers get one), so "round after round" is gone.
- **In-app Liga tour** (setup and play) run at 360px and 1280px: the vote step rings a visible counter. Its words now match the control (tap the cup).
- **Branch previews show samples** (`previewSamples.js`): a build without the database settings on a `workers.dev` address used to show an error on Results and Seduh ID (owner report); it now shows labelled made-up rows. A production build drops the samples, and the public host refuses them.
- **Release order:** redeploy the `org-signup` Edge Function BEFORE the frontend, or ticking Liga Seduh on `/start/` is refused.
- **Gap closed by PR 830 (2026-12-25):** only Cup Taster used to save the snapshot the automatic Community podium needs. Every format does now, so the original promise stands on every page. See the entry above.
- **Reviews:** `code-reviewer` (release order kept above; wording, pricing rows, weak tour test and stale comments fixed; "Liga tables are not in the cloud" was wrong, STATUS was out of date), `ui-accessibility-reviewer` (format names were under 44px to tap, fixed; the status line's contrast finding was wrong, it sits on the green band). Playwright passed in the full PC run on 31d8c4d.

## The rest of the site in the V6 look · 2026-12-24

Third step of the V6 look, on the redesign branch (PR 825) until the 1 January release. Look only: no migration, no change to scoring, writes, addresses or what a page reads, apart from the search check named below. Merged PR 820's Seduh ID layout first, so both arrive as one.

- **Public sub pages** share one frame (`marketing/pageBand.js`): a slim green band with the header, the page's name and the page's own first content. Results opens on the latest winner, Formats on a drawn shape per format, Pricing on the plans. About, Contact, Privacy, Terms, Neutrality and Request access use it too, and now follow day and night. The free tools keep a slimmer version (`toolChrome.js`).
- **Seduh ID:** name, photo and best result sit in the band, with a **career line**: one point per entry, rising for podiums, drag or arrow to read. Still opens in night mode by the owner's 23 December rule.
- **Search in every header:** each public page asks `seduh_discovery_open` once (a yes or no; nothing about the person viewed), so a Seduh ID page now makes three calls, not two.
- **Registration form:** the band shows the event, places left and the entry line filling in as you type; the reference number takes the band after registering.
- **Event dashboards** (all four formats, `core/dashboardBand.js`): next step and run sheet in the band, phase cards folded under "All phases, with their actions". Buttons go where they went.
- **Phone view** (all four formats, `core/viewerHero.js`): the newest result or the champion leads, gold only for a win. Cup Taster names who is in front, not in gold, until there is a champion; a bye never leads. Its standings take one line per cupper on a phone. The phone view is still light only.
- **Retired:** the compact page header, golden-ratio rings, index figures and scroll reveal (`pageHeroRings`, `indexStats`, `scrollReveal`). `.page-hero` stayed for the country pages until they moved too (entry above).
- **Reviews:** `code-reviewer` twice (public pages; event screens), `ui-accessibility-reviewer`, `module-boundary-checker`, `test-auditor`. One Important confirmed by reading the specs and fixed: two Seduh ID e2e specs did not expect the search check. One Important **wrong**: the run sheet's list does carry its name (`runStrip.js`). Nits fixed: Liga's run sheet lost its words on a phone, Cup Taster could headline a cupper with nothing correct, "All phases" closed itself on a repaint, a focused badge lost its description when the row scrolled, missing padding on an empty profile, two e2e leak checks did not read the band, dead code. Left: 42px-wide "Pricing" link and in-sentence links under 44px (WCAG exempts them). Boundary check clean. Playwright passed in the full PC run on 31d8c4d. **Owed:** a real-phone check.

## The landing page in the V6 look: the product is the hero · 2026-12-24

Second step of the V6 look, on the redesign branch until the 1 January release. Replaces the "Petrol" landing page (photo hero, ticker, problem list, proof card) with the owner-approved round 4 design.

- **A playable sample event day** (`eventDay.js` pure model, `eventDayDemo.js` drawing, `eventDay.css`): a bracket, the projector, tablet and crowd phone, a clock, and a venue wifi switch. Cut the wifi and the two room screens hold while the tablet keeps scoring. On a phone the view travels to each match and the bracket can be swiped. It says it is a sample, uses invented names and makes no request. It plays once on load (with a Pause button) and stays still under reduced motion.
- **Status line** above the header, always one row, so nothing moves when news arrives: a listed live event, else the newest published result, else "three formats". Same two anonymous reads and the same fields as before; no competitor or score is read.
- **Find a competitor** keeps its database switch and its form to `/id/`; when open it is now also in the header and menu.
- **Shared header:** the landing page's own nav is gone; it uses `buildPublicHeader({ onField: true })`. The links now fold into the menu below 1080px (was 840px) on every public page.
- **Day and night:** the page was dark only. It now follows the device, with the same Night pill and saved choice as the console and Seduh ID.
- **Copy:** format rows link to their Tour section (they went to the console's sign-in). Prices still come from `pricingContent.js`.
- **Reviews:** `code-reviewer`: no Important, three nits, all fixed (the phone menu stayed open after "Find a competitor", the "Wifi drops" jump did nothing after the wifi was restored, a stale rule in `src/marketing/CLAUDE.md`). `ui-accessibility-reviewer`: two Important, both fixed and measured again (the menu button left the screen at 200% text on a phone, the stuck clock covered focused buttons on a phone held sideways), one nit on small targets (jump buttons fixed; the Night pill already has a 44px hit area). No separate checker ran on those two: both were reproduced by measurement. Playwright passed in the full PC run on 31d8c4d.

## Petrol RON 98 foundation: a third surface, the arches, calmer type · 2026-12-24

First step of the V6 look (owner-approved prototypes; goes live with Liga Seduh on 1 January, so it stays on the redesign branch until that release). Additive: no existing token changed value and no screen uses it yet.

- **Field surface** (`data-surface="field"`, `tokens/field.css`): the brand green as a page's opening band. It re-points the same semantic tokens as stage, so existing parts work on it unedited, by day and by night.
- **Parts** (`tokens/base.css`, `core/arches.js`): `.field-band`, `.arches` with one event-driven sweep, `.page-title`, `.name-title`, `.win-line`. New tokens `--text-page`, `--text-name`, `--leading-name`, `--dur-draw`, `--clr-gold-300`, `--color-arch`.
- **Rules** in `DESIGN.md` "Petrol RON 98"; history in `docs/design-system/PDS-CHANGELOG.md`; live in `tokens/preview.html`.
- **Reviews:** `code-reviewer`: no Important, two nits (stale file list in `DESIGN.md`, fixed; the sweep's light is briefly under 4.5:1, written down as a rule). `ui-accessibility-reviewer`, in the browser at 360px, day, night, reduced motion and forced colours: clean, one nit on a weak parity assertion (the contrast tests carry the invariant, left). Full unit suite passes; Playwright passed in the full PC run on 31d8c4d.

## Release 5.23.1 (Menglait), patch · 2026-12-27

Two messages on the open sign-up page (`/id/claim/#join`), found on the first look at the live page. Pressing Create with empty fields now asks for them in screen order (name, then "Choose a handle.", then 18+) instead of saying the handle is not allowed, and a field's message goes as soon as that field changes. If Cloudflare's robot check errors, the page now says so in words, and takes it back if the check then passes. No database or Edge Function change.

**Reviews:** code-reviewer, ui-accessibility-reviewer, test-auditor. Fixed: the first version cleared the status on any input, which also wiped the timeout warning and the in-progress line; `aria-invalid` was not asserted. Pre-existing, left: the name field takes no `aria-invalid`.

## Release 5.23.0 (Menglait), minor · 2026-12-26

Open Seduh ID sign-up (PR 836, cut from main 378ae68 so it could ship alone; released and opened on 2026-12-27): a person with no roster entry, for example a past ABTC competitor, makes their own Seduh ID at `/id/claim/#join`. Email code, Cloudflare robot check, name, country, handle, 18+ tick; numbers start at #0026 (Pioneer #0002 to #0025 stay for invited people). What they add themselves is labelled Self-reported. Migration `20270128100000_seduh_self_signup.sql` (phone-less identity, `join_seduh_id`, `seduh_join_begin`, `seduh_join_ticket`, an owner switch that is OFF by default with a daily cap), Edge Function `seduh-join`, pgTAP 150. "Link my results" and merging two Seduh IDs are not in this release (plan: open-seduh-id/OPEN-SEDUH-ID-PLAN.md). Cloud steps after merge, each needing the owner's OK: apply the migration, deploy `seduh-join` after the key switch, then `update app.seduh_join_config set enabled = true`.

**Reviews:** security-reviewer (twice): the first pass found the direct-call bypass of the Edge Function's robot check (fixed with the ticket) and three stale pinned lists in 050, 061 and 062; the re-check found one test written against the old check order (fixed). code-reviewer: same pin findings plus the `config.toml` entry and an order-dependent test (all fixed). Wrong: none.

## Release 5.22.1 (Menglait), patch · 2026-12-25

Carries PR 820 from `dev` (cut at 89c7bdc): the Seduh ID page layout. The person's best result moves into the header, the role sits beside the café name on wide screens, the Add café spacing is fixed, and a badge's description stays shown when Tab scrolls its row into view. Layout and polish, so a patch under `docs/versioning.md`. No migrations, functions or cloud settings, checked from the diff against main. PRs 805, 825 and 826 are not in this release.

## Release 5.22.0 (Menglait), minor · 2026-12-24

Carries PR 815 from `dev` (cut at 58b1255): the sub page redesign. Results, Formats, Pricing and Community get a compact header; Community has a tool rail, Results a latest-result strip with a search, Formats and Pricing an index-style comparison, and Pricing search recounts as a chip is picked. A minor under `docs/versioning.md` (a visible redesign). No migrations, functions or cloud settings, checked from the diff against main. The full browser run on the release PR covers the last two small changes the PC did not run (the Pricing recount and the phone spacing on Results). PRs 805 and 820 are not in this release.

## Sub pages, part 2: search on Pricing and the Results archive, a bolder latest result · 2026-12-24

Second half of the sub page redesign (same brief as part 1). The main page is untouched; every address, filter and `?sheet=` link works as before.

- **Table search** (`core/tableSearch.js`, format-agnostic): a labelled search field that hides non-matching rows and any group left empty, with a polite live count. Rows stay in the DOM, only `hidden` changes. On Pricing it searches the feature matrix; on Results it appears only from six archive rows (`ARCHIVE_SEARCH_MIN_ROWS`).
- **Results latest result** now has a larger uppercase headline and accent corner marks (`.brk`, `tokens/base.css`).
- **Results "Earlier" strip** (`core/stripScroller.js`): up to eight podium events as cards with a fade and arrow instead of a scroll bar. A card opens that event's existing results sheet (`/results/?sheet=<id>`), so there is one version of an event's results and Back returns to the list. **Formats:** numbered picker and a search over the comparison table. The "Share your results" banner and Liga stay out until each launches.
- **Archive rows expand in place:** the results sheet link and "How it was scored" disclosure now sit in a hidden details row under each event (one `<tbody>` per event, opened by a Details button with `aria-expanded`), replacing the repeated block below the table. The search matches only the visible row. **Rings** now run to the window edge (the compact header clips only vertically).
- **Pricing and Formats in the index style (owner's pick):** stat figures under the headline, a search box with filter chips (Pricing: one chip per feature group; Formats: one per kind of format, hiding picker cards and comparison columns together), and the comparison as the page. Pricing's three tier cards are folded into the table's column heads (name, price, USD estimate, button) with "In a line", founding-rate and archive-rule rows, so no tier wording is lost; on a phone the heads stack as cards. New shared `core/chipFilter.js` and `core/indexStats.js`. On a phone the filter chips are one sideways row with a fade (no scroll bar) and the three Pricing figures stay on one line, so the plans start higher. Fixes before release: the search count recounts when a filter chip changes and says "No … match." when empty (`chipfilterchange` event); on a phone the first result's winner row now starts at about 614px (was 731), spacing only. Not built: the prototype's flip-tile animation and sticky first column (Pricing uses cards on a phone instead).
- **Reviews:** `code-reviewer` clean (one nit on clipped corner marks, fixed). `ui-accessibility-reviewer`: two Important (headline overflowed at 360px for one long word; search field edge 1.34:1) and three nits, all fixed (`overflow-wrap`, `--field-edge`, 16px text, marks inset to 0); no separate checker run on those two, both reproduced by measurement. Strip review: keyboard focus handed to the row when an arrow hides, focus ring room at the strip edges (fixed). Full suite passes; Playwright e2e is owed on the PC.

## Sub pages, part 1: a compact header and a Community tool rail · 2026-12-24

Owner brief: the big headers on the public sub pages push the first content two swipes down now that the pages are dense. Part 1 of a redesign prototyped in the artifact "Sub page redesign" (owner chose the mix: Results content-first, Community tools side rail, Formats and Pricing as an index).

- **Shared compact header** (`.page-hero-compact`, `tokens/base.css`; rings in `core/pageHeroRings.js`): one-line headline, tight spacing, seven concentric rings each 1/1.618 the size of the last (varied weight, tone, dash). On Results, Formats, Pricing and Community tools. The intro is visually hidden on a phone (still read aloud). Main page untouched.
- **Community tools** is now a rail of the six tools and one detail panel with a real screenshot (`public/community/shots`, 10 to 27 KB WebP each); `#tool-id` in the address opens a tool. Tabs use the shared tablist (`vertical` option added, up and down arrows). The old card grid and its unused hub card variant are gone; every tool address is unchanged.
- **Not in this part:** Results' latest-result hero and event view, Formats and Pricing as an index with search (part 2). No "Share your results" banner and nothing about Liga.
- **Reviews:** `ui-accessibility-reviewer` found the phone tab fade covered labels at rest (fixed: fades only while more tabs wait), tab names read the number and pitch (fixed: hidden from assistive tech), selected state was colour only (fixed: edge too), phone intro was removed from the accessibility tree (fixed). `code-reviewer`: unused hub card variant removed, missing height on the screenshot added, hash and arrow-key tests added.

## Release 5.21.1 (Menglait), patch · 2026-12-24

Organiser password recovery (PR 808, D-PW4, D-PW6, D-PW8) from `dev`: a fix and hardening of an existing flow, so a patch (docs/versioning.md). It needs no migration and no function redeploy, and it works with today's reset email. PRs 805, 815 and 820 are not in this release.

New recovery emails open the console. Only **Set a new password** spends the link, so a mail scanner opening the page leaves it usable. The owner must install `supabase/templates/recovery.html` after deployment. Recovery still ends other sessions on save. All three organiser forms now state the 12-character minimum up front, local Auth matches it, and a connection limit prompts a retry in a minute.

## Release 5.21.0 (Menglait), minor · 2026-12-24

Carries PR 801 from `dev` (cut at 5f10d54): **Seduh ID teams and cafés** (T-ID2.CF1), a new usable capability, so a minor (docs/versioning.md).

- **Teams:** country pages list each team's opted-in members as links, tagged "Self-reported" until the owner confirms them. A team link a person made themselves stays out of their totals (competed, podiums) until confirmed, and still shows in their Record, labelled.
- **Cafés (pilot only):** a person's own list of cafés they say they work with (a name in their own words and a role), behind an owner-only allow-list that the database enforces. A "My café" tab and a "Self-reported" tag in "Works with" appear only for allow-listed accounts; `public_seduh_profile` shows a café only for them.
- **Needs migration `20270123100000_seduh_cafe_links`, applied to the cloud BEFORE this release merges** (the profile door and the My café tab call it). Nobody is in the pilot after it applies; switching on the owner's own account is a separate owner SQL step (CONVENTIONS.md). No function redeploy.
- **Visible effect:** the owner's own Seduh ID page drops from 9 to 5 competed until their team links are confirmed.
- **Reviews:** `code-reviewer` (Phase 1) 5 nits, all fixed; `security-reviewer` (Phase 2) clean, one test bug in pgTAP `146` fixed. PRs 805, 808 and 815 are not in this release.

## Release 5.20.4 (Menglait), patch · 2026-12-24

Carries PR 807 from `dev` (cut at 0d1c56a): one shared score count-up and one shared champion reveal on the Cup Taster, BTC, Throwdown and Liga projector screens (Guess the Bean keeps its own confetti). It adds motion to screens that already exist and nothing new to use, so it is polish: a patch (docs/versioning.md). No migration, no function redeploy. PRs 801, 805, 808 and 815 are not in this release.

## Release 5.20.3 (Menglait), patch · 2026-12-24

Carries PRs 809 (a refused vote scrolls its error into view, so someone who has scrolled down does not miss that the vote was not saved) and 811 (the Throwdown vote buttons are the size they were designed to be, plus print and padding fixes) from `dev`. Both are fixes: a patch. No migration, no function redeploy. PRs 801, 805, 807 and 808 are not in this release.

## Fix: more rules losing to `.btn` in production, and focus on widening (PR 811) · 2026-12-24

Same cause as the Menu fix below: `components.css` loads after the screen CSS in the production build of `/admin/`, `/app/` and `/judge/`, so a lone-class rule on a `.btn` element loses on equal specificity (the dev server loads them the other way, so nothing showed locally). Found by a source scan, each confirmed in a production build in a browser. Now `.btn.<class>`: **Throwdown vote buttons** `4rem` high with `--text-lg` text (they had been `.btn`-sized, 44px and 16px; 64px and 21px at 360px, no overflow with 70-character names or three-brewer pools; Firdaus said yes), **Results-screen buttons** hidden in print (they printed), **BTC seeding Up/Down** padding. Also from the Menu fix's PC run: widening past 861px with focus on Menu dropped focus to the page body, because the page was still inert when focus moved; the drawer now closes first. Tests: CSS guards for each rule (top-level, final declarations; mutants checked) and the focus order (fails without the fix). No migration.

**Reviews:** `code-reviewer`, `module-boundary-checker`, `ui-accessibility-reviewer` clean (vote buttons measured at 360/768/1280, day and night, 1v1 and pool, disabled). `test-auditor`: print, BTC-padding and vote tests all passed wrongly on some mutants (rule outside print, empty body, a later overriding declaration, a media block); rewritten to read top-level final declarations, mutants now fail. Not run: Playwright e2e here; the PC run is separate.

---

## Fix: Menu button showed beside the permanent rail in the admin console (PR 806) · 2026-12-24

On the live console, a window 861px or wider showed the Menu button next to the always-open rail; pressing it dimmed and locked the page and opened nothing . Cause: Menu is also a `.btn`; in the production build `components.css` loads after `admin.css`, so the single-class `display: none` lost on equal specificity (the dev server loads them the other way round). Now `.btn.adm-menu-toggle`, and `shell.js` ignores a Menu click on a wide page. Tests in `admin.css.test.js` and `shell.test.js` fail without it. Production build: `display` is `inline-flex` at 700px, `none` at 861px+. No migration.

**Same class, not fixed here (logged):** other single-class rules that lose to `.btn` on the three pages where `components.css` loads last (`/admin/`, `/app/`, `/judge/`): `.td-no-print { display: none }` in `@media print` (throwdown `eventScreen.css`), so the two Results-screen buttons still print; `.td-vote` `min-height: 4rem` and `font-size` (the Throwdown vote button is `.btn`-sized); `.btc-seeding-move` `padding`. Cosmetic apart from the print rule.

**Reviews:** `code-reviewer` and `module-boundary-checker` clean. `test-auditor`: the CSS test let a hide rule outside the 861px block pass; now brace-matched (an unconditional rule fails it). `ui-accessibility-reviewer`: focus fell to `<body>` on widening, and a failed sign-out at 861px+ opened the dim-and-lock state; both fixed. Not run: Playwright e2e (no Docker in the cloud session).

---

## Release 5.20.2 (Menglait), patch · 2026-12-24

Carries PRs 800 (a redraw after a save no longer scrolls the page back, in Liga, BTC, Throwdown and Cup Taster), 802 and 804 (results-only: printed sheet title, screen polish, CSV sample download and spreadsheet paste; results-only is unreleased, so nobody can use it yet) and 806 (the admin Menu button no longer shows beside the rail on wide screens) from `dev`. All fixes or groundwork: a patch. No migration, no function redeploy. PRs 801, 805, 807, 808 and 809 are not in this release.

---

## Release 5.20.1 (Menglait), patch · 2026-12-24

Carries PRs 795 (Liga event dashboard) and 797 (a common wide name fits one line on a 360px vote tile) from `dev`. Liga is still hidden from organisers, so nobody can use it yet: a patch (docs/versioning.md, "groundwork nobody can use yet"). No migration, no function redeploy.

### Liga Seduh event dashboard

The Liga event home is now a run-sheet dashboard like BTC's and Throwdown's: next step, the five-phase strip (Setup, Rounds, The cut, Final, Published), "Needs you" (a deadlock waiting for the judge, a revote, a walkover, a tie at the cut, Final judges not named, unsent writes), a league table preview with the cut line and tie note, the live card, and after the Final the champion and the Results card. The console moved to `#/events/:id/liga/matches` (a new route; the e2e spec opens it there). Pure `runSheet.js` and `standingsPreview.js` from the reads the console already makes: no migration, door or new read. Liga is still hidden from organisers. The Published step reads the public archive once a Final is confirmed (done, "Publish the results", or, if the read fails, only a pointer to the Results card; a test event is done). Checked at 360px and desktop, day and night, on the preview page (start, mid-event and after-Final). Reviews: pending.

---

## Release 5.20.0 (Menglait), minor · 2026-12-23

Carries PRs 787, 788 and 791 from `dev` (cut at a0a471d). PR 791 is Liga-only and still hidden from organisers: the table and vote tiles fit a 360px phone, and two cups in one match never read the same on a vote button. The minor is **refused Seduh ID claims in the World Console** with an audited "Accept this email" fix (a new operator capability). PR 788 sets the page surface behind Seduh ID pages so a dark page has no light edge. **Needs migration `20270122100000_seduh_claim_refusals`, applied to the cloud BEFORE this release merges** (until it is in, the admin Seduh ID screen would fail and a wrong-email claim would show a vague error). No function redeploy.

### Refused Seduh ID claims show in the World Console

A claim refused at the last step (the login's email is not the one the organiser has, or the claimant belongs to the holding organisation) used to roll back and leave no trace: only server logs, nothing for the claimant's admin. Migration `20270122100000_seduh_claim_refusals` (NOT in the cloud): `app.seduh_claim_refusals` (one row per link, login and reason; attempted email MASKED; 20 rows per link; 30 days), `claim_seduh_id` now ANSWERS `{status: refused, hint}` for those two refusals (the claim page maps it to the same words; every other refusal still raises), `admin_claim_stuck()`, and `admin_claim_fix_email(refusal, expected email, note)` (the full email is shown only in its confirm step, read live from the login and logged as `claim.email_view`): the audited "Accept this email" action (owner decision 2026-12-23) that sets the organiser's roster email to the claimant's login email. It approves nothing: the email counts as edited, so the claim then waits in "Claims waiting for approval", whose email hint now says `admin_fixed` instead of a false "matches the roster". Console: a "Stuck claims" section on the Seduh ID screen (refused attempts with next step, and links with 2+ codes sent and no claim); only refused rows are open items. Claim page wording: the same link keeps working until it expires. The organiser's People screen says "Email updated by Seduh on <date>" (the date only; `seduh_claim_statuses` gains `email_updated_at`, read from `app.seduh_claim_email_fixes`).
Reviews: `security-reviewer` twice (read only, Docker unavailable); second pass Important (accept must carry the full address the admin was shown, not a mask) fixed, plus identity and link locked in the claim order; known gap: the organiser cannot see that an admin changed their roster email (audit is admin-only). First pass: 2 Important fixed (pgTAP 050 table list; circular email hint), 3 nits fixed (stale mask, unique violation, open-item scope), cap-fill by a link holder with 20 logins accepted. pgTAP 145 written but NOT RUN (needs the PC); 050, 062, 065, 122, 124 pins updated by hand. Owed: `npm run db:test`, e2e, 360px look at the new section, a second review pass on the fixes.

---

## Release 5.19.0 (Menglait), minor · 2026-12-23

Carries PRs 785 and 786 from `dev` (cut at 6743529). The minor is the **Night/Day toggle on Seduh ID pages** (a visible change for everyone who opens a Seduh ID link: first visit now starts dark). PR 786 (Liga phone and screen-reader fixes) changes nothing anyone can reach: Liga stays hidden from organisers. No cloud migration is needed and no function is redeployed; `20270115100000_liga_entitlement_keys` changed only in its rollback comment and is still not in the cloud.

**Night/Day toggle on Seduh ID pages.** The profile, the discovery hub, the claim page and My Seduh ID now carry the shared Night pill in the header (same pill, same saved device choice as the console). **First visit starts dark** whatever the device's colour scheme says (owner choice, 23 Dec: shared links look as designed); a saved choice wins afterwards. New `core/consoleSurface.js` `resolveDarkFirstSurface`, `marketing/idSurface.js` `themedPage`; `buildPublicHeader` takes an optional `surfaceSwitch` (other public pages stay dark, no pill) and a themed header goes light by day. The Latest unlock card stays dark in day on purpose (its gold-on-dark look is the badge's own, `data-surface="stage"` on the card). The share story image and country pages are unchanged. Checked at 360px and desktop, day and night (`/mnt/project-files/design/id-night-day/`). Reviews: see the PR. **Follow-up:** `<html>` now follows the page's surface too (it stayed light behind a dark page, so an iPhone overscroll bounce could show a light edge; found on the PC run).

## Release 5.18.2 (Menglait), patch · 2026-12-23

Behind the Bar becomes awardable (PR 782). Migration `20270121110000_seduh_badge_behind_the_bar` flips the catalogue flag and adds one branch to `app.seduh_badge_state`: a person holds the badge when their own login **ended a real event** (`events.ended_by` = their account's login, not a test event, `ended_at` set, results published). `ended_by` is written only by the database from the signed-in organiser's id, so it records a deliberate act; belonging to an organisation is not enough, and an event concluded with no recorded person counts for nobody. Shown only while the person shows recorded results. On 23 Dec 2026 exactly one account would hold it (#0001). Tested rollback; pgTAP 142 extended. **Cloud: apply the migration, then the site.**

## Release 5.18.1 (Menglait), patch · 2026-12-23

Badge follow-ups after 5.18.0 went live.

- **Pioneer.** Founder is now one person's badge (Seduh ID #0001). Seduh IDs #0002 to #0025 get **Pioneer** instead, still showing their number. New migration `20270121100000_seduh_badge_pioneer` changes the rule in `app.seduh_badge_state` and adds the `pioneer` catalogue row; it has a tested rollback. Pioneer uses a line icon until Codex draws its artwork (`BADGES_WITHOUT_ART`). **Cloud order: apply the migration first, then the site**, so no page asks for a badge the database does not know; until it is applied, #0002 to #0025 keep showing Founder. Not applied by this PR.
- **Carousel.** Each badge shelf is one sideways-swiping row (unlocked first), keyboard focusable, with edge fades, a "Swipe for more" line on touch and arrow buttons for a mouse. About half the height at 360px. No auto-play.
- **Wording.** Locked Podium and Champion no longer read "Locked · Locked": a locked badge reads "Locked", "Locked · 2 of 5" or "Locked · Not awarded yet".
- **Claim link preview.** `/id/claim/` now has a title, a line about results and badges and a 1200x630 badge image (`public/share-badges.jpg`), so WhatsApp stops showing the blurred favicon. Generic on purpose. The token is in the URL fragment, which no request carries, and the page makes no server call until a person types an email and submits, so a preview robot cannot use a link up.
- **Reviews.** See the PR.

## Release 5.18.0 (Menglait), minor · 2026-12-23

Carries all of `dev` since 5.17.0 (cut at 116a79b). The minor is **Seduh ID badges** (PRs 776, 777): a person's page shows earned, "granted by Seduh" and locked badges with artwork; earned badges count only recorded results; rarity bands stay empty until the nightly refresh is scheduled and 50 people qualify.

- **Cloud, done 23 Dec before this release:** `seduh_badges`, `seduh_claim_begin_badges`, `seduh_badge_rarity` (applied in order; the door answered for a public handle and for an unknown one). The cloud stamps its own versions.
- **Not in the cloud, deliberately:** Liga (`20270115100000` to `20270115140000`, `20270118100000_seduh_liga_profile`), judging `20270119100000_judging_config_get`, and `20270117100000_billing_mail_receipt_fields` (needs the receipt-email function redeploys). `20270116100000_billing_apply_event_where` is in the cloud under the name `billing_apply_event_receipt_where`. Liga and the judging screens are hidden, so no live screen needs them.
- **Functions not redeployed:** `seduh-claim` still runs v12, so the "badges waiting" claim teaser shows nothing until it is redeployed from this release's commit, after the Monday 28 Dec key switch (which deploys 12 functions from 4f08ad2).
- Also in this release, all hidden or unchanged for users: Liga Seduh (hub, audience screens, results publishing), multi-judge setup and match screens (not linked), new billing receipt screen and email layout (PR 767), and Supabase key-switch code (PRs 768, 771; takes effect only when functions are deployed and the site key changes).
- **Reviews.** Each part was reviewed in its own PR; this entry is the version bump and notes only.

## Judging match screens (steps 2 and 3) · unreleased · 2026-12-23

No bump, not linked from any competition screen (stacked on the setup screen, PR 772). `unitSession.js` opens a match for judging, shows who has submitted (no points) and stops scoring; `reviewSession.js` shows totals per sheet and confirms (`judge_unit_mark_confirmed`); `unitTotals.js` is the pure maths (never adds different sheets together). **Needs migration `20270119100000_judging_config_get`** (two read-only organiser functions, `judge_config_get` and `judge_unit_find`; rollback block in the file); until it is in the cloud the screens cannot load. pgTAP 141 and two rows in 041. Reviews: `security-reviewer` clean (note: both reads refuse once the event window is locked, like the other judging reads); `ui-accessibility-reviewer` found four 🔴 (disabled-button reason, summary tap target, lost focus, silent success), all fixed; the independent re-check of those fixes is owed.

## Judging setup screen (step 1) · unreleased · 2026-12-23

No bump, not linked from any competition screen. `src/core/judging/setupSession.js` lets an organiser pick a sheet per judge role and save through the existing `judge_config_save`; `sheetLibrary.js` holds three clearly labelled SAMPLE sheets (sensory, technical, head) until real ones exist. Pure logic in `setup.js`. Preview: `setup.preview.html`. No database change. Reviews: `code-reviewer` clean; UI review at 360px still owed.

## Judging practice run (pgTAP 139) · unreleased · 2026-12-22

Test only, no bump. `supabase/tests/139_judging_full_event.sql` plays one whole judged event with nine pretend judges (1 head, 4 sensory, 4 technical): setup, QRs, device approval, privacy between judges, the all-in gate, head-judge reopen at the finish line, review, adopt, confirm, and every pass refused after the event. Finding: the database side holds, but no screen or format calls `judge_config_save`, `judge_unit_open`, `judge_unit_adopt` or `judge_unit_mark_confirmed`, and nothing turns confirmed sheets into published results. Reviews: `test-auditor` found one vacuous check (fixed) and three loose patterns (tightened).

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

## Tests: pgTAP `125` (gate, count, oldest date, keys, no names, reviewed ones not counted, no audit row); vitest `overviewPanel.test.js`.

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
