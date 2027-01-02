import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vitest/config';
import { countryPagesPlugin } from './tools/countryPagesPlugin.js';
import { aliasRedirectFor, claimShellFor, meShellFor, profileShellFor } from './worker/idRoute.js';

// Single config file for both Vite (dev/build) and Vitest (test) — vitest/config
// re-exports Vite's defineConfig with the `test` key merged in. Importing
// `defineConfig` from `vite` instead silently drops the whole `test` block
// (handoff §10).
export default defineConfig({
  // Writes id/country/<iso2>/index.html for every ISO code after the build, and serves them in dev (T-CTY.3).
  plugins: [
    countryPagesPlugin(),
    {
      // Dev only: serve the person-page shell for /id/<handle>/ the way worker/index.js does in production. (vite preview
      // does not run the Worker; the built-app check for this route runs against `wrangler dev`.)
      name: 'seduh-profile-pages-dev',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const [path, ...rest] = (req.url ?? '').split('?');
          const alias =
            req.method === 'GET' || req.method === 'HEAD' ? aliasRedirectFor(path) : null;
          if (alias) {
            res.statusCode = 301;
            res.setHeader('Location', rest.length ? `${alias}?${rest.join('?')}` : alias);
            res.end();
            return;
          }
          const shell = claimShellFor(path) ?? meShellFor(path) ?? profileShellFor(path);
          if (shell) req.url = shell;
          next();
        });
      },
    },
  ],
  build: {
    rollupOptions: {
      // Eighteen HTML entries: the marketing landing page at root (index.html),
      // the console SPA at /app/ (app/index.html — moved out of root
      // 2026-09-07 so the bare domain serves the landing page instead of
      // booting straight into the console), the standalone Timer tool at
      // /tools/timer/ (2026-09-12 — a free community tool, not wired into
      // any event/heat, same "new territory outside the core/formats
      // boundary" precedent as src/marketing/ — see src/tools/CLAUDE.md),
      // Guess the Bean's own organiser entry at /guess-the-bean/ (2026-09-14
      // — a THIRD kind of outside-the-boundary surface: unlike Timer, it has
      // real auth+Supabase, so it lives in src/community/, not src/tools/ —
      // see src/community/guess-the-bean/CLAUDE.md), its PARTICIPANT
      // entry at /guess-the-bean/play/ (2026-09-15, Phase 4 — a separate,
      // unauthenticated page, not a route within the organiser page), and a
      // /community/ hub (2026-09-14, built 2026-09-15) — the landing page's
      // old "Timer" nav link points here instead of straight to /tools/timer/.
      // It is a public link-out shelf for Timer, Guess the Bean, and future
      // community resources; it deliberately imports neither tool itself.
      // Vite's dev
      // server serves all seven by filesystem path with no config needed;
      // only the production build needs to be told about entries beyond the
      // first, or `vite build` silently drops them from dist/.
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        app: fileURLToPath(new URL('./app/index.html', import.meta.url)),
        toolsTimer: fileURLToPath(new URL('./tools/timer/index.html', import.meta.url)),
        // /tools/brew-planner/ (2026-09-29) — the free Brew Planner wizard and cheat sheet, a
        // second src/tools/ surface with no auth or Supabase.
        toolsBrewPlanner: fileURLToPath(
          new URL('./tools/brew-planner/index.html', import.meta.url),
        ),
        toolsRandomSelector: fileURLToPath(
          new URL('./tools/random-selector/index.html', import.meta.url),
        ),
        toolsThrowdownPlanner: fileURLToPath(
          new URL('./tools/throwdown-planner/index.html', import.meta.url),
        ),
        guessTheBean: fileURLToPath(new URL('./guess-the-bean/index.html', import.meta.url)),
        guessTheBeanPlay: fileURLToPath(
          new URL('./guess-the-bean/play/index.html', import.meta.url),
        ),
        guessTheBeanDisplay: fileURLToPath(
          new URL('./guess-the-bean/display/index.html', import.meta.url),
        ),
        community: fileURLToPath(new URL('./community/index.html', import.meta.url)),
        tour: fileURLToPath(new URL('./tour/index.html', import.meta.url)),
        // /bts/ (Behind the Seduh): moved from public/bts/ to a real entry on 2026-11-09 so it links the Petrol V2
        // token files instead of carrying copies. Static HTML; src/marketing/btsMain.js adds the reader.
        bts: fileURLToPath(new URL('./bts/index.html', import.meta.url)),
        start: fileURLToPath(new URL('./start/index.html', import.meta.url)),
        // /judge/ (multi-device judging): a judge's phone, opened from the personal QR link. Noindexed, no app rail.
        judge: fileURLToPath(new URL('./judge/index.html', import.meta.url)),
        pricing: fileURLToPath(new URL('./pricing/index.html', import.meta.url)),
        // /sessions-preview/ (2026-12-29): tap-through preview of Seduh Sessions on sample data. noindex, no auth, no Supabase.
        // /sessions/ (2 Jan 2027): the Seduh Sessions landing page; noindex and linked from nowhere on the site yet.
        // /sessions-landing/ (its old draft address) only redirects here.
        sessions: fileURLToPath(new URL('./sessions/index.html', import.meta.url)),
        sessionsLanding: fileURLToPath(new URL('./sessions-landing/index.html', import.meta.url)),
        sessionsPreview: fileURLToPath(new URL('./sessions-preview/index.html', import.meta.url)),
        sessionsLive: fileURLToPath(new URL('./sessions-live/index.html', import.meta.url)),
        // /results/ (2026-09-17) — the public results archive. Reads real
        // data via core/publicResults.js (an organiser publishes via
        // src/formats/cup-taster/reportScreen.js's "Public results" card).
        // Deliberately unlinked from nav/the landing page and noindexed until
        // a real event's worth of published content exists — see
        // src/marketing/CLAUDE.md and resultsScreen.js's own header comment.
        results: fileURLToPath(new URL('./results/index.html', import.meta.url)),
        // Public trust pages (2026-09-25): static prose, one entry each, all mounted by
        // src/marketing/trustMain.js from their own data-page attribute.
        about: fileURLToPath(new URL('./about/index.html', import.meta.url)),
        contact: fileURLToPath(new URL('./contact/index.html', import.meta.url)),
        privacy: fileURLToPath(new URL('./privacy/index.html', import.meta.url)),
        terms: fileURLToPath(new URL('./terms/index.html', import.meta.url)),
        neutrality: fileURLToPath(new URL('./neutrality/index.html', import.meta.url)),
        // /admin/ (T-ADM.D1): the platform operator's console. Unlinked, noindex, its own Supabase client — see
        // src/admin/CLAUDE.md.
        admin: fileURLToPath(new URL('./admin/index.html', import.meta.url)),
        // /id/country/ (T-CTY.3): the Seduh ID country pages. One shell; the build copies it to id/country/<iso2>/ for
        // every ISO code (tools/countryPagesPlugin.js). noindex and unlinked until the owner decides (spec CP4).
        idCountry: fileURLToPath(new URL('./id/country/index.html', import.meta.url)),
        // /id/<handle>/ (Layer 2 routing): the person-page shell, served for any handle by the edge Worker (worker/index.js).
        idProfile: fileURLToPath(new URL('./id/index.html', import.meta.url)),
        // /id/claim/ (T-ID2.B3b): where a person claims their Seduh ID; the token is in the URL fragment. noindex.
        idClaim: fileURLToPath(new URL('./id/claim/index.html', import.meta.url)),
        // /id/me/ (T-ID2.D-b): My Seduh ID, a signed-in person's own record and privacy. noindex, linked from nowhere yet.
        idMe: fileURLToPath(new URL('./id/me/index.html', import.meta.url)),
      },
    },
  },
  server: {
    // Bind explicitly to IPv4 loopback — on Windows, Vite's default host
    // resolves to the IPv6 loopback first, which some local tooling can't
    // reach at 127.0.0.1.
    host: '127.0.0.1',
    // Pinned off Vite's own default (5173), +100 — same offset convention
    // supabase/config.toml already uses for this project's whole local
    // stack, for the same reason: this machine also runs the sibling
    // Kira-Kira repo's own dev server, which defaults to 5173 unedited.
    // Negotiated directly with that project (2026-09-04) rather than
    // guessed — see .claude/launch.json's own `autoPort: true` as the
    // belt-and-suspenders fallback if a third project ever lands on this
    // exact port too.
    port: 5273,
  },
  preview: {
    // Same reasoning as `server.host` above — Playwright's webServer
    // readiness check hits 127.0.0.1 specifically.
    host: '127.0.0.1',
  },
  test: {
    environment: 'jsdom',
    include: [
      'src/**/*.test.js',
      'supabase/functions/**/*.test.js',
      // Reads the migration files themselves (explicit table grants).
      'supabase/*.test.js',
      'eslint-rules/**/*.test.js',
      // Build-output checks (tools/check-admin-bundle-leak.mjs): the scripts' own tests.
      'tools/*.test.js',
      // The edge Worker and its path rule.
      'worker/*.test.js',
      // The country-history import (scripts/country-history): fictional fixtures only.
      'scripts/country-history/*.test.js',
      // The person's own record loader (scripts/seduh-id-record): fictional fixtures only.
      'scripts/seduh-id-record/*.test.js',
    ],
    setupFiles: ['./src/testSetup.js'],
  },
});
