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
