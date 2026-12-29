# src/marketing/ — the public landing page

Root non-negotiables apply here too, but this directory sits outside the module
boundary the rest of them are written around: the handoff's own scope (§1 Out) says
"No landing page. No console." — this is genuinely new territory, added 2026-09-07,
not something the frozen spec anticipated. Treat the boundary rule's _spirit_ (don't
leak assumptions between things that shouldn't share them) as binding; the letter of
"core vs. formats" doesn't map cleanly onto a third, non-format surface.

## What this is, and isn't

One static page (`index.html` at the repo root) with no router, no auth, no live-event state.
Its whole job is to sell the idea before someone signs in — the console (`app/index.html`,
`src/main.js`, everything under `src/core`/`src/formats`) is a completely separate app that happens
to live in the same repo and deploy to the same Cloudflare project. Nothing in `src/marketing/` is
reachable from the console, and nothing in the console imports from here.

**One anonymous read (2026-10-29).** The proof card shows the latest published event. `main.js`
(not `landingScreen.js`, so tests and the build-time prerender never ask) calls
`findLatestPublishedResult()` (`core/publicResults.js`: `public_results`, newest `published_at`, limit 1,
columns `event_id, payload, published_at`; anon-readable by design, test events cannot be in it)
through a dynamic `import()` with a 6 s `raceTimeout`, so the shared Supabase client chunk stays off the
page's critical path (verified: not in the built page's `modulepreload` list). Only `eventName`,
`eventDate`, `org_name` (cleaned like `publishedOrgName`) and the event id are read; no competitor or
score. The static card is the complete page: a slow, failed, empty or malformed answer changes nothing,
and a good one inserts a block under the heading, linking to `/results/?sheet=<event id>`. The client is
the same `getSupabase()` the Results page uses (supabase-js's own auth module is in that chunk; no
console auth, session or router code is imported). `landingScreen.js` imports `core/orgLabel.js`, never
`core/publicResults.js`, so the client stays out of its static imports. Do not widen what is read here
without checking the Privacy page.

