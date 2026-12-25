# Seduh Score Next

Competition-management tooling for specialty-coffee events, rebuilt from scratch rather
than iterated from the legacy Seduh Score app. Live at
[www.seduhscore.com](https://www.seduhscore.com/).

**Current release:** v5.13.0, "Menglait" (see [`CHANGELOG.md`](CHANGELOG.md) for what each
release shipped, and [`STATUS.md`](STATUS.md) for where things stand today). Cup Taster, BTC and
Throwdown are live formats and have run real events; Liga Seduh joins them with V6.

## What's in it

| Surface                                                                        | Status                | Where                                                                                                       |
| ------------------------------------------------------------------------------ | --------------------- | ----------------------------------------------------------------------------------------------------------- |
| **Cup Taster**                                                                 | Live                  | `src/formats/cup-taster/`: roster to champion, timing, scoring, live surfaces                               |
| **BTC** (Barista Team Championship)                                            | Live (2026-09-23)     | `src/formats/btc/`: setup, matches, standings, bracket                                                      |
| **Throwdown**                                                                  | Live                  | `src/formats/throwdown/`: 1v1 knockout, judges' votes, redemption round, bracket plan                       |
| Liga Seduh                                                                     | Live (V6)             | `src/formats/liga-seduh/`                                                                                   |
| **Seduh ID**                                                                   | Live                  | `/start/`                                                                                                   | Request access (organisers; accounts stay invite-only) |
| `/id/`: a person's own record, public profile, country pages (behind a switch) |
| **Guess the Bean**                                                             | Live (Community tool) | `src/community/guess-the-bean/`, plus an Android widget in `android/`                                       |
| **Competition Timer**                                                          | Live (Community tool) | `src/tools/timer/`: no auth, no Supabase                                                                    |
| **Brew Planner**                                                               | Live (Community tool) | `src/tools/brew-planner/`: batch-brew run-sheet, no auth, no Supabase                                       |
| **Random Selector**                                                            | Live (Community tool) | `src/tools/random-selector/`: split-flap draw tool, no auth, no Supabase                                    |
| **Throwdown Bracket Planner**                                                  | Live (Community tool) | `src/community/throwdown-planner/`: plan a bracket before the event, no auth                                |
| Marketing & trust pages                                                        | Live                  | `src/marketing/`: landing, Tour, Pricing, About, Contact, Privacy, Terms, Neutrality                        |
| **Competitor registration**                                                    | Live                  | `src/core/registration*.js`: a public form, organiser setup and list, seed to roster, CSV                   |
| Operator console                                                               | Live, unlinked        | `src/admin/`: the Admin World console, MFA-gated: overview, organisations, plans, audit log, Seduh ID queue |
| **Organiser branding**                                                         | Live                  | `#/branding`, event Banners and Sponsors: logo, accent colour, banners and sponsor logos                    |
| Behind the Seduh                                                               | Live                  | `/bts/`: the public build log, kept current each release                                                    |

Many organisations share one database, each seeing only its own data (tenancy is enforced in the
database, not the app). Every format shares the format-agnostic modules in `src/core/`, including ranking,
advancement, time clamping, the registry, the offline outbox and IndexedDB mirror, live
publishing, and the viewer shell. Organisers can keep working offline. Projector and
phone views update live through Supabase Realtime, and public results include an
append-only scoring record.

### Public routes

| Path                                                           | Page                                                                                            |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `/`                                                            | Marketing landing page                                                                          |
| `/app/`                                                        | Organiser console (sign-in required), `#/live/*` viewers and the `#/register/*` competitor form |
| `/tour/`                                                       | Public format tour                                                                              |
| `/results/`                                                    | Public results archive                                                                          |
| `/id/`                                                         | Seduh ID: person pages, `/id/me/` and country pages                                             |
| `/bts/`                                                        | Behind the Seduh, the build log                                                                 |
| `/admin/`                                                      | Operator console (not linked; MFA and an access gate)                                           |
| `/community/`                                                  | Community hub                                                                                   |
| `/tools/timer/`                                                | Competition Timer                                                                               |
| `/tools/brew-planner/`                                         | Brew Planner (batch-brew run-sheet and Cambro cheat sheet)                                      |
| `/tools/random-selector/`                                      | Random Selector (split-flap draw tool)                                                          |
| `/tools/throwdown-planner/`                                    | Throwdown Bracket Planner                                                                       |
| `/guess-the-bean/`                                             | Guess the Bean (plus `play/` and `display/`)                                                    |
| `/pricing/`                                                    | Pricing and plans                                                                               |
| `/about/`, `/contact/`, `/privacy/`, `/terms/`, `/neutrality/` | Trust pages                                                                                     |

## Design system

The product has one design system, **Petrol (PDS)**: shared tokens for the console and the marketing pages, with
light (paper) and dark (stage) surface modes and a green opening band (field). From release 6.0.0 it is "Petrol RON 98 · Cruise".
"RON 95" (Petrol V2) and "RON 98 Cruise" (the V6 look) are owner-confirmed; the earlier codenames are proposals.

- [`src/ui/tokens/DESIGN.md`](src/ui/tokens/DESIGN.md): the current spec.
- [`docs/design-system/PDS-CHANGELOG.md`](docs/design-system/PDS-CHANGELOG.md): the history and the naming scheme.

## Stack

Vite with vanilla ES modules (no framework), and Supabase for Postgres, Auth, Realtime
and Storage. Every table sits behind RLS, and schema changes go through forward-only
migrations. The project uses ESLint (with four custom rules in `eslint-rules/`) and
Prettier, Vitest for unit tests, pgTAP for database tests, and Playwright for end-to-end
tests. Twelve Supabase Edge Functions (accounts, Seduh ID claims, competitor registration, organiser branding, access
requests, billing and a judging door) live in `supabase/functions/`. Cloudflare Workers with Static Assets deploys automatically on
every merge to `main`.

## Getting started

```bash
npm install
cp .env.example .env   # fill in VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (VITE_LEGACY_AUDIENCE_ORG_SLUG is optional: only the old slug-less audience links read it)
npm run dev
```

Local Supabase stack (requires Docker). Its ports are offset by +100 from the CLI
defaults, so Studio is at `http://127.0.0.1:54423`:

```bash
npm run supabase -- start
npm run db:reset   # apply all migrations + supabase/seed.sql to a fresh local database
npm run db:test    # pgTAP suite, in this worktree's own database
```

Every worktree shares one local stack. `db:test` runs in a database of its own; anything else that uses the shared
database (`db:reset`, Playwright) takes a lock first, so parallel sessions queue instead of overwriting each other. See
`CONVENTIONS.md`, "Migration workflow".

`seed.sql` provisions a fixed local org and organiser login for development and CI only.

## Scripts

| Command                           | Does                                                     |
| --------------------------------- | -------------------------------------------------------- |
| `npm run dev`                     | Vite dev server (`127.0.0.1:5273`)                       |
| `npm run build`                   | Production build; prerenders stable public pages         |
| `npm run preview`                 | Serve the production build locally (`127.0.0.1:4173`)    |
| `npm run prerender:public`        | Prerender the landing, Tour, Community, and tool pages   |
| `npm test`                        | Vitest unit tests                                        |
| `npm run test:watch`              | Vitest in watch mode                                     |
| `npm run test:e2e`                | Playwright (projects in `playwright.config.js`)          |
| `npm run check:admin-leak`        | Fail if the operator console leaked into a public bundle |
| `npm run check:docs`              | Check the size budgets and links of the docs             |
| `npm run lint`                    | ESLint                                                   |
| `npm run format` / `format:check` | Prettier                                                 |
| `npm run db:reset`                | Reset the local Supabase database (waits for the lock)   |
| `npm run db:test`                 | pgTAP in this worktree's own database                    |
| `npm run db:test:shared`          | pgTAP against the shared database (under the lock)       |
| `npm run db:lock -- status`       | Who holds the local database lock                        |

Every `dev-*` Playwright project (`dev-app`, `dev-audience`, `dev-tenancy`, `dev-admin`,
`dev-recovery`, `dev-gating`) drives the real app against the local Supabase stack, so
that stack must be running with the seed applied. `built-app` and `dev-harnesses` do not
need it.

**CI runs the e2e suite only on PRs into `main`.** Run it yourself before asking to merge into `dev`:
`npm run db:lock -- run -- npm run test:e2e` (steps for Windows: [`docs/runbooks/local-e2e.md`](docs/runbooks/local-e2e.md)).

## Workflow

- `dev` is the working branch. `main` is protected (direct pushes are rejected), so
  changes reach it through pull requests; after each `dev` to `main` release,
  fast-forward `dev` to match.
- **Merging to `main` deploys only the frontend. It never touches the cloud database.**
  After merging a PR that adds a migration, push that migration to the cloud Supabase
  project as a separate step.
- A migration that has reached the cloud project is never edited again. Fixes go in a
  new migration.

## Documentation

- [`Handoffs and Specs/SEDUH-NEXT-HANDOFF.md`](<Handoffs and Specs/SEDUH-NEXT-HANDOFF.md>):
  the frozen original spec, covering vocabulary, schema, the permission model and the
  build plan.
- [`STATUS.md`](STATUS.md): one page on where we are, what is in flight and what is blocked.
- [`ROADMAP.md`](ROADMAP.md): the live programme; open items are in `docs/backlog/`.
- [`docs/versioning.md`](docs/versioning.md): how versions and place names are chosen.
- [`docs/runbooks/`](docs/runbooks/): operator steps (admin console, provisioning and deploy, local e2e).
- [`CHANGELOG.md`](CHANGELOG.md): what shipped, in what order, and why.
- [`CONVENTIONS.md`](CONVENTIONS.md): how this codebase builds things day to day.
- [`CLAUDE.md`](CLAUDE.md) and the directory-scoped `CLAUDE.md` files: orientation and
  cross-format non-negotiables.

## License

See [`LICENSE.md`](LICENSE.md). The code is publicly viewable for transparency and
portfolio purposes only. No license to copy, modify, or deploy it is granted.
