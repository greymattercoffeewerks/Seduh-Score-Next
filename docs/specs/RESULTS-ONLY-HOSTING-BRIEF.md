# Results-only hosting: build brief (phase 1)

Status: approved by the owner 2026-12-20 (free, Community tier; names always published; organiser ticks consent; Organiser-reported
label; owner reviews each organiser's first upload; shows on Seduh ID only after the person claims). Target: usable before the
Brunei leg of the World Coffee Blending Competition, 16-17 January 2027. Pilot organiser: Borneo Coffee Collective, local partner TAMPD.
Product spec (owner-facing): project file `specs/RESULTS-ONLY-HOSTING-SPEC.md`. This brief is the build contract.

## What it is

An organiser runs a competition elsewhere and posts the FINAL placings here. No roster, scoring, advancement or live surface. The
result appears on the existing public results archive and printed sheet, labelled **Organiser-reported**, never mixed with **Verified**
(scored live). It reuses `public_results` (one payload per event), the org-name stamp trigger, branding and the results card kit.

## Split of work

| Part                                                          | Owner                           | Files                                                                               |
| ------------------------------------------------------------- | ------------------------------- | ----------------------------------------------------------------------------------- |
| Pure logic and screens (J-style)                              | Codex                           | `src/formats/results-only/**` only (prompt: `RESULTS-ONLY-HOSTING-CODEX-PROMPT.md`) |
| Database: tables, RPCs, RLS, guard on `public_results`, pgTAP | Claude, on a PC session         | `supabase/**`                                                                       |
| Security review of the database part                          | `security-reviewer` (hard gate) | review only                                                                         |

## Database contract (Codex may rely on these names; they are not built until the DB PR lands, so screens take injected functions)

- `events.format = 'results_only'` (free text column today; no check constraint to change). Such an event is never `is_test` unless the organiser previews.
- **`public.submit_results_only(p_org_id uuid, p_event_id uuid, p_event jsonb, p_placings jsonb, p_consent boolean)`** returns
  `jsonb {event_id, status, published}`. `p_event_id` null creates the event; non-null resubmits one that is still `submitted` or `rejected`.
  `p_event` = `{name, event_date, venue, city, competition_name}`. `p_placings` = array of `{place, name, team, country}`.
  Refuses (hint codes, never free text): `consent_required`, `placings_invalid`, `placings_too_many` (cap 64), `name_required`, not a member (42501, one refusal).
  Auto-publishes only when the organisation already has an `approved` submission; otherwise `status = 'submitted'`, `published = false`.
- **`public.my_results_only_submissions(p_org_id uuid)`** member read: id, event_id, status (`submitted|approved|rejected|withdrawn`), submitted_at, review_note.
- **`public.admin_review_results_only(p_submission_id uuid, p_decision text, p_note text)`** platform-admin gate (`app.require_platform_admin()`), audited.
  `approve` publishes into `public_results`; `reject` keeps it private. No admin screen in phase 1: owner uses SQL or the function.
- **Guard:** a trigger on `public_results` refuses any write for an event whose `format = 'results_only'` unless the write comes from the two doors above
  (otherwise a member could skip the review with the existing `publish_event_results`). `unpublish_event_results` stays allowed.
- **Payload** written to `public_results.payload`: `{format:'results_only', source:'organiser_reported', competition_name, event_name, event_date, venue, city, placings:[{place,name,team,country}], consent:{by_role:'organiser', at}}`. `org_name` is stamped by the existing trigger.
- New tenant table `public.results_only_submissions` (org_id, event_id unique, placings jsonb, consent_at, consent_by, status, review fields): parent columns frozen
  (`app.forbid_parent_change`), added to cross-org matrices `040`/`041`, no direct DML grant (RPCs only), `app.refuse_non_member` in any cross-reference trigger.
- Entitlement: a new plan key `results_only_hosting`, UNENFORCED (permissive, like the others). Free on Community. No call site branches on it yet.
- Out of phase 1: Seduh ID feed and claim links (phase 3: the archive feed currently reads roster entries; the design for placings without a roster is open), admin screen, CSV on the server (CSV is parsed in the browser).

## Phases

1. **Today to about 27 Dec:** contract (this file), Codex pure logic and screens, Claude migration + pgTAP + security review.
2. About 3 Jan: screen wiring to the RPCs, printed sheet label, owner review screen in the Admin console.
3. About 10 Jan: Seduh ID claim links and the badge on the person page.

## Rules that hold

Non-negotiables in the root `CLAUDE.md` apply: "trio" banned, `src/core` never imports formats, org slugs immutable, `is_test` renders unmistakably, security review is a hard gate on RLS/RPC.
The label wording is fixed: **Organiser-reported** and **Verified**.