**A second anonymous read: the "live now" bar (2026-10-30).** `main.js` also calls `findLiveNow()`
(`core/publicLiveNow.js`) through a dynamic `import()` with its own 6 s `raceTimeout`, never under the prerender
(`loadLive` is `undefined` there), so it is one more request per page view and the page is complete without
it. The door is `public.public_live_now()` (migration `20261029100000`): it returns typed rows (`kind`,
today only `'live'`; the page skips any kind it does not know, which is how a registration row can be added
later) for events whose organiser ticked "List this event on the Seduh Score homepage while it is live"
(`events.list_on_homepage`, default OFF, set from both formats' event dashboards through
`core/homepageListingCard.js`), that are not test, not ended, not window-locked, with an ACTIVE session whose
`updated_at` is within 12 hours (an organisation's last session otherwise stays active for ever), capped at 3
with the true count beside them. Only event name, organiser name and slug, format and counts leave the database;
`liveNowRow` cleans and length-caps the names (80/60 characters, controls and bidi removed) and builds the link from
the slug only: `/app/#/live/<slug>/phone`, the phone view being the one made for people watching on their own
devices (projector is a venue display, splash a pre-event welcome). `liveBar()` in `landingScreen.js` inserts a
labelled `section` ABOVE the nav only when a row arrives; a slow, failed, empty or malformed answer changes nothing.
No animation; "+N more" is a disclosure (button, `aria-expanded`), not a link. Do not claim anything about
registration in it. Do not widen what is read without checking the Privacy page. Caching: the RPC is a POST, so
nothing is edge-cached today; the cost is bounded by one cheap query per page view (see the migration header);
add a short Cloudflare cache only if traffic ever calls for it.

## The page today: V6, "Petrol RON 98" (2026-12-24)

Read this first; the identity history below explains how it got here and describes files as they were then.

- `eventDay.js` is the sample day as pure data (`roomAt(now, held)`: what the tablet knows against what the crowd knows);
  `eventDayDemo.js` draws it and owns the clock; `eventDay.css` styles it. Invented names only, always labelled a sample.
- `landingScreen.js` is the page: status line, shared header (`onField`), title, demo, search, proof, formats, prices.
- The band's pieces carry `data-surface="field"` one by one, never the band, so the tablet and phone inside keep the
  page's day or night surface.
- **Day and night:** `theme-init.js` in the head plus the Night pill, applied to `<html>`. This replaces "No day/night
  toggle" below.
- **The status line is always there** and only its words change (live, else newest result, else a fixed line), so a late
  answer never moves the page. What was the "live now" bar and the proof card's latest block below are now this line and
  the first `.home-record`; the reads, timeouts and field limits described above are unchanged.
- The demo is illustrative AND interactive, so it is labelled a sample and is not `aria-hidden`; the "`aria-hidden` on every
  illustrative element" rule further down is for pictures, not for this.
- Gold means won (bracket line, champion) or live (the status line's blip). Nothing else.

## Identity history — four attempts, real lessons each time

"Editorial" (2026-09-07) and "Cherry" (2026-09-11) both got the same user-testing
verdict — "too generic, too Claude-like." Cherry additionally drew "alien" for its
near-black canvas + saturated chartreuse accent. "Kinetic" (2026-09-13) tried a
structural rework (warm mineral canvas, coral/indigo/citron, a halftone-dot motif) to
answer that same complaint by changing shape and typography, not just palette.

**"Petrol" (also 2026-09-13, hours later)** replaced Kinetic before it saw a second
round of user feedback — a design handoff produced independently (Claude Design)
delivered a petrol-teal/graphite/angular-cut direction covering both this page AND a
full app-wide token replacement (`src/ui/tokens/*` — colors, typography, spacing, base,
fonts), and the user chose to adopt both rather than keep Kinetic's page-only identity
running alongside a still-Cherry console. This is the fastest-turnaround rework in this
page's history; if a fifth identity is ever needed, that recurrence is worth raising
before just shipping another palette swap.

**Real architecture change**: every previous identity (Editorial/Cherry/Kinetic) kept
its own separate token block and deliberately did NOT import
`src/ui/tokens/colors.css` — see the "Why this doesn't import" section below for why
that reasoning applied then and doesn't now.

**No day/night toggle** — unchanged from Kinetic. Both Editorial and Cherry had one
(`theme.js`, a manual toggle, an inline FOUC-prevention script in `index.html`);
`theme.js` was deleted in the Kinetic rework, not kept dormant, and Petrol doesn't bring
it back.

Two real fixes made while porting the handoff's design reference (a single-file mockup
in a different design tool's own component format, not meant to be copied verbatim)
into this codebase:

- The fourth competition format was, at the time (2026-09-13), called **"BBTC"**
  elsewhere in this codebase (`src/formats/bbtc/`, `ROADMAP.md`) — the design reference
  called it "BTC," which didn't match. "Corrected" in `landingScreen.js` to BBTC, the
  same way an earlier rework corrected a fabricated nav link. **That correction is now
  itself reversed** (2026-09-23): the app renamed `bbtc/` → `btc/` at the start of Phase
  T-BTC.2 (2026-09-18) — BBTC is the Brunei-specific _instance_ of the format, not the
  format's own name — so the design reference's original "BTC" was right all along. See
  "BTC goes live" below for the fuller account.
- The design reference hand-picked several one-off graphite/teal hex values for
  backgrounds and text, entirely independent of the shared token system (it predates
  the decision to import that system here). See `landing.css`'s header comment for
  exactly which values were snapped onto existing `--clr-petrol-*` ramp steps instead of
  becoming new marketing-only hex values.

## Shared primitives, not page-local shapes (2026-11-09, Petrol V2)

Tags, cards, toggles, buttons and the live dot on these pages come from `src/ui/tokens/base.css` (`.tag`, `.panel`,
`.icon-frame`, `.menu-toggle`, `.action`, `.status-live-dot`, `.btn-bevel`), loaded through `index.css` like every
page. They are NOT drawn from `components.css`, which these pages still do not link (it would restyle their own
`.screen-feedback` and `.form-field` names; its `.btn` also carries console-only busy and press states). So a page
class here adds layout (and a variable such as `--tag-edge`), and the JS adds the shared class beside it
(`className: 'pricing-card panel'`). Never restate a border, fill or corner: `tokenDrift.test.js` fails a painted box
without a token radius and a local `-tag`/`-badge`/`-dot`/`-toggle` copy, and `sharedPrimitives.test.js` fails if the
markup drops the shared class. Full-bleed bands, the header bar, the ticker, the live bar and edge-to-edge rows stay
square (the guard's `SQUARE_ALLOWLIST`; DESIGN.md "Public pages" says why). `results.css`'s sample-data banner and
badge had no markup and were deleted. The results page's data states (latest card, table, record rows) cannot be seen
without a Supabase `.env`; the tests cover them.

## Why this DOES import `src/ui/tokens/index.css` now

Kinetic's (and Cherry's, and Editorial's) own CLAUDE.md reasoning was: `colors.css`'s
tokens are contrast-checked against the console's own three surfaces, and a marketing
palette with no relationship to the console's palette shouldn't be mixed into that file
just because both happen to need colors. That reasoning doesn't apply to Petrol — Petrol
**is** the console's palette. The same design handoff that redesigned this page also
replaced `src/ui/tokens/colors.css`/`typography.css`/`spacing.css`/`base.css`/`fonts.css`
app-wide (see `src/ui/tokens/DESIGN.md`'s "Petrol" section), so this page and the
organiser dashboard/login/setup/projector screens now render from the literal same
`--color-*`/`--font-*`/`--space-*` values. Maintaining a third, separate
`--petrol-marketing-*` block duplicating those exact values would be the "token layer
gains a redundant parallel vocabulary" failure `CONVENTIONS.md` warns against, one layer
up — so `index.html` links `/src/ui/tokens/index.css` directly, then `landing.css` on
top of it, same order every console screen's own stylesheet linking follows.

This page's root element carries `data-surface="stage"` (set in
`landingScreen.js`'s `mountLandingScreen`) rather than hand-picking light-on-dark text
colors: the whole page is graphite-ground/light-text/teal-accent throughout, which is
exactly the console's existing "stage" semantic mode (the projector/audience view), not
"paper" (the organiser dashboard's default light mode). Flipping that one attribute
resolves every `--color-text`/`--color-text-secondary`/`--color-accent`/`--color-gold`
pairing correctly, verified against the same contrast table `DESIGN.md` uses for the
projector — rather than a second, unchecked set of values duplicating what the token
system already guarantees.

## Files

- `landingScreen.js` — builds the whole page with `core/dom.js`'s `el()`/`svgEl()`/
  `brandMark()`, same as every console screen (`textContent`-only, no `innerHTML` —
  see `dom.js`'s own header comment for why). Its own header comment has the fuller
  identity-history account and the two real fixes made porting the handoff in.
- `src/ui/tokens/brand.css` + `core/dom.js`'s `brandLockup()` — the logo mark and the
  "Seduh Score" wordmark as one shared lockup (display face, bold, wide-tracked; the mark stands
  on the baseline). `landingScreen.js` (the nav, which the Behind the Seduh page also builds) and
  `publicHeader.js` use it and only set `--brand-lockup-size`; never restyle the lockup in
  `landing.css` or `publicHeader.css` (`src/marketing/brandLockup.test.js` fails if you do).
- `landing.css` — page-specific layout only (nav, hero, ticker, problem/formats/proof/
  pricing/cta bands, footer). No `:root` token block of its own — every color/font/
  space value is `var(--color-*)`/`var(--font-*)`/`var(--space-*)` from the shared
  system, plus a handful of raw `--clr-petrol-*` ramp steps for this page's own
  "one step lighter than canvas" band surfaces (see the file's header comment for
  exactly which, and why those aren't hand-picked hex).

Petrol has no page-specific font files of its own — Chakra Petch and Hanken Grotesk
live in the shared `src/ui/tokens/fonts/`, since they're now the whole app's own
`--font-display`/`--font-body`, not a marketing-only face the way Kinetic's Anton was.

## Fabricated content must stay hidden from assistive tech

The proof section's real event photo/story callout is genuine (Girls Got Drip Vol. 0 —
an actual past event), not illustrative — no `aria-hidden` needed there. The hero's four
rotating photos ARE purely atmospheric (no specific event claimed), so they're
`aria-hidden="true"` with empty `alt` text on every frame; the headline/body copy next
to them carries the actual message, same D9-spirited discipline every previous identity
here has followed. If a future mock/illustrative element gets added to this page, it
needs the same treatment — `aria-hidden="true"` on its outermost element, full stop, not
just an empty `alt` or a hopeful `aria-label`.

## Tour page (2026-09-16)

`tour/index.html` is a second public entry in this module, composed by `tourMain.js` and
`tourScreen.js` with `tour.css`. It is a static, link-out page: it must not import the app
router, auth, Supabase, or a competition implementation. It uses the legacy tour only as
historical reference while stating the current truth: Cup Taster, BTC, Throwdown and Liga Seduh are live
(Liga went live on the public pages with the Liga launch PR, 2026-12); Community is a separate final section.

**Refresh (2026-11-13).** The Tour's format data is one list in `tourFormats.js` (pure, no DOM). Picker, comparison
table, live sections, "Ways to play", "On the way" and numbering all read it; `tourScreen.js` takes
`mountTourScreen(root, { formats })`, so tests can feed a different list. Add a format or mode there, not in the
screen. `public: false` hides an entry everywhere, including the header's `liveNames`. The BTC and Throwdown boards
are illustrations (`aria-hidden`, fictional names). BTC's numbers are restated in that file, not imported from
`scoring.js`; a test does not tie them to it, so change them together by hand.

## Pricing page (2026-10-17)

`pricing/index.html` is a public entry (`pricingMain.js`, `pricingScreen.js`, `pricingContent.js`,
`pricing.css`), reached from the landing page's pricing section ("Learn more: compare every tier")
and the shared header's Pricing link. It is static like the Tour: no router, auth or Supabase. It is in
`vite.config.js`, `public/sitemap.xml`, `tools/prerender-public-pages.mjs` and `tests/e2e/smoke.spec.js`.

- **All copy and the tier-by-feature matrix live in `pricingContent.js`** (a cell is `yes`, `no`, `soon`
  or `text`). Prices are the landing page's. `soon` means not built yet and the page says "Planned" in
  words; never mark a feature `yes` before it exists (the "Known placeholders" rule above).
- **The matrix is confirmed by the owner (2026-10-17) but not enforced by the product.** Community is
  limited to 8 competitors for Cup Taster (and Throwdown, and Liga Seduh), one active event
  at a time, and has **no BTC** (owner, 2026-10-23, reversing the first confirmation: BTC is Per-event and
  Annual only, uncapped; the spec is GATING-SPEC section 6d, key `btc_format`, min tier `per_event`); Per-event is one event in one format; Annual has full access; "Result listing" is Compulsory /
  Optional / Optional. The tentative 5-day Per-event window is deliberately not on the page. Gating (`Handoffs and Specs/GATING-SPEC.md`, D-G2/D-G3)
  is what will enforce it, and the page says the limits are being switched on step by step. When gating ships, the catalog (`supabase/entitlements.catalog.json`) should become the
  source for this matrix, with a contract test, so the page and the database cannot disagree.
- The table keeps its semantics at 360px: below 760px each row becomes a card (header row hidden, each cell
  labelled by `data-label`), and explicit ARIA roles on the table elements survive the `display` change.
- Billing is manual and organiser accounts are set up by hand (invite-only, no sign-up), so every tier's
  button goes to `/contact/`, not to a checkout or to the console's sign-in. Do not add a purchase form or a
  "Start free" button here until sign-up exists.
- Tier names and prices come from `pricingContent.js`'s `TIERS`; the landing page's pricing section imports
  them, so the two cannot drift. The search-result description in `pricing/index.html` repeats the prices by
  hand (a test checks it).
- Rows only Cup Taster supports (report/CSV, analytics, public results) say "Cup Taster:" in their
  description; BTC's publishing is live display only.
- **The archive rule is stated on every card, in the table and in the FAQ** (owner, 2026-10-17): Community
  the podium is published to the public archive automatically, about 24 hours after the event ends; on
  Per-event and Annual publishing is optional and an unlisted event is still named in the archive (wording
  of 2026-11-02, `design/copy/archive-wording-DRAFT.md` section 3). It is tier policy ahead of the code: the compulsory publish is the archive phase,
  and until then publishing is the organiser's choice on every tier. Privacy and Terms must say Community
  results are public before it is enforced; the approved wording is held in
  `design/copy/archive-rule-wording-HELD.md` and must NOT be applied until the enforcement ships.
- **Branding wording (owner, 2026-10-17):** say "branded", never "fully branded". The offer is logo, accent
  colour, name and banner images, and "Powered by Seduh Score" always stays. Branding is not built, so the
  pricing page marks it Planned; the landing page's "branded" still describes it as a feature of the tier.
- **The landing page's tier prose matches the confirmed tiers (owner approved the rewrite, 2026-10-17):**
  Community "Up to 8 competitors, and one active event at a time" (no BTC, 2026-10-23) with the podium
  published to the archive; Per-event "one event, in the format you choose, branded, with PDF reports"; Annual "every format
  and feature, with no competitor limit". The old claims (no account needed, every live format, persistent
  history across seasons, unbranded) are gone and a test keeps them out. Change this prose and
  `pricingContent.js` together.

## BTC goes live (2026-09-23)

The BTC app-wiring pass (routing all 5 of BTC's organiser screens into `src/main.js`)
made this page's own copy stale in two ways at once: it still called the format "BBTC"
(the design-reference correction described above, itself wrong since the app's own
2026-09-18 rename), and it still listed BTC under the Tour's "next rounds"/the landing
page's dimmed rows as not-yet-live, when the app itself had just made it fully usable.
Fixed together:

- `landingScreen.js`'s format list: BTC's row is now `{ live: true, href:
'/app/#/events' }` (same destination as Cup Taster's row — which format an organiser
  gets from there is a per-event choice, not a per-format URL), renamed from "BBTC," and
  its description rewritten to describe what's actually shipped (round-robin prelims,
  bracket generation, automatic advancement) rather than an aspirational "branded PDF
  reporting" claim BTC doesn't have (only Cup Taster's `reportScreen.js` does). The
  proof section's "N formats live today" stat (removed 2026-10-29: the hero stat strip carries it) and the pricing section's format mention
  both updated to match.
- `tourScreen.js`: BTC moved out of `buildPlannedFormats()`'s "Coming soon" grid into
  its own live-format section (`buildBtc()`), positioned right after Cup Taster's. It
  deliberately has **no photo** — Cup Taster's own section uses a real, genuine event
  photo (Girls Got Drip Vol. 0); BTC has no equivalent yet, and reaching for one of the
  landing page's own atmospheric hero photos (`hero-bracket.jpg` etc., already
  `aria-hidden` there precisely because they're generic, not tied to any real event)
  would have implied it depicts an actual BTC match. `buildBtc()` reuses
  `buildCupTaster()`'s typographic classes (`.tour-cup`/`.tour-copy`/`.tour-note`/
  `.tour-primary-link`) without the `.tour-cup-grid`/`.tour-cup-media` photo column —
  text-first is the honest choice here, not a corner cut. Section numbering shifted
  accordingly (Cup Taster 01, BTC 02, the planned-format map 03, Community 04); the
  planned grid now only lists Throwdown and Liga Seduh.
- `resultsScreen.js`'s `FORMAT_LABELS` map: found and fixed a real bug while touching
  this, not just a naming nit — its key was `bbtc`, which no actual BTC event's
  `format` column has ever matched (every BTC fixture/seed in this codebase uses
  `'btc'`, confirmed against `supabase/tests/012_btc_tables.sql` etc.). A published BTC
  result would have silently fallen through to the generic snake_case-to-title-case
  fallback ("Btc") instead of showing "BTC" on the public Results archive. This bug
  predates 2026-09-23; it was simply never caught because no BTC event has been
  published to the archive yet.

The landing page's two "Take the tour" CTAs point to `/tour/`. Keep that link and the Vite
`tour` input together whenever this entry moves: development finds HTML by path, but the
production build omits it if it is not listed in `vite.config.js`. `hero-cupping-bowls.jpg`
is the only real event photo used by the Tour; its Cup Taster overlay is presentational and
aria-hidden.

## Throwdown goes live on the public pages (2026-11-06)

Throwdown (T-TD.1, 2026-11-03) is the third live format. The landing page (hero stat "3 formats live",
nav indicator, a live Throwdown row), the Tour (`buildThrowdown()`, section 03, text-first and
photo-less like BTC; the planned grid now holds only Liga Seduh, Community is 05), the shared header's
"Live —" indicator, the Pricing FAQ and the About page all say so. Redemption and revival rounds are
NOT built (they are later add-on modules): copy may name them as coming, never as shipped, and a Tour
test keeps them out of the Throwdown description. Throwdown's row carries the same "Basic free" tag as
the other live rows, on the pricing page's rule that it follows Cup Taster's tier limits.

## Public-page prerendering (2026-09-16)

`npm run build` runs Vite first, then `tools/prerender-public-pages.mjs`. It writes the
already-rendered HTML into the production output for the landing page, Tour, Pricing, Community hub,
Timer, Brew Planner and Random Selector (the trust pages are prerendered too). These are the
only routes in scope because their content is stable and public. A new public tool needs an
entry in `ROUTES` there, in `public/sitemap.xml` and in `tests/e2e/smoke.spec.js` (all three
were missing for the Random Selector until 2026-10-14).
The console and Guess the Bean routes remain client-rendered and `noindex`: they are
authenticated, session-specific, or both.

The prerender utility imports each built entry bundle into a lightweight build-time DOM, then
copies the rendered `#app` content into that route's `dist/.../index.html`. It does not add a
runtime server, framework, or browser dependency. Keep its route list and the raw-response
Playwright assertions in `tests/e2e/smoke.spec.js` synchronized whenever a public route is
added or removed.

## Shared public framing (2026-09-16)

`publicHeader.js`/`.css` and `publicFooter.js` are shared components for the Tour and
Community entries. They use the landing page's Petrol framing without importing the landing
screen. The header is sticky and compact: at mobile widths it keeps only the Seduh Score
wordmark and the hamburger control. Do not reintroduce live-format or connection-status
labels there.

The footer follows the landing page's mono rhythm, attribution, companion-page link and BTS
version link. Its links must remain non-underlined. Tour and Community roots use
`overflow-x: clip`, not `hidden`, so the sticky header remains pinned to the viewport.

## Trust pages (2026-09-25)

`about/`, `contact/`, `privacy/`, `terms/` and `neutrality/` are five static entries, all mounted
by `trustMain.js` (which reads its page from `#app`'s `data-page`) and rendered by
`trustScreen.js` from the copy in `trustContent.js`. The wording's source of truth is
`design/copy/*-page-draft.md`, owner-edited; `trustContent.js` is that copy with every review
marker resolved or removed, and `trustScreen.test.js` fails if a `[OWNER TO CONFIRM]`/`[VERIFY]`/
`[TEMPORARY]` note ever reaches a page.

- The contact address is one constant, `CONTACT_EMAIL` in `trustContent.js` (`hello@seduhscore.com`, which forwards
  to the owner's mailbox through Cloudflare Email Routing; it is also the Data Protection Officer's address). Change it there and
  nowhere else (the test asserts no other address appears on any page).
- `publicFooter.js` links all five pages from every public page's footer (a `nav` labelled
  "About and legal"); `currentSlug` marks the page being viewed with `aria-current`.
- Each route is in `vite.config.js`'s inputs, `public/sitemap.xml`, `tools/prerender-public-pages.mjs`
  and `tests/e2e/smoke.spec.js`; a test fails if any of those is missed for a new page.
- The prerender step imports every module script of a page in order and evaluates the entry
  fresh per route (`?route=` query), because the five pages share one entry module.
- Privacy states what the code and schema really do. Change it in the same PR as any change to
  what personal data is held, who can read it, or which analytics run.

## Seduh ID country pages (2026-11-13, T-CTY.3 to T-CTY.5)

`/id/country/` (hub) and `/id/country/<iso2>/` (one country's record at the Barista Team Championship) are one entry:
`id/country/index.html`, `countryMain.js` (reads the page from the path), `countryScreen.js`, `countryFormat.js` (pure
words and order), `country.css`. `tools/countryPagesPlugin.js` copies the BUILT shell to `id/country/<iso2>/index.html`
for every code in the app's country list (static hosting, no Worker) and serves the same paths in dev; a code with no
shell gets Cloudflare's 404. Data is only `public_country_record` and `public_country_index` (`core/countryRecord.js`,
which rebuilds every field), shown as text. **Every historical result says "From the organiser's records"**, and the page
never claims Seduh Score recorded it. The pages are `noindex` and **nothing public links to them**: the owner's
permission covers the Board presentation only. Every entry point (the header "Records" link, a country link on BTC team
rows on the audience phone view and `/results/`, a QR code on the BTC splash and the printed BTC results sheet) reads the
one constant `COUNTRY_PAGES_PUBLIC` in `core/countryPages.js`, false until the owner decides (spec CP4);
`countryPages.test.js` fails if anything else reads it, or if it is true. The pages are not in the prerender list or the
sitemap, on purpose. "Share to story" uses `core/storyCard.js` (reusable; Layer 2 will pass a person spec). Since the V6
look (2026-12-25) they use the shared band (`themedPage`, `buildBandHead`) and follow day and night, the share picture too.

**Night/Day on Seduh ID pages (23 Dec 2026).** The four Seduh ID pages build their root with `idSurface.js` `themedPage` (surface on the root, Night pill in the header via `buildPublicHeader({ surfaceSwitch })`); first visit is night, a saved choice wins. Never hardcode `data-surface='stage'` on these roots again, and use tokens, not `--clr-*`, in their CSS (the header and the Latest unlock card were the two that were not). Since the V6 look every public page follows day and night.

## Seduh ID person pages: how `/id/<handle>/` is served (2026-11-15, Layer 2 task A1)

Handles are claimed after the build, so unlike the country pages there can be no shell per handle. **Decision: a small
edge Worker in front of the assets, for `/id/*` only.** `wrangler.jsonc` has `main: worker/index.js`, an `ASSETS`
binding and `run_worker_first: ["/id/*", "!/id/country", "!/id/country/*"]` (negative patterns win). The Worker
(`worker/index.js`) answers any one-segment path under `/id/` with the built `id/index.html` shell at **200**; anything
else that reaches it goes to the assets untouched. The one path rule is `worker/idRoute.js` (pure, tested), shared with the
Vite dev middleware. Everything outside `/id/` and all of `/id/country/...` never runs Worker code, so those paths
behave exactly as before.

- **Why not the others.** `not_found_handling: "single-page-application"` is one fallback for the WHOLE site: every real
  404 (`/nope/`, a mistyped `/tour`) would become a 200 serving one shell (the landing page, not the person page), which
  hurts search and monitoring and cannot choose a different shell for `/id/`. A query or hash fallback (`/id/?h=` or
  `/id/#handle`) works on plain assets but is not the printed, QR-stable `/id/<handle>` link the spec promises, a hash
  never reaches the server (no per-person link preview later), and it would be a second address to support for ever. It
  stays the fallback if the Worker is ever dropped.
- **No existence leak.** The shell is 200 for a real handle and an unknown one alike, and any length or case. The status
  tells a stranger nothing; what an unknown handle shows is the page's job (it must look like an empty profile). The
  placeholder page makes no data call and shows nothing from the path.
- **Reserved handles.** `country` is the one the edge must not shadow: `/id/country` with no slash is NOT covered by
  `!/id/country/*`, so the Worker sees it and hands it back (the assets redirect it to `/id/country/`). The claimable
  reserved list is the database's (migration), not this file's.
- **Header.** The Worker adds `X-Robots-Tag: noindex, nofollow` to the shell; the shell has the meta tag too.
- **Cost.** A Worker run only for `/id/*` person-page requests (the free plan allows 100,000 a day); static asset
  requests stay free and unmetered.
- **Testing.** `worker/*.test.js` (path rule, the Worker with a fake `ASSETS`, and a pin on `wrangler.jsonc`);
  `tests/e2e/id-routing.spec.js` runs the BUILT site under `wrangler dev` (project `built-worker`, port 8787, override with
  `WORKER_PORT`; run `npm run build` first). `vite preview` cannot run a Worker, so it is not used for this route.
- **Deploy.** Workers Builds runs the build and then `wrangler deploy`, which bundles `worker/index.js` itself: no new
  build step. Unproven until production: the Workers Builds dashboard's deploy command is not in the repo (confirm it is
  `wrangler deploy`), that the deployed edge honours the negative `run_worker_first` patterns exactly as `wrangler dev`
  does, and that `/id/country/...` still serves from assets on the live host.

## The person page itself (2026-11-16, Layer 2 task C1)

`/id/<handle>/` now draws the real page: `profileMain.js` reads the handle from the path (`core/seduhProfile.js`
`handleFromPath`, lower-cased) and `profileScreen.js` asks the ONE door `public_seduh_profile` (`core/seduhProfile.js`
rebuilds every field from known keys; `profileFormat.js` is the pure words, order and totals; `profile.css`). Design basis is
the owner's concept (`design/seduh-id-layer2-concept.html`, local) on the country pages' patterns.

- **States.** Loading; a failed read (alert, "Try again" moves focus to the h1); `has_profile: false` is the SAME "No Seduh ID here"
  page for every non-page and never echoes the handle (a test fails if two non-page handles differ); a claimed page whose parts are
  all hidden shows the handle and "keeps their Seduh ID private"; a claimed person with no results shows "No results on Seduh Score yet.";
  otherwise the full page. Sections with no data (stats, best result, knockout, works with) are hidden, never empty.
- **The record is one list.** `normaliseProfile` folds `recorded_results`, `organiser_records`, `self_reported` and `judging_roles`
  into entries `{ kind, provenance, year, date, title, placing, ... }`; the screen never branches on which list a row came from, so
  a seam that starts returning rows needs only its row shape pinned in `seduhProfile.js` (two are pinned since D-b; `judging_roles` is still PROVISIONAL). Provenance is forced by seam (a `self_reported` row can never claim to be recorded). Filter buttons (kinds
  present only, hidden when one), year groups (`<details>`, newest open), a polite status line. **Totals count everything and the best-result card
  prefers a verified result and says which** (changed in D-b; see below), so a person cannot silently raise a verified number.
- **Seams, marked in the code.** C2 photo (`photo_url` is ignored; the avatar is initials), C5 links
  into profiles (none: opponents are plain text). The country chip is plain text unless `buildCountryChip` is enabled, which
  reads `COUNTRY_PAGES_PUBLIC`; this page does not import the switch itself.
- **Tests.** Unit (`seduhProfile`, `profileFormat`, `profileScreen` incl. a 60-entry mixed fixture) and Playwright
  `seduh-profile-page-live.spec.js` (project `dev-identity`: a seeded claimed person at 360px, the empty record, an unknown handle).
  `id-routing.spec.js` now allows the one door call.

## The claim page: `/id/claim/#<token>` (2026-11-16, Layer 2 task B3b)

Where a person claims a Seduh ID with the link an organiser sent (`id/claim/index.html`, `claimMain.js`, `claimScreen.js`,
`claimFlow.js` pure words and checks, `claimApi.js` the calls, `claimClient.js` its own Supabase client, `claim.css`). The
contract and the rules (token in the fragment and out of the address bar, a separate competitor session, every refusal a
hint in words, 360px first) are in `CONVENTIONS.md`, "Seduh ID claim". Three things specific to this folder:

- **`claim` is not a handle.** The database reserves it, `worker/idRoute.js` keeps it out of the person-page shell, and the Worker
  answers `/id/claim` and `/id/claim/` from the built page (noindex, no referrer, no cache). `/id/country/...` and
  `/id/<handle>/` are untouched; `tests/e2e/seduh-claim-ui-live.spec.js` and `id-routing.spec.js` pin both.
- **Form controls are styled here.** `components.css` is not linked on public pages, so `claim.css` styles its inputs from
  tokens (44px, `--field-edge`), and the hero, `panel` and `action` classes are the shared primitives.
- **Privacy and Terms were changed in the same release** (`trustContent.js`, "Claiming your Seduh ID", "Closing your Seduh ID
  after you have claimed it", Terms "Seduh ID"). Closing and deleting the sign-in are still "on request" on the Privacy page: change those sentences when close arrives, not before. (The settings screen arrived with D-b, below, and the "coming soon" sentence was replaced then.)

## My Seduh ID, and the person page's final record rendering (2026-11-17, Layer 2 task D-b)

**`/id/me/`** (`id/me/index.html`, `meMain.js`, `meScreen.js`, `meFlow.js` pure words, limits, settings and the record's shape, `meApi.js` the calls, `me.css`; it also links `claim.css` for form controls and `profile.css` for year groups). A person who has claimed signs in again with an emailed code and manages their own record: **My record** (entries by year, add, edit, delete), **My teams** (the `seduh_team_options` picker, BN by default, add with a role, remove) and **Privacy** (every `seduh_set_my_settings` key in plain words, each saved the moment it changes, a failed save puts the control back). The contract it calls is in `CONVENTIONS.md`, "Seduh ID: a person's own record". Rules that hold:

- **Session.** It uses the competitor client (`claimClient.js`: own storage key, `sessionStorage`), never the organiser's or the admin's (`meApi.test.js` fails if `meApi`, `meMain` or `meScreen` import anything else). The doors take no uuid: the database finds the person from the JWT.
- **Sign-in never says whether an email has a Seduh ID.** `signInWithOtp({ shouldCreateUser: false })`; a refusal for an address with no login is shown as the same "If that email has a Seduh ID, we sent a code" as a success. Only "could not reach us" differs. A rate limit is NOT shown (GoTrue limits one address, so a 429 would appear for a known address only; the earlier code is still valid), and a 1.5 s minimum answer time keeps the call from being the quicker oracle. A login with no account is told so only AFTER a correct code (`no_account`), which only the mailbox owner can reach.
- **Every refusal is a hint turned into words** (`meFlow.js` `TEXT`, the D-a hints included; they stay listed as "not for the console" in `src/admin/adminErrors.test.js`, which is the admin console's own list). The form checks the same limits first (`validateEntryForm`), and the database still decides.
- **Delete and Remove ask inside the page** ("Yes, delete it" / "Keep it"), never a browser dialog. Writes reload the record from the door afterwards, so the page never shows a state the database does not hold. One persistent live region (`#me-status`) announces every save and failure.
- **Routing.** `me` is a reserved handle; `worker/idRoute.js` (`isMePath`, `meShellFor`) and `worker/index.js` serve `/id/me` and `/id/me/` from the built page with `X-Robots-Tag: noindex`, `Referrer-Policy: no-referrer` and `Cache-Control: no-store`, like the claim page. `/id/<handle>/`, `/id/claim/`, `/id/country/*` and the `/id/firdaus` 301 are untouched (`id-routing.spec.js` pins them).
- **Nothing public links to it yet** (discovery is C5). Not built, on purpose: an "Edit your Seduh ID" link on the person page for the signed-in owner (it would put a session check on every profile view), C2 photo, C3 story card, "This isn't mine".
- **Tests.** Unit (`meFlow`, `meApi`, `meScreen`) and Playwright `seduh-my-seduh-id-live.spec.js` (project `dev-identity`: sign in by Mailpit code, add, edit and delete an entry, link and unlink a team, toggle settings, and the public page follows each change). `ME_SHOTS=<dir>` saves 360px and desktop screenshots.

**The person page's record (same task).** `core/seduhProfile.js` pins the two shapes (a `self_reported` entry; a team link in `organiser_records`) and keeps `judging_roles` provisional. A team link is titled by `competition_name`, grouped by `edition_year`, shows the team with its country, the role, and the result in words (a placing as "4th place", else the stage: "Quarter-final", "Preliminaries"; a champion or finalist with no number counts as 1st or 2nd), and carries **two labels**: "Team result from the organiser's records" and "Membership self-reported" or "Membership confirmed". The stats row **counts everything** by kind plus podiums and says that self-reported entries are included; the best-result card takes the first of three tiers with a placed result (lowest placing, newest on a tie): (1) **verified** = recorded by Seduh Score, or a team result whose membership is **confirmed** (owner decision 2026-11-17), headed "Best verified result"; (2) a team result with a self-reported membership; (3) the person's own entries; tiers 2 and 3 are headed just "Best result", and the card always shows the entry's own labels. The owner's card is tier 2 (4th, ASEAN BTC 2024). Years stay in ONE column at every width (newest open); an entry without a placing shows its kind as a small label at the start of its meta line, and the place cell holds only a real placing. The country on a team row links to its page only while `COUNTRY_PAGES_PUBLIC` is true. The page now uses the country pages' 1160px width, with the summary beside the best-result card from 900px.

## The profile photo (2026-11-17, Layer 2 task C2)

The person page draws the photo in the avatar circle (`profileScreen.js`, `avatar()`; alt "Photo of <name>"), with the initials as the fallback for no photo, a failed load, or a hidden name, plus a "Report this photo" mailto (handle in the subject, the address also as text; shown only while a photo is). My Seduh ID has a fourth tab, **Photo** (`photoPipeline.js` does the crop, 512 x 512 resize, re-encode and 200 KB loop; `meApi.setPhoto` and `removePhoto` upload with the competitor client). The contract and the Storage rules are in `CONVENTIONS.md`, "Seduh ID: the profile photo". The `hidden` attribute is re-asserted in `me.css` (`.me-photo [hidden]`) because `.action` sets `display`. **Privacy changed in the same release** (`trustContent.js`, "A profile photo, if you add one").

## The results story card (2026-11-27, 4.32.0)

The Latest result card on `/results/` has a Share button (`resultsShare.js`, the person card's dialog and gesture rules without the style toggle). `resultsStory.js` is the pure content, from the published payload only (`venueLine` says the venue and city once; no winner means no card); drawing is `core/resultsStoryCard.js`. Paper look, grid backdrop, no QR, square corners (owner's choice from three mockups). Its dialog CSS is a copy of the `profile-share-*` rules in `results.css` because the Results page does not load `profile.css`. Not built: Share on archive rows or the printed sheet.

## The person story card (2026-11-17, Layer 2 task C3)

`profileShare.js` is the hero's Share button: it opens a native `<dialog>` (added to the page on the first tap, so the page itself holds only the button) with the card drawn as a preview, the two styles ("Whole record", "Latest result"; toggle buttons with `aria-pressed`), a polite status line, Share picture and Close. `profileStory.js` is the pure content of the card (highlights only, provenance words, no card without a public name); drawing is `core/storyCard.js`. The contract is in `CONVENTIONS.md`, "Seduh ID: the person story card". Not built: a link-preview image for WhatsApp (a Worker, spec section 7 "Later").

## Results sheet (2026-10-06)

`/results/?sheet=<event id>` (same HTML entry, `resultsMain.js` picks it by query string — so no new
`vite.config.js` input, sitemap line, prerender route or smoke assertion) is a printable, paper-style
page for one published event, built by `resultsSheet.js` and styled at the end of `results.css`. It
reads **only** the published `public_results` row (never live tables), so it is sanitised by
construction: every field is rebuilt from known keys and type-checked, text goes in via `textContent`,
and nothing outside the fixed public fields (no phone, email, set-by-set marks) can reach it.

- It asks for ONE event's row by id (`findPublishedResultForEvent`), not the whole archive (T-TEN.D3), and
  its meta line says "Organised by <name>" from the `org_name` the database stamps into every published
  payload (rows published before that have none and show nothing). The archive page shows the same name
  on the latest result and under each event; both go through `publishedOrgName` (core/publicResults.js).
- What it prints depends on the organiser's choice at publish time (the report screen's "What to
  publish" radios): the **full standings** (the default since T-ID2.B2) or the **podium** — the payload carries
  `standings` only in the first case (`src/formats/cup-taster/resultsPublishing.js`).
- "Save as PDF" is the browser's own print dialog (no PDF library — same stance as the organiser's
  report). The sheet is a white page with its own ink colours on purpose: the surrounding page is the
  dark stage surface, and a printed copy must not depend on background printing.
- Its screen-reader-only text sits inside a table scroll region that is `position: relative`. Without
  that, the absolutely-positioned `.sr-only` spans escape the region's clipping and widen the whole
  page on a phone (found while building it).
- Who is listed: the podium is the top three by the placing the stage resolution decided; the
  full standings leave out anyone with no scores and any competitor who withdrew (never the podium),
  and never renumber — a tie reads 2nd, 2nd, 4th on the podium and in the standings alike.
- The sheet's ink colours (`#111`, `#4a4a4a`, `#b5b5b5`, `#fff`, set as `--sheet-*` in `results.css`) are a
  deliberate exception to "every colour is a token": it is a paper page whose colours must not
  depend on the console's light/dark surfaces or on background printing.
- Changing what is public changes the Privacy page: `trustContent.js` and
  `design/copy/privacy-page-draft.md` (the owner-edited source) were updated in the same PR, as the
  Trust-pages section above requires.

## Routing note

The console's hash router (`src/core/router.js`) only ever reads `location.hash` — it
has no opinion about what path its own HTML is served from. Moving it from `/` to
`/app/` (2026-09-07, to make room for this page at root) needed zero changes to any
router or screen code; only two Playwright specs that `page.goto('/')`-and-expected-
the-console needed their target updated to `/app/` (`tests/e2e/smoke.spec.js`,
`tests/e2e/organiser-flow.spec.js`). If a third HTML entry ever gets added, check
`vite.config.js`'s `build.rollupOptions.input` — Vite's dev server serves any `.html`
file by filesystem path automatically, but the production build only bundles entries
listed there.

## Known placeholders

**Route status update (2026-09-16):** The two landing-page “Take the tour” calls are now
real links to `/tour/`; Community Tools links to `/community/`; and Cup Taster links to
`/app/#/events`. The remaining Start free and Org login destinations are still placeholders.

**Update (2026-09-24, site critique pass):** "Start free" now points to `/app/#/events` and
"Org login" to `/app/` — there is still no separate sign-up flow (`loginScreen.js` is
sign-in only; D14's real access control is still a stub), so both land in the console.
**Update (2026-12-15, 5.8.x):** the organiser call to action is now "Request access" to `/start/` everywhere (hero, closing band, both nav buttons, every public footer; `REQUEST_ACCESS_HREF` in `publicHeader.js`). "Start free — no account" was dropped: organisations are invite-only and `/app/#/events` only signs people in. The per-format rows still open `/app/#/events` for people who already have a login. The nav button is the same small shared `.public-header-action` on the landing page and every other header (`navCta()` in `landingScreen.js`); only the big hero and band buttons take `.btn-bevel`.
**Superseded 2026-11-14 (the Start free part is now replaced, above):** every public header, the landing page's own nav included, now reads one list (`publicNavItems()` in `publicHeader.js`): "Formats" goes to `/tour/`, "Pricing" to `/pricing/`, "Org login" to `/app/`, "Start free" to `/app/#/events` (the shared header used to send the last two to `/#`). The landing page's `#formats` / `#pricing` sections stay as previews, reached by scrolling;
"Timer" is a real link (`/tools/timer/`). Cup Taster's and BTC's own "Open X →" links (2026-09-23: BTC's row
went live alongside Cup Taster's, once the app itself routed all 5 of BTC's screens —
see "BTC goes live" above) both point at the same real authenticated-app destination
(`/app/#/events`) — an organiser picks the format per event once signed in, not via a
per-format URL. `/results/` is linked from the public header and the homepage nav as of
2026-10-05 (the 2026-09-17 plan was to link it once a real event was published — Grey Matter
Cup Taster Competition 2026 was, that day); it is still `noindex`, out of the prerender route
list and out of `public/sitemap.xml`, which is a separate decision. Wire the rest up as their
destinations get built, not before — and don't
add a nav item or copy claiming a capability (an event archive, an org directory,
anything) that isn't real product scope yet; check `ROADMAP.md` before adding a new
claim to this page.

## Share previews (2026-11-19, 4.21.1)

A public page that sets `og:title` also sets an `og:image` on `https://www.seduhscore.com/`, with `og:image:width`/`height`
(together or not at all, and matching the file) and `twitter:image`. Without one, WhatsApp and others upscale the 32x32
favicon into a blotchy thumbnail (the Random Selector report). Use `public/share-seduh.jpg` (1200x630, the V6 band) unless the page has
its own image. `src/marketing/shareImages.test.js` enforces this for every such page, so a new public page fails CI until
it has the tags. The root `apple-touch-icon.png` (180x180) is linked by the tool and Community pages.

## Assets

`public/marketing/` holds this page's own photos. `hero-tablet.jpg`,
`hero-projector.jpg`, `hero-bracket.jpg` (the hero slideshow) and `cta-pour.jpg` (the CTA
band) came with the design handoff and are explicitly flagged there as
placeholder/reference-quality photography — confirm with whoever owns the handoff whether
these are final or need reshoots before this page is treated as done.
`hero-event-floor.jpg` and `hero-event-cupper.jpg` (2026-10-10) replaced the handoff's
placeholder `petrol-hero-cupping-bowls.jpg` in the slideshow: real photos from the Grey Matter
Cup Taster Competition 2026, supplied by the owner. They stay `aria-hidden` (scenery, not
claimed as a specific event) and `HERO_PHOTOS` gives each a `position` (CSS `object-position`)
so the wide banner crop keeps the subject — the portrait one is only 870px wide, so it softens
a little on a large desktop. Real people are identifiable in them, so check the Privacy page's
photo wording if more event photos go on public pages. `hero-cupping-bowls.jpg` (no `petrol-` prefix) is the real, pre-existing
event photo from Kinetic's own proof section (Girls Got Drip Vol. 0) — kept under its
original filename and reused for the proof section here specifically because it's
genuine, unlike the handoff's own placeholder photo of the same subject.

## Behind the Seduh (`/bts/`)

`bts/index.html` (static, readable without script) with `src/marketing/bts.js` as the reader and `bts.css` on the
Petrol V2 tokens. It tells the version history, so **any question about versions or place names goes to
[`docs/versioning.md`](../../docs/versioning.md)** first, which also lists what to change on the page when the place
moves. `btsPage.test.js` fails when the page's current place or major version disagrees with `src/core/version.js`.
How to add a chapter is in the comment at the top of `bts/index.html`. V6 look: `btsFrame.js` puts the shared header and
arches in the static green band and draws the first live run from the figures on the page (gold is the champion only);
the page follows day and night. The words belong to the page's own thread: a restyle never edits them.
**Two tabs, Score and Sessions (2026-12-29).** `btsProducts.js` (mounted in `btsMain.js`) turns the static page's two
`data-bts-product` panels into a `core/tablist.js` tab row, swaps the hero scoreboard with it, and opens Sessions from
`#sessions`. Without script the page reads Score then Sessions, stacked. The Sessions panel says Not live yet until a
Sessions version ships (`btsProducts.test.js` holds that); its codename rule is in `docs/versioning.md`.

**Courses and certificates (T-ID2.C6a/C6b, 4.19.0).** The person page draws a "Courses and certificates" sub-section INSIDE the Record section (`profileScreen.js` `coursesBlock`; own count, expired rows muted, every row labelled self-reported); `core/seduhProfile.js` `courseEntry` / `cardCourse` rebuild the door's `courses` list, separate from `entries` so no stat counts them. My Seduh ID has a "Courses" tab (`meScreen.js` `coursesPanel`, `meFlow.js` `validateCourseForm`) and `vis_courses` in `SETTINGS`. The story card's "Certified: ..." line is `profileStory.js` `certifiedLine`, drawn in the card's existing `tagline` slot. See CONVENTIONS.md, "Seduh ID: courses and certificates".

**The shared page frame (V6 look, 2026-12-24).** Every public sub page opens with `buildPageBand()` (`pageBand.js`): header, h1, one
line, and the page's own first content as `children`. Its HTML entry must link `theme-init.js`, `consoleSurface.css` and
`pageBand.css` (a test checks). The band also asks once whether Seduh ID search is open; the build-time prerender never asks.
Seduh ID pages use `themedPage` (`idSurface.js`) instead, because they open in night mode by the owner's rule.
