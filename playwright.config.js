import { defineConfig } from '@playwright/test';

// Two servers, two projects — not one. `npm run build` only outputs
// index.html (confirmed directly: `dist/` has no `.preview.html` files);
// the format demo harnesses (timingScreen.preview.html and friends) are
// dev-server-only by design, per every one of their own header comments
// ("not part of the shipped module graph"). smoke.spec.js keeps testing
// the real production build unchanged; cross-surface-countdown.spec.js
// needs the dev server instead, since it drives those harnesses directly.
//
// `webServer` only exists as a TOP-LEVEL config field in this Playwright
// version (confirmed against node_modules/playwright/types/test.d.ts —
// the per-project `Project` type has no `webServer` field at all; only the
// internal, Playwright-populated `FullProject` result type does). A
// per-project `webServer` entry is silently ignored, not an error — found
// the hard way: both projects broke (neither server started) when this was
// first tried. So both servers DO start for either project, even though
// 'dev-harnesses' never touches port 4173 — an incidental coupling, not a
// real dependency, but not avoidable at this Playwright version.
// Port for `wrangler dev` (id-routing.spec.js). Overridable so a stale server from another checkout on 8787 can be avoided.
const WORKER_PORT = Number(process.env.WORKER_PORT ?? 8787);

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  reporter: 'list',
  // A desktop-width default, above the organiser menu's 1024px rail
  // cut-over (appShell.css): Playwright's own 1280x720 default would put the
  // nav links behind the hamburger and break every test that clicks one.
  // organiser-flow.spec.js's header test sets its own widths on both sides.
  use: { viewport: { width: 1440, height: 900 } },
  webServer: [
    {
      command: 'npm run preview',
      port: 4173,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'npm run dev',
      port: 5273,
      // The registration form needs a Turnstile site key at build time or it fails closed (registration-screens.spec.js).
      env: { VITE_TURNSTILE_SITE_KEY: 'e2e-site-key' },
      reuseExistingServer: !process.env.CI,
    },
    {
      // The real edge Worker in front of dist/ (wrangler.jsonc), for id-routing.spec.js. Run `npm run build` first.
      command: `npx wrangler dev --port ${WORKER_PORT} --ip 127.0.0.1`,
      port: WORKER_PORT,
      // Never reuse: a wrangler dev left by another checkout would be tested instead of this build (see WORKER_PORT).
      reuseExistingServer: false,
    },
  ],
  projects: [
    {
      // id-routing.spec.js: Seduh ID person-page routing against the built site under `wrangler dev` (port 8787).
      name: 'built-worker',
      testMatch: /id-routing\.spec\.js/,
      use: { baseURL: `http://127.0.0.1:${WORKER_PORT}` },
    },
    {
      name: 'built-app',
      testMatch: /smoke\.spec\.js/,
      use: { baseURL: 'http://127.0.0.1:4173' },
    },
    {
      name: 'dev-harnesses',
      testMatch: /(cross-surface-countdown|sessions-screens)\.spec\.js/,
      use: { baseURL: 'http://127.0.0.1:5273' },
    },
    {
      // organiser-flow.spec.js (2026-08-29 app-wiring pass) — the real
      // app (main.js/index.html), not a demo harness, so it shares
      // 'dev-harnesses' own dev-server baseURL rather than 'built-app''s
      // preview server. Needs a real local Supabase stack + supabase/
      // seed.sql's fixed org/login to be running alongside it (see
      // ci.yml's 'playwright' job); a plain local dev machine already has
      // both if `supabase start` has been run.
      //
      // `dependencies: ['dev-harnesses']` — found running the full suite:
      // fullyParallel means every project runs concurrently by default,
      // and cross-surface-countdown.spec.js's own ~25s real-time test
      // (three browser contexts) contending with this project's real
      // Supabase Realtime connection on the SAME shared dev server made
      // organiser-flow.spec.js's own live-route assertions intermittently
      // miss their timeout — real resource contention, not an app bug
      // (each project passes reliably alone). Since both projects share
      // the one dev server AND the one local Supabase stack, running them
      // sequentially is the actual fix, not a longer timeout that would
      // just move the flake threshold.
      name: 'dev-app',
      testMatch: /organiser-flow\.spec\.js/,
      dependencies: ['dev-harnesses'],
      use: { baseURL: 'http://127.0.0.1:5273' },
    },
    {
      // audience-isolation.spec.js (T-TEN.D5): anonymous audiences of TWO organisations against the same real
      // local stack and dev server, so it runs after 'dev-app' for the same shared-backend reason (its own
      // organisations and live sessions are created and removed by the spec, but one organiser's live session
      // per organisation is all it needs, and a concurrent organiser-flow run would only add Realtime load).
      name: 'dev-audience',
      testMatch: /audience-isolation\.spec\.js/,
      dependencies: ['dev-app'],
      use: { baseURL: 'http://127.0.0.1:5273' },
    },
    {
      // organiser-tenancy.spec.js (T-TEN.E2): the organiser console with two REAL organisations and real people in
      // them (organiser-flow.spec.js fakes the second organisation's answer). Same shared stack, so it runs last.
      name: 'dev-tenancy',
      testMatch: /organiser-tenancy\.spec\.js/,
      dependencies: ['dev-audience'],
      use: { baseURL: 'http://127.0.0.1:5273' },
    },
    {
      // Puts btc_format back off if an earlier run was killed with it on (see gating-reset.setup.js). Before dev-admin.
      name: 'gating-reset',
      testMatch: /gating-reset\.setup\.js/,
      dependencies: ['dev-tenancy'],
    },
    {
      // admin-console.spec.js (T-ADM.D1): the platform operator's console at /admin/ with a real platform admin
      // (made by SQL, support/admins.js), real TOTP enrolment and challenge, and the database gate. Last, for the
      // same shared-backend reason as the projects above; it also needs the local stack's TOTP switched on
      // (supabase/config.toml [auth.mfa.totp]).
      name: 'dev-admin',
      testMatch: /admin-console.*\.spec\.js/,
      dependencies: ['dev-tenancy', 'gating-reset'],
      use: { baseURL: 'http://127.0.0.1:5273' },
    },
    {
      // password-recovery.spec.js (D-PW1): the organiser's forgot-password flow through the local stack's mail
      // catcher (Mailpit, port 54424, `[local_smtp]` in supabase/config.toml, which `supabase start` brings up
      // by default). Run it alone with `npx playwright test --project=dev-recovery`. Last, for the same
      // shared-backend reason as the projects above.
      name: 'dev-recovery',
      testMatch: /password-recovery\.spec\.js/,
      dependencies: ['dev-admin'],
      use: { baseURL: 'http://127.0.0.1:5273' },
    },
    {
      // btc-entitlement.spec.js (T-GATE, the first-flip fixture): btc_format switched on locally through the audited
      // admin key switch with a real platform-admin session (support/grants.js). While the key is on, a BTC go-live for
      // an organisation without a plan is refused, so this runs last and alone; the spec puts the key back off.
      name: 'dev-gating',
      testMatch: /btc-entitlement\.spec\.js/,
      dependencies: ['dev-recovery'],
      use: { baseURL: 'http://127.0.0.1:5273' },
    },
    {
      // identity-link-live.spec.js (T-ID.B2), seduh-feed-live.spec.js (T-ID.D1) and affiliations-live.spec.js (T-ID.C2) call the real local PostgREST
      // with real JWTs and no browser; seduh-claim-live.spec.js (T-ID2.B3a) is the claim flow over HTTP with the Edge Function and the mail catcher; seduh-claim-ui-live.spec.js (T-ID2.B3b) is the same flow through the real screens at 360px; people-screen-live.spec.js (T-ID.C2) drives the People screen and the
      // roster in a browser on the dev server. Last, for the same shared-backend reason; each creates its own
      // organisations and identities.
      name: 'dev-identity',
      testMatch:
        /(identity-link-live|seduh-feed-live|affiliations-live|affiliations-id-oracle-live|people-screen-live|seduh-claim-live|seduh-claim-ui-live|seduh-profile-page-live|seduh-my-record-live|seduh-my-seduh-id-live|branding-screen-live|event-banners-live|event-banners-splash-live|seduh-photo-live|seduh-discovery-live|seduh-courses-live|seduh-not-mine-live|seduh-join-ui-live)\.spec\.js/,
      dependencies: ['dev-gating'],
      use: { baseURL: 'http://127.0.0.1:5273' },
    },
    {
      // archive-pipeline-live.spec.js (T-ARC.5): the archive pipeline over the real local PostgREST with real sign-ins and
      // no browser. results_archive_optional is switched ON locally (the pipeline is dark otherwise) through the audited
      // admin key switch and put back OFF afterwards, so it runs last and alone, like 'dev-gating'.
      name: 'dev-archive',
      testMatch: /archive-pipeline-live\.spec\.js/,
      dependencies: ['dev-identity'],
      use: { baseURL: 'http://127.0.0.1:5273' },
    },
    {
      // archive-panel-live.spec.js (T-ARC.5 phase 2): the organiser's archive panel in a real browser at 360px. Switches the
      // same global key on as 'dev-archive' and back off, so it runs after it, alone.
      name: 'dev-archive-ui',
      testMatch: /archive-panel-live\.spec\.js/,
      dependencies: ['dev-archive'],
      use: { baseURL: 'http://127.0.0.1:5273' },
    },
    {
      // throwdown-event.spec.js (T-TD.1): a full 8-competitor Throwdown test event, console plus a projector and a phone,
      // against the real local stack. Last, for the same shared-backend reason as the projects above.
      name: 'dev-throwdown',
      testMatch:
        /(throwdown-(event|scoresheet|redemption)|liga-event|registration-screens|registration-20-teams|billing)\.spec\.js/,
      dependencies: ['dev-archive-ui'],
      use: { baseURL: 'http://127.0.0.1:5273' },
    },
  ],
});
