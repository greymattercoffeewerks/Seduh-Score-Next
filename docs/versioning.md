# Versioning: how the number and the place name move

The one place for the version rules. `CONVENTIONS.md` ("Versioning") points here; `ROADMAP.md` ("Version cycle plan")
holds the planned order of places. Read this before you bump `package.json`, open a release PR, or edit the
Behind the Seduh page (`/bts/`).

## Where the number lives

`package.json`'s `version` is the single source. `src/core/version.js` re-exports it as `APP_VERSION` beside
`NAMEPLATE`, and `appShell.js` renders `Seduh Score · <nameplate> · v<version>` in the footer of every organiser
screen, so a bug report can name the build at a glance (the legacy site did the same, `seduhscore.com · v5.16.0`).
Semver started 2026-09-05 (D27); before that, progress was tracked by handoff phase only.

## Which part to bump

Ask what changed for the people who use it: organisers, judges, competitors, the audience, the operator.

| Bump      | When                                                                                                                                                                                             | Examples                                                                                                                                                                                                                                                         |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Major** | A **new competition format** ships, or a **relaunch**: a change to what the product is, not an addition to it. Moves the place name.                                                             | BTC (3.0.0, Gadong). Throwdown (should have been 4.0.0 on 2026-11-03; caught up on 2026-11-09). Liga Seduh (6.0.0). Possible relaunches below.                                                                                                                   |
| **Minor** | A **new capability** someone can use that they could not before, inside the formats that exist: a new screen or flow, a format module, a community tool, a platform feature, a visible redesign. | BTC live screens (3.1.0). Seeding tie-break (3.2.0). Many organisations (3.3.0). Operator's console (3.4.0). Plans switched on. A Throwdown redemption round. The BTC Draw panel. Petrol V2 and BTC countries should have been minors (both shipped as patches). |
| **Patch** | Everything else: **fixes**, copy, polish, performance, internal or database work, and **groundwork nobody can use yet**.                                                                         | A tie-break bug. New landing headline. The BTC draw engine with no screen yet. A new test or review fix. Docs that ship with the build.                                                                                                                          |

Rules of thumb:

- **Usable or not?** Code that has no screen, button or effect yet is a patch, even if it is large. The release that
  makes it usable is the minor.
- **The highest change wins.** A release that holds one minor-worthy change and ten fixes is a minor.
- **Major test:** would you announce it to organisers as "the new Seduh Score"? Then major. A line in "what's new" is a
  minor.
- A minor resets the patch to 0, a major resets both (`npm version minor|major` does this).

### When there are no new formats left

Majors are rare on purpose. After Liga Seduh (the fourth format, 6.0), the number can stay on 6.x for as long as it takes: 6.1, 6.2 … 6.23 is fine (the legacy site sat at 5.16). A long run on one place means the platform has
settled, not that it stopped moving. A 7.0 needs a relaunch, for example:

- Seduh ID becomes something competitors use themselves (their own profile and history), not only an organiser's record.
- Paid plans go live, so it becomes a commercial product.
- A native app, or scoring on a new kind of device.
- A change that breaks existing links or habits (a new audience link format): the major is how people are told.

## Who bumps, and when

1. **Every task that ships** bumps by default with a **patch**: `kb-sync`'s step runs
   `npm version patch --no-git-tag-version`. A build session that stops at a PR (no `kb-sync`) bumps itself and notes in its CHANGELOG entry what the number covers.
2. **A task that adds a capability** bumps **minor** instead (`npm version minor --no-git-tag-version`), and says so in
   its CHANGELOG entry. The closing (Z) task of a phase does this if its tasks did not.
3. **A task that ships a new format** stops and asks the owner, then runs `npm version major --no-git-tag-version`,
   moves `NAMEPLATE` in `src/core/version.js` to the next place, and updates the BTS page (below). Missed once:
   Throwdown went out as 3.6.0 and the place name stayed on Gadong for six days.
4. **The release PR (`dev` into `main`)** is the backstop. Its title names the version, and its template asks which
   part moved and why. Read the CHANGELOG entries since the last release against the table above: if a minor-worthy
   change went out as patches, bump `minor` on `dev` before the release. Check that `package-lock.json` followed.
   Also confirm every entry since the last release ends with `Handbook: updated` or `Handbook: no change needed`; if one
   is missing, ask the orchestrating session before releasing.

### What CI runs where

Feature PRs into `dev` run lint, unit tests, build and the database tests. The `Playwright e2e` job runs only on the
release PR into `main` (and on pushes to `main`), so run the e2e suite locally before asking to merge into `dev`
([local-e2e.md](runbooks/local-e2e.md)). PRs that change only documentation skip the slow jobs. A skipped job reports
success, so required checks stay satisfiable.

### The CI gate

CI's `Version bump` job (`tools/check-version-bump.mjs`) runs only on PRs into `main`. It fails when (1) a file the
deployed app is built from changed (`src/**` except notes and `*.test.js`, `public/**`, any `*.html`,
`supabase/migrations/**`, `supabase/functions/**`, `vite.config.js`, `wrangler.jsonc`) and `package.json`'s version is
not higher than `main`'s, or (2) `package-lock.json` disagrees with `package.json`. Docs-, test-, tooling- and CI-only
releases pass. It cannot tell a comment-only `src/` change from a real one: for that, label the PR
`skip-version-check` and re-run the job (the lock rule still applies). Locally:
`node tools/check-version-bump.mjs --base origin/main`. The gate checks that the number went up, not that the right part
did; that is the release PR's job (step 4).

## Place names (the nameplate)

