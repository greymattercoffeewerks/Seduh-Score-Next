# Status — read this first

_As of 2026-12-18, app version 5.12.0, nameplate Menglait. One page (8 KB budget, `npm run check:docs`). `kb-sync` updates it when a
task closes. When it disagrees with `CHANGELOG.md`, the changelog wins: fix this file._

## Where we are

- **5.12.0 release** (2026-12-18): Admin World W8, BTC quarter-final placings, multi-device judging J1/J2 (migrations 20261228105000 and 20261228110000 are deliberately NOT in the cloud; nothing in released code calls them), story-card test fix.
- **Request access** live. **Billing** (5.11.0, fake provider): in cloud; reviews owed. **USD estimate** live. **Throwdown Final ends the event** (5.11.1).
- **Organiser branding** (5.5.0 to 5.6.0): logo, colour, banners, sponsors, printed sheet; in the cloud. Owed: two plan keys; a print check.
- **Admin World console** (5.0.0 to 5.10.1, Menglait): W1 to W8 built (W8 = 5.12.0, released; migration in the cloud). Owed: phone, wide screen, screen reader checks.
- **Results pipeline** (5.7.0 BTC sheet and card; 5.9.0 shared placing rule and card kit): standard for Cup Taster, BTC and Throwdown.
- **BTC same-country draws** (4.41.0) in the cloud.
- **BTC guided tours** (4.40.0, #611): first-visit tours on BTC setup and dashboard. Owed: 360px.
- **Seduh ID Approve button** (4.37.0): behind the Cloudflare Access edge gate; the owner reports (29 Nov) `console_actions` is now on. Owed: a first real Approve and audit row. **Admin queue and People tidy-up** (4.36.0, reviews incomplete): Reject on the queue. **Throwdown Bracket Planner** (4.35.0, Community card 06) is live too.
- **Throwdown bracket preview** (4.34.0; on the dashboard since 4.34.2): "Plan the event" card, redemption included. Owed: 360px check.
- **Throwdown redemption** (4.33.0), **story share** (4.32.0, phone check owed), **phone results**, **left menu** and **demo people** (4.31.x) are live.
- **Throwdown solo round** (4.39.0, #604 merged to dev): migration in the cloud. pgTAP 096 now plays solo cases (PC run owed).
- **Demo data**: Cup Taster, Throwdown (4.38.0) and BTC v2 with 20 teams (4.42.0, #619); migrations in the cloud.
- **Results note** (4.42.0, #623): migration in the cloud.
- **BTC night dashboard** (4.30.0) and **Petrol Figma fixes** (4.29.0) are live.
- **Phases 0 to 6 done.** Cup Taster, BTC and Throwdown (TD.1 core knockout) are live formats; Liga Seduh is not started.
- **Tenancy** (many organisations, one database) done 2026-10-14. **Admin console** live in the cloud since 2026-10-17.
- **Gating:** three keys enforced for the Brunei organisation since 2026-11-02 (`cup_taster_participants`, `events_open`,
  `results_archive_optional`); eight stay off. **Seduh ID:** Layer 1a built, claim screens live, person page, `/id/me/`, photo and story card (4.16.0), discovery (4.17.3, behind its off switch), courses and certificates (4.19.0), "This isn't mine" on a recorded result (4.20.0), all live (owner to confirm the dispute and discovery policies, CHANGELOG 4.20.0, 4.17.3); the archive feed (1b) is in `queue` mode, nothing published yet.
- **Organiser home** (`#/events` rebuild): live as 4.17.0; its migration is in the cloud. Owner's real-device check owed.
- **Country pages** (4.10.2): live, data in the cloud. Board only: `noindex`, unlinked, `COUNTRY_PAGES_PUBLIC` false.
- **Registration** live as 5.2.0 (#644, #647, #648; in the cloud); night mode app-wide 5.3.0 (#650, #651). Owed: 360px look.
- **Cloud database:** every migration on `main` is in the cloud (checked against the cloud list 2026-12-17, through `billing`).
- **Throwdown scoresheet rounds** (Final and 3rd place from paper sheets typed in; scores never shown to the audience): **4.23.0** (#524, #525) for the 27 Nov event.
- **Throwdown joins Seduh ID** (**4.24.0**, #527 to #529). Owed: the owner to confirm that "This isn't
  mine" on a Throwdown result also hides that event's matches; on 27 Nov, publish after the final and approve the feed queue.
- **Throwdown competitor Edit** (4.25.0), **projector on the shared kit** (4.26.0), **dashboard B and C** (4.28.0): tablet and TV checks owed.
- **Throwdown undo and offline vote screen** (4.27.0): in the cloud. Owed: the owner's tablet check.
- **Open, not merged** (check `CHANGELOG.md`): password recovery D-PW2 to D-PW8 not started.

## In flight: the March 2027 Board and a beta run

The pitch went well. The owner presents to the Board in March 2027, and the app may be used in the real competition as a
**shadow beta** (manual scoring stays authoritative; Seduh Score runs in parallel and is compared afterwards). The plan is
`Handoffs and Specs/MARCH-2027-BOARD-PLAN.md` (local only, not in git): BTC team and country model with an optional member backfill to
Seduh ID, Petrol V2 refinement, UX audit and Tour. Known (owner, 2026-11-07): tentatively 20 teams, 2 to 3 per country,
each with its own team name; two preliminary rounds (round 1 random, round 2's rule to be confirmed), then the committee
picks the top 8 by points, ties by the sum of each team's two finish times, confirmed manually by the organiser (wins no
longer order the standings). Both round-2 methods (random without repeats, and by round-1 results) are to be built and
selectable. Registration opens January 2027. Round 2's by-results method is strongest against weakest. Engine spec draft: [`docs/specs/BTC-MARCH-2027-ENGINE-SPEC-DRAFT.md`](docs/specs/BTC-MARCH-2027-ENGINE-SPEC-DRAFT.md).

**Organiser UX (five stages, per the approved mockup).** All five are live (S1 core kit, S2 run sheet with BTC scores CSVs, S3 matches by round, S4 the cut and sign-off sheet, S5 copy pass; 4.3.0 to 4.5.0). Still owed: S4's real-tablet and printed-PDF checks, and the owner's wording for B5 (the lock reasons in `cutData.js`; see CHANGELOG).

## Handover (2026-11-08)

BTC engine tasks and committee questions: [`docs/archive/status/handover-2026-11-08.md`](docs/archive/status/handover-2026-11-08.md).

## Where to find things (look up, do not read whole)

| Need                                          | Go to                                                                                  |
| --------------------------------------------- | -------------------------------------------------------------------------------------- |
| Rules that apply everywhere                   | [`CLAUDE.md`](CLAUDE.md), then the `CLAUDE.md` in the folder you work in               |
| How things are built here                     | [`CONVENTIONS.md`](CONVENTIONS.md)                                                     |
| What shipped in the last two weeks            | [`CHANGELOG.md`](CHANGELOG.md)                                                         |
| An older entry, by task id or title           | [`CHANGELOG-INDEX.md`](CHANGELOG-INDEX.md), then `docs/archive/changelog/`             |
| The live programme and nameplate plan         | [`ROADMAP.md`](ROADMAP.md)                                                             |
| Which version part to bump, place names       | [`docs/versioning.md`](docs/versioning.md)                                             |
| Open items and deferred findings, by area     | [`docs/backlog/README.md`](docs/backlog/README.md)                                     |
| Old status banners and Phases 1 to 5          | [`docs/archive/roadmap/`](docs/archive/roadmap/status-banners-and-finished-phases.md)  |
| Admin operator runbooks and rollout record    | [`docs/runbooks/admin-console.md`](docs/runbooks/admin-console.md)                     |
| Provisioning an organisation, build variables | [`docs/runbooks/provisioning-and-deploy.md`](docs/runbooks/provisioning-and-deploy.md) |
| The frozen spec and local-only specs          | `Handoffs and Specs/` (not in git)                                                     |

## Keeping the hot files short

Deferred findings go to `docs/backlog/`, not `ROADMAP.md`. When `CHANGELOG.md` passes about 200 KB,
move its oldest entries verbatim to `docs/archive/changelog/<period>.md` and add one line each to `CHANGELOG-INDEX.md`.
`npm run check:docs` fails CI on a blown budget, a broken link, or an indexed heading missing from its archive file.
