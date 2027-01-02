# src/sessions/ — Seduh Sessions (draft, started 2026-12-29, nothing live)

Spec: the Claude Doc "Seduh Sessions: draft spec and phased plan" (link in the project memory, `strategy-sessions.md`).
Owner decisions (29 Dec): same Supabase database with its own session tables; shared components, improve a shared part
rather than copy it; Sessions may import `src/core/` and never `src/formats/`; "samples" is the neutral word.

- **Pure logic first.** `limits.js`, `scales.js`, `descriptors.js`, `session.js`, `tally.js` have no DOM, network or storage
  and are the same code a database door will check. The server stays the only authority when it exists.
- **Scores stay hidden until the reveal.** `projectorView()` and `guestView()` never carry another guest's answers before
  `phase === 'revealed'`; a test pins it.
- **Limits are settings**, never constants in screens: `limits.js` holds the defaults (Community 20 guests and 4 samples,
  paid session 60 and 12, up to 20 samples as a setting).
- **Named-guest data follows the tick box.** Buying interest per named guest is only listed for guests who shared.
- **Preview (`/sessions-preview/`).** Sample data only, banner always visible, no sign-in, no Supabase. It exists so the owner
  can tap through a night on a phone. It is not the product entry point.
- Sessions never writes to `public_results` (when the database part exists, a test must fail if it does).

## Look (29 Dec): a sibling of Score V6, not a copy

- **Same family:** Chakra Petch headings, Hanken body, petrol neutrals, sentence case, an opening band, open ruled lists with
  filled-square markers, the bevelled primary button, one filled button per screen, gold only for live or won.
- **Its own:** the Ember hue (`src/ui/tokens/sessions.css`, loaded by Sessions pages only) and the round-table motif
  (`table.js`: rings and a ring of seats, a seat fills when a guest really joins). Score's logo arches and wifi drop stay Score's.
- Shared look lives in `look.css`; a paid host overrides only `--band` and `--accent` (colours, banner, logo), never the body, type or layout.

## Database part 1 (written 29 Dec; passes on the PC, NOT in the cloud)

`supabase/migrations/20270213100000_tasting_sessions.sql` and pgTAP `183` were written in a container with no Docker, then run
on the owner's PC (local database only; passing, rollback checked). Neither is applied to the cloud. Names use `tasting_*` (not `session_*`, which is Guess the Bean's). Tables sit in `app` with no API
grant; the paid tier is an owner-only allow-list (`app.tasting_paid_orgs`). Reviewed by reading (security-reviewer,
schema-guardian): fixed the rollback signature, `037` anon door list, `041` exemption (183 holds the cross-org cases).
**Before it goes anywhere:** run `npm run db:test -- 183`, then `037` and `041`; run the rollback in a transaction; an
independent check of the reviews' findings; the guest and tier limits in SQL duplicate `limits.js` (keep them in step).
Owed, not done: JS-to-SQL wiring (the preview still runs on sample data), a host form for sample details, rate limits on
the anonymous join door, cloud push (needs the owner's OK).

## My sessions (2 Jan 2027, draft)

The host page (`#/host`) opens on a list from `tasting_my_sessions`; the address names the screen (`liveHost.js`, `parseHostRoute`), nothing is kept in the browser. `summary.js` is pure and builds both the one-page sheet and the CSV from the host's own view (sheet: no guest details; CSV: shared contacts only, guest text made formula-safe). PDF = browser Print against `hostSessions.css`. Any async step in the host page must check it is still current (`mountSeq`, `gone`) before drawing.
