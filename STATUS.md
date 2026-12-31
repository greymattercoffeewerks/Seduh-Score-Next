# Status — read this first

_As of 2026-12-31, live 6.0.0 Muara; this branch 6.0.1 (New Year confetti). One page (8 KB budget, `npm run check:docs`). `kb-sync` updates it when a
task closes. When it disagrees with `CHANGELOG.md`, the changelog wins: fix this file._

## Where we are

- **6.0.1** (PR 853): a New Year confetti burst on the landing page, 1 to 5 January 2027 Brunei time, self-expiring; `src/marketing/newYearConfetti.js` can be deleted after 5 January. **6.0.0 Muara** is live (1 January 2027, PR 825): the V6 look everywhere, Liga Seduh public, automatic podiums for every format (PR 830), All-Rounder (PR 826). Launch order: `CHANGELOG.md`.
- **Organiser recovery** D-PW1 shipped. D-PW4 awaits security review and the hosted email template.
- **Request access** live. **Billing** (5.11.0, fake provider): in cloud; reviews owed. **USD estimate** live. **Throwdown Final ends the event** (5.11.1).
- **Organiser branding** (5.5.0 to 5.6.0): logo, colour, banners, sponsors, printed sheet; in the cloud. Owed: two plan keys; a print check.
- **Admin World console** (Menglait): W1 to W8 live. Claim rate per organisation (5.13.0): live. Results reviews in the needs list: PR, not in cloud. Owed: device checks
- **Results pipeline** (5.7.0 BTC sheet and card; 5.9.0 shared placing rule and card kit): standard for Cup Taster, BTC and Throwdown.
- **Seduh ID Approve button** (4.37.0): behind the Cloudflare Access edge gate; the owner reports (29 Nov) `console_actions` is now on. Owed: a first real Approve and audit row. **Admin queue and People tidy-up** (4.36.0, reviews incomplete): Reject on the queue. **Throwdown Bracket Planner** (4.35.0, Community card 06) is live too.
- **Throwdown bracket preview** (4.34.0; on the dashboard since 4.34.2): "Plan the event" card, redemption included. Owed: 360px check.
- **Throwdown redemption** (4.33.0), **story share** (4.32.0, phone check owed), **phone results**, **left menu** and **demo people** (4.31.x) are live.
- **Throwdown solo round** (4.39.0, #604 merged to dev): migration in the cloud. pgTAP 096 now plays solo cases (PC run owed).
- **Results-only hosting** live since 5.14.0 (organisers submit, the owner reviews).
- **Phases 0 to 6 done.** Cup Taster, BTC and Throwdown (TD.1 core knockout) are live formats; Liga Seduh opens with V6 (1 January 2027).
- **Tenancy** (many organisations, one database) done 2026-10-14. **Admin console** live in the cloud since 2026-10-17.
- **Gating:** three keys enforced for the Brunei organisation since 2026-11-02 (`cup_taster_participants`, `events_open`,
  `results_archive_optional`); eight stay off. **Seduh ID:** Layer 1a built, claim screens live, person page, `/id/me/`, photo and story card (4.16.0), discovery (4.17.3, behind its off switch), courses and certificates (4.19.0), "This isn't mine" on a recorded result (4.20.0), all live (owner to confirm the dispute and discovery policies, CHANGELOG 4.20.0, 4.17.3); the archive feed (1b) is in `queue` mode, nothing published yet.
- **Organiser home** (`#/events` rebuild): live as 4.17.0; its migration is in the cloud. Owner's real-device check owed.
- **Country pages** (4.10.2): live, data in the cloud. Board only: `noindex`, unlinked, `COUNTRY_PAGES_PUBLIC` false.
- **Registration** live as 5.2.0 (#644, #647, #648; in the cloud); night mode app-wide 5.3.0 (#650, #651). Owed: 360px look.
- **Cloud database:** through the badge migrations, `seduh_liga_profile`, `seduh_claim_refusals`, Liga's five (23 Dec), `seduh_self_signup` (27 Dec). Not in it yet: `20270124100000`, `20270125100000` (approved, just before 6.0.0). Not in it on purpose: the judging migrations, `billing_mail_receipt_fields`. **Seduh ID badges** live (5.18.0 to 5.18.2); claim teaser waits for a `seduh-claim` redeploy after 28 Dec.
- **Throwdown scoresheet rounds** (Final and 3rd place from paper sheets typed in; scores never shown to the audience): **4.23.0** (#524, #525) for the 27 Nov event.
- **Throwdown joins Seduh ID** (**4.24.0**, #527 to #529). Owed: the owner to confirm that "This isn't
  mine" on a Throwdown result also hides that event's matches; on 27 Nov, publish after the final and approve the feed queue.
- **Throwdown competitor Edit** (4.25.0), **projector on the shared kit** (4.26.0), **dashboard B and C** (4.28.0): tablet and TV checks owed.
- **Throwdown undo and offline vote screen** (4.27.0): in the cloud. Owed: the owner's tablet check.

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

BTC engine and committee: [`docs/archive/status/handover-2026-11-08.md`](docs/archive/status/handover-2026-11-08.md).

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

Use `docs/backlog/` for deferred findings. At 200 KB, archive oldest changelog entries verbatim in
`docs/archive/changelog/<period>.md` and index each in `CHANGELOG-INDEX.md`. CI checks budgets, links and headings.