Each major takes a Bruneian place, in the legacy site's order (Kiulap → Gadong → Kiarong → Menglait → Berakas →
Jerudong → Seria). This build is a separate run that started again at Kiulap (owner decision, 2026-09-05: a rewrite, not
a patch on the old app). The place moves on **ship order**, not on which format arrives: BTC took Gadong although the
plan had Throwdown there, and Berakas was used early for the landing page. A place's name is chosen when its cycle
starts, not before; the planned order is `ROADMAP.md`'s "Version cycle plan". v6 (Liga Seduh) is Muara, the
port, where things open outward (owner decision, 2026-12-25); Jerudong and Seria are still unused.

| Version | Place    | Moved      | Trigger                                                                                                    |
| ------- | -------- | ---------- | ---------------------------------------------------------------------------------------------------------- |
| v6.x    | Muara    | 2027-01-01 | Liga Seduh, the fourth format, with a new look for the whole site. Owner decision 2026-12-25.              |
| v5.x    | Menglait | 2026-12-07 | The Admin World console, a relaunch of the operator's side (owner decision 2026-11-26). Not a format.      |
| v4.x    | Kiarong  | 2026-11-09 | Throwdown, the third format (shipped 2026-11-03 as 3.6.0; the bump caught up with no feature change).      |
| v3.x    | Gadong   | 2026-09-23 | BTC, the second format: schema, bracket, organiser screens and the public site went live the same day.     |
| v2.x    | Berakas  | 2026-09-07 | The public landing page, the site's first front door (console moved to `/app/`). Jumped the planned order. |
| v1.x    | Kiulap   | 2026-09-05 | Cup Taster and the Phase 6 hardening.                                                                      |

The move tracks code shipping to the repo, not the separate deploy step.

## Seduh Sessions: kuih names and its own numbers

Seduh Sessions (tastings and cupping nights, `src/sessions`) is a second product on the same repo and database, so it
has its **own version numbers**, separate from Score's `package.json` version, and its **own codenames**. Owner
decision, 2026-12-29.

- **Names: Bruneian kuih, not places.** Score is named for places because competitions happen somewhere; Sessions is
  people around a table, so its releases are named for what is on the table. Using kuih also keeps the two sets from
  being mistaken for each other (the other option, Brunei's rivers, could be read as more Score places).
- **First live version: 1.0, Penyaram.** Later big versions take the next kuih from a list the owner keeps private;
  only the current name and the next are ever shown publicly (the legacy site's rule for codenames).
- **When the name moves:** only with a major version of Sessions, by the same test as Score (a change to what
  Sessions is, not an addition to it). Minors and patches follow the table at the top of this file.
- **Where the number lives:** not decided until the first Sessions code ships; the Sessions build thread records it
  here when it does. Until then the number on the page is a placeholder for "1.0, not live".
- **Changelog tag:** entries for it carry `[Sessions]`, Score's carry `[Score]` (repo plan, 2026-12-19).

## Planned bumps (a reminder, not a place move)

- **Done, 2026-12-07 (v5.0.0, Menglait):** the Admin World console shipped with stages W1 to W6 (W7, W8 and polish
  follow as minors). The original note: **when the Admin World console ships** (the redesigned `/admin/`, stages W1 to
  W7 of the world console spec), bump a **major** (owner decision, 2026-11-26: it is treated as a relaunch of the operator side, not a minor feature). A
  major moves the place name. Menglait and 5.0.0 are also planned for Liga Seduh (the fourth format); owner decision,
  2026-11-26: whichever ships first takes 5.0.0 and Menglait, and the other takes the next major and the next unused
  place. Update the BTS page and the place table above when it moves, and add a chapter for it to the Behind the Seduh
  page (below) in the same release.
- **A sub-format under an existing format** (for example a new Cup Taster variant) is a **minor**, not a major: it is a
  new capability inside a format that already exists. A major is for a whole new format or a relaunch.

## The Behind the Seduh page (`/bts/`)

The page tells this history, so it must agree with the app. `src/marketing/btsPage.test.js` fails when the page's
current place (`data-current` on the rail, `data-bts-place` on the scoreboard) or major version disagrees with
`NAMEPLATE` and `package.json`. When the place moves:

- add a `.bts-rail-item` after "Next" for the new place, move `data-current` and the Current tag to it, and mark the old
  place Shipped;
- add a `.bts-cycle-group` for it, with its first chapter at the top (the trigger, e.g. the new format);
- update the scoreboard (`data-bts-place`, `data-bts-version`, stats) and the `ROADMAP.md` row.

The page has two tabs, **Score** and **Sessions** (`src/marketing/btsProducts.js`, written for 2026-12-29). Score is
everything above. Sessions has its own panel and scoreboard (`data-bts-product="sessions"`,
`data-bts-board="sessions"`) and says Not live yet until a Sessions version ships; when one does, add its chapters to
that panel in the same form as Score's and take the "Not live" wording out. `btsProducts.test.js` fails if the
Sessions panel gains a Live tag or a chapter before then.

A minor or patch needs no change to the place; a new chapter for a minor is optional. How to add a chapter is in the
comment at the top of `bts/index.html`.

## History of this rule

- 2026-09-05: semver starts; `kb-sync` bumps patch per task (a manual bump had been skipped for months).
- 2026-11-02: bumps were missed for ten days (3.4.1 to 3.5.0); the Z task bumps itself, and the CI gate is added.
- 2026-11-09: the Throwdown major was missed; the BTS consistency test is added.
- 2026-11-10: the patch/minor/major table, "usable or not", the release-PR backstop and this file (moved out of
  `CONVENTIONS.md`).
- 2026-11-10: first use. The BTC Draw panel and Redraw round reached `dev` as 4.0.1; being a new usable capability,
  they were re-bumped to 4.1.0 before release, and the BTS draw entry was marked live.
