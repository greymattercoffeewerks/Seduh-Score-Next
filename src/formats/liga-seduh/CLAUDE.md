# src/formats/liga-seduh/ — Liga Seduh format

**Stage 1 built (pure rules only, 2026-12-22); no screens, database or route yet, and the format is not offered to organisers.** Placeholder so a directory-scoped `CLAUDE.md` exists from this format's
first commit, rather than being retrofitted later.

Root non-negotiables apply here unconditionally — see
[the repo root CLAUDE.md](../../../CLAUDE.md) for the full list, especially the module
boundary: this directory may import from `src/core/`, never the reverse. Read
[src/formats/cup-taster/CLAUDE.md](../cup-taster/CLAUDE.md) first as the worked example
of what a format module actually looks like once built.

Before writing the first line of code here: check whether the thing you're about to
build already exists as a `core/` primitive (ranking, advancement, timeclamp, outbox,
viewer-shell, router, appShell, etc.) — reuse it unedited. If it _almost_ fits but not
quite, that's a signal to widen the `core/` primitive (with `module-boundary-checker`
sign-off) rather than fork a second implementation the way v4.x forked its timer.

## Module history

**Stage 1, pure modules (2026-12-22).** All pure (no DB, network, storage or DOM) and tested; nothing imports them yet.

- `resolveMatch.js`: votes in, placings and points out. Points 3/1/0 (duo 3/1). A revote only orders, never adds votes. Triad 2-1-0, sweep, 1-1-1 judge; duo 1-1 judge; Final of 5 votes (3 brewers + 2 judges), including the 3-1-1 split (the legacy app ordered the level pair by list position). `matchStage` says what is still missing, so Confirm shows only at `ready`. `WALKOVER_POINTS` is one constant (3) because the owner has not yet confirmed the value.
- `schedule.js`: groups of three, duos where the field needs them, nobody meets twice. Uses `core/seededShuffle`; the seed is returned to be stored. `validateSchedule` is the rule the server re-checks. `withdrawBrewer` changes only the groups holding the leaver (triad becomes duo, duo becomes walkover). `addLateBrewer` redraws unplayed rounds, or rests the newcomer. `maxRounds` is a ceiling, not a promise: small fields (5 to 7 brewers) cannot draw two rounds, so screens must use the draw's own answer.
- `standings.js`: table derived from confirmed regular matches (points, 1st places, votes; level brewers share a position via `core/ranking`). Final never feeds it. Withdrawn rows stay, flagged.
- `finalists.js`: locked-in brewers and the contested level group; tie settlement validation (method, who went through, recorder). Withdrawn brewers are skipped.
  Next stages: database and doors with security review, screens, audience, results publishing, demo data.
