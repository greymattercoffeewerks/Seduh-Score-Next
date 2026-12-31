# Seduh Score Next — Design System ("Petrol")

_Tokens live in `colors.css`, `field.css`, `typography.css`, `spacing.css`, `motion.css`, `base.css` — import
`index.css`. This file explains the reasoning; the CSS is the source of truth for values._

_Reworked again (2026-09-13) — "Petrol" replaces "Cherry" (2026-09-11: chartreuse-green
accent, bottle-green-black neutrals, Bricolage Grotesque/IBM Plex Sans). Cherry itself
replaced "Editorial" for the same complaint now recurring a third time: fresh user
feedback on a marketing exploration built independently of Cherry — petrol-teal accent,
graphite ground, hard angular cuts, racing/telemetry motifs —
tested as clearly less generic-SaaS than Cherry's own rollout. This file ports that
exploration's palette and shape language into Cherry's proven architecture (one neutral
ramp, two surface modes, semantic-token symmetry) rather than inventing new structure._

## Scope of this rework

- **Full replace, rolled out gradually.** These tokens ship app-wide immediately — every
  screen already reads colors/type/spacing through `var()`, so swapping this file set
  re-themes the whole app in one step. Actually restyling each screen's own
  markup/CSS (beyond what free re-theming already covers, e.g. adding `.cut-*`
  treatments) happens format-by-format, not all at once.
- **Paper/stage dual-mode architecture: kept.** Petrol gets its own light "paper" mode,
  not just a single dark theme — same flip mechanic (`data-surface="stage"`), same
  symmetry rule (paper semantic colors are dark tones on white contrast; stage semantic
  colors are light tones on `petrol-950` contrast).
- **Accent: petrol-teal, coffee-cherry meaning dropped.** Cherry's accent was tied to a
  real piece of brand meaning (unripe coffee cherry). This rework trades that for an
  instrumentation/telemetry read (racing HUD, timing displays) — arguably just as
  on-brand for a _scoring_ product, but it is a deliberate meaning change, not just a hex
  swap.
- **Marketing page now imports these tokens directly**, unlike every previous
  identity — see `src/marketing/CLAUDE.md` for why that's a real architecture change,
  not a silent one.

## One neutral ramp, two surface modes (unchanged mechanism)

Still one neutral ramp (`--clr-petrol-50` through `--clr-petrol-950`, near-white to
graphite-black) shared by both surface modes, same as Cherry's cherry ramp was. Paper
uses the light end (organiser dashboard, phone entry); stage uses the dark end
(projector/audience, and the splash/promo screen). Every semantic color still obeys one
rule across both modes — paper-mode semantic colors are dark tones paired with a white
`-contrast`; stage-mode semantic colors are light tones paired with a `petrol-950`
`-contrast` — so `data-surface` still flips the whole palette with zero per-color
exceptions.

Every pairing below is checked against WCAG 2.1 contrast minimums (4.5:1 normal text,
3:1 large/headline text) using relative luminance:

| Pairing                                                     | Ratio         |
| ----------------------------------------------------------- | ------------- |
| `--color-text` on `--color-canvas` (paper)                  | 17.8:1        |
| `--color-text-secondary` on canvas (paper)                  | 13.3:1        |
| `--color-text-muted` on canvas (paper)                      | 9.2:1         |
| `--color-accent` as text on canvas (paper)                  | 7.5:1         |
| `--color-accent-contrast` on `--color-accent` fill (paper)  | 8.1:1         |
| `--color-danger` on canvas (paper)                          | 9.5:1         |
| `--color-success` on canvas (paper)                         | 7.0:1         |
| `--color-warning` on canvas (paper)                         | 6.2:1         |
| `--color-text-secondary` on canvas (stage)                  | 7.2:1         |
| `--color-text-muted` on canvas (stage)                      | 4.5:1         |
| `--color-accent` as text on canvas (stage)                  | 10.4:1        |
| `--color-accent-contrast` on `--color-accent` fill (stage)  | 10.4:1        |
| `--color-danger` on canvas (stage)                          | 6.9:1         |
| `--color-success` on canvas (stage)                         | 9.6:1         |
| `--color-warning` on canvas (stage)                         | 9.1:1         |
| `--color-gold` on canvas (stage — its one real use context) | 8.4:1         |
| `--color-border-card` vs canvas (paper), a 1px edge         | 2.5:1         |
| `--color-border-card` vs canvas (stage), a 1px edge         | 2.7:1         |
| `--color-border-input` vs card surface (paper / stage)      | 4.3:1 / 4.2:1 |
| `--color-accent-tint-text` on `--color-accent-tint` (paper) | 9.0:1         |
| `--color-text` on `--color-accent-tint` (paper)             | 17.1:1        |
| `--color-accent` as text on `--color-accent-tint` (paper)   | 7.2:1         |
| `--color-accent-tint-text` on `--color-accent-tint` (stage) | 7.8:1         |
| `--color-text` on `--color-accent-tint` (stage)             | 13.4:1        |
| `--color-gold` as text on `--color-gold-tint` (paper)       | 4.6:1         |
| `--color-text` on `--color-gold-tint` (paper)               | 17.5:1        |
| `--color-gold` as text on `--color-gold-tint` (stage)       | 6.8:1         |
| `--color-text` on `--color-gold-tint` (stage)               | 14.4:1        |
| `--color-text-secondary` on `--color-gold-tint` (stage)     | 5.8:1         |

`--color-text-muted` on stage sits right at the 4.5:1 floor — same tightness Cherry's own
table had for a couple of pairings. Don't push it any lighter; if a future accent tweak
darkens `petrol-950` further, recheck this one first.

`--color-accent` as text on the **paper** canvas (6.3:1) is deliberately several points
above the 4.5:1 minimum: teal is a lighter-reading hue than Cherry's dark bottle-green at
the same nominal "700" ramp position, so the paper-mode accent (`--clr-teal-700`,
`#065a51`) had to be pulled darker than a naive "just recolor the same ramp slot" swap
would produce. Don't lighten it back toward `--clr-teal-500` for paper-mode text use.

## Accent vs. danger — colorblind safety

Cherry's own danger-500 was pulled deliberately dark (not just hue-shifted) because a
mid-tone red sat within a deuteranopia simulation's confusion distance of Cherry's green
accent. Petrol's accent is teal (cyan-leaning blue-green) rather than green, which is
already further from red on both the protanopia and deuteranopia confusion axes than
Cherry's accent was — but this rework still keeps a real luminance gap between accent and
danger in both modes as a second, hue-independent safety margin (paper: accent luminance
≈0.17 vs. danger ≈0.05, roughly 3x; stage: accent ≈0.52 vs. danger ≈0.32). If a future
tweak narrows either gap, rerun a colorblind simulation before shipping — don't rely on
hue distance alone.

## Shape: the Hybrid rule (Petrol V2)

Petrol V1 set every `--radius-*` to `0`. V2 (owner decision, 2026-11) softens that without
losing the telemetry identity. Corners are sized by the element's role:

| Token           | Value  | Used for                                                                                       |
| --------------- | ------ | ---------------------------------------------------------------------------------------------- |
| `--radius-sm`   | 3px    | tags, badges, chips, inputs, secondary buttons, the live blip                                  |
| `--radius-md`   | 6px    | cards                                                                                          |
| `--radius-lg`   | 10px   | modals and large panels                                                                        |
| `--radius-full` | 9999px | true circles only: spinners and avatars (never a pill or a badge)                              |
| `--bevel-md/lg` | 6/9px  | the soft chamfer on BIG primary buttons (`--bevel-lg` is read by `.btn-bevel`; `-md` reserved) |

`.status-live-dot` uses `--radius-sm`: a machined 3px blip, not a circle. Cards use a 1px `--color-border-card` instead of the old 2px
near-black frame. **Superseded by the Soft pass (2026-12-08, below):** it is now `petrol-300` on paper (2.5:1 against the
canvas, 2.7:1 against the white card) and `petrol-500` on stage (2.7:1 against the canvas), a deliberate step under the
old 3:1 so a card rests on the page instead of boxing it in. The 3:1 rule now belongs to controls only. `--color-border` stays soft
for dividers. Input edges use `--color-border-input` (`petrol-400`, one step darker than the card edge): 4.3:1 against the paper
surface (4.0:1 against the canvas) and 4.2:1 against the stage surface (4.5:1 against the canvas); the old
`--color-border` edge was 2.1:1 (paper canvas), under WCAG 1.4.11.

### Big primary button: the bevel (P2)

One shape, two spellings (`.btn-bevel` lives in `base.css`, loaded by every page; `.btn-lg` in `components.css`, which restates the same declarations):

- `.btn .btn-primary .btn-lg` — the console's big primary button. `components.css` adds the size
  (`min-height` 52px, `--text-md`); the shape comes from `base.css`.
- `.btn-bevel` — shape only, for a call-to-action that is not a `.btn` (marketing, pricing, tour, the
  tools). Use it with the element's own colours and size.

Shape: top-left and bottom-right are chamfered (`corner-shape: bevel round bevel round`, inside
`@supports (corner-shape: bevel)`); the other two corners keep 3px. Both read `border-radius:
--bevel-lg --radius-sm --bevel-lg --radius-sm`, which is also the fallback: a browser without `corner-shape`
shows the same two diagonals rounded at 9px. **Never `clip-path`**: it clips the outside focus ring, which is
why the old `.cut-*` needed a square-while-focused workaround in three places. `corner-shape` shapes the border box,
so the ring follows. `.btn-bevel.btn-bevel` is doubled on purpose so a screen's own one-class `border-radius`
cannot flatten it.

Who gets it: the screen's single main call-to-action only. Console: Start heat, Confirm heat (Cup Taster), Confirm
match (BTC). Public pages: the landing primary action, the pricing tier buttons, the tour's primary links. Tools:
the random selector's DRAW ENTRY and KEEP RESULT, the Brew Planner's primary buttons. Everything else, including the
public header's "Start free", takes `--radius-sm`.

`.cut-lg` (clip-path polygon, `--cut-lg` 16px) survives only for large decorative, non-focusable panels (the
random selector's board frame). `.cut-sm` and `.cut-md` are removed.

## Component states (P2)

- **Press.** `.btn:active` sinks 1px (`--dur-press`) and darkens the fill; hover and colour changes ease over
  `--dur-fast`. Not applied while disabled or busy.
- **Busy.** `.btn[aria-busy='true']` keeps its label and shows a 2px line along the bottom edge that runs under
  motion and is a static bar under reduced motion. `core/dom.js` `setBusyDisabled()` already sets `aria-busy` together with
  `aria-disabled` (it is what every sign-in and save button uses), so those buttons pick it up with no JS change.
  Guess the Bean's `.gtb-btn` has its own look and was not changed.
- **Feedback.** `.screen-feedback` fades and rises 4px over `--dur-base` when text arrives in it (an animation,
  so it also runs for a region that starts empty). The empty-region rule is unchanged: still in the accessibility
  tree, no space taken.
- **Selected.** `.is-selected`, or `.selectable` driven by `aria-selected` / `aria-current`: accent tint, a 2px
  accent edge and a check mark. The tint is only 1.14:1 against the paper canvas, so the edge and the check carry the state.
  The classes are ready; the console's existing selected markers (appShell nav `aria-current`, admin nav, Brew
  Planner step `aria-current='step'`, the heats list) adopt them in P3.

**No shadows** — unchanged. Flat borders and surface steps only.

## Soft pass (2026-12-08)

Owner decision (after comparing the design artifact "Competitor registration: proposed design" with the console): the
console felt harsh, and the cause was not colour or line weight (the palette is the same; the artifact's field edges
were 1.5px, PDS's are 1px) but four things. Comparison page and numbers: `design/soft-pds/` in the project files.

| Part                           | Before                                            | Now                                                                                    |
| ------------------------------ | ------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Paper `--color-canvas`         | `petrol-100` (a mid grey-green page)              | `petrol-50`                                                                            |
| Paper `--color-surface`        | `petrol-50`                                       | white (`--clr-white`), so cards lift off the page                                      |
| Paper `--color-surface-sunken` | `petrol-200`                                      | `petrol-100`                                                                           |
| `--color-border-card`          | `petrol-400` both modes (3.4:1 / 4.5:1 on canvas) | paper `petrol-300` (2.5:1), stage `petrol-500` (2.7:1)                                 |
| `--color-field-bg` (new)       | the surface                                       | paper white; stage `petrol-950`, a step under the card so a field reads as cut into it |
| `--btn-outline-edge`           | `--color-border-strong` (near-black / near-white) | `--color-border-input` (`petrol-400`, 4.3:1 paper, 4.2:1 stage)                        |
| `.form-field-label`            | 12px, uppercase, tracked                          | 14px, semibold, sentence case                                                          |
| `--color-chrome` (paper)       | `petrol-50`                                       | white (still the surface step, so the frame stays distinct from the page)              |

**Kept on purpose:** the 3:1 floor for form-control edges (`--color-border-input`, `--field-edge`; 1.4.11), all text
colours, the teal accent, the gold "live" role, the bevel on big primary buttons, fonts, radii, spacing, the night concept,
and `.tag` (status colour travels on its edge through `--tag-edge`/`--tag-ink`, so softening it is a separate pass).
A card is not a control and its content carries its own edges; `stageMuted.test.js` holds the card edge to a 2.4:1 floor
and the input edge to 3:1. `core/brandColor.js` mirrors the paper surfaces (canvas, surface, sunken), so an
organiser's accent is checked against the new, lighter ones (the engine returns slightly lighter accents on paper).

## Motion

`motion.css` is the one vocabulary: `--dur-press` 80ms (pressed), `--dur-fast` 140ms (hover,
focus), `--dur-base` 220ms (most transitions), `--dur-stage` 420ms (venue-display moments), `--dur-step` 120ms (the stagger inside one reveal),
`--ease-out` `cubic-bezier(.2,.8,.2,1)`. Use these, not a hand-picked pair (16 ad-hoc pairs
existed before V2; they migrate in P2/P3). `base.css` has one global
`prefers-reduced-motion: reduce` rule that cuts every animation and transition to 0.01ms
and stops loops after one cycle. It is a safety net: a looping or decorative animation should
still be written inside `@media (prefers-reduced-motion: no-preference)` so it never runs
under reduce at all (the existing pattern); the global rule covers whatever slips through.

## Accent tint (selected state)

`--clr-teal-50/100` (paper) and `--clr-teal-900` (stage) feed `--color-accent-tint`, with
`--color-accent-tint-text` as the text that sits on it, in both modes (rows in the contrast
table above). A selected or active row uses the tint, not the grey sunken surface. The
symmetry rule holds: paper tint is light with dark text, stage tint is dark with light text.
The classes that apply it are `.is-selected` / `.selectable` (see "Component states").

## Gold tint (the highlight card)

`--clr-gold-100` (paper) and `--clr-gold-900` (stage) feed `--color-gold-tint`, the ground of a ceremonial highlight card (the country page's best finish; a champion). `--color-gold` is the label that sits on it and `--color-text` the body, in both modes (rows in the contrast table above). Same symmetry rule as the accent tint: paper tint is light, stage tint is dark. Gold stays fill and label, never a long run of text.

## Gold on the live bar (2026-11-27)

The landing page's "live now" bar is gold: a gold-tint ground, a 2px gold edge, a gold stamp ("Live now:") and a gold fill Watch button with `--color-gold-contrast` text, and the shared live dot recoloured to gold. Owner decision (Firdaus): a live competition is the one moment the public page wants to stand out from the teal, and gold is the warm, non-alert hue in the system (coral is danger, violet is `is_test`, amber is a state). It is still a fill and a short label, never a run of text, and corners are the token radius, not cut. Do not use gold for any other live-state surface without the same decision.

## `is_test` is violet, and only violet is `is_test` — unchanged

`--color-test` (`#6b21c9`) is untouched by this rework, in either surface mode, for the
exact reason Cherry's own rework left it alone: reserve one hue nothing else in the
palette ever touches. **Never reuse violet for anything else**, regardless of how many
more identity reworks this product goes through.

## Typeface — self-hosted, not system-only

Two of three families change:

- **Chakra Petch** (`--font-display`) — replaces Bricolage Grotesque. An angular,
  technical/telemetry-flavored geometric face matching the racing-HUD register the
  marketing exploration established. Weights 500/600/700 (no 400 — nothing sets
  `--font-display` at regular weight). Ships as three genuinely distinct static woff2
  files.
- **Hanken Grotesk** (`--font-body`) — replaces IBM Plex Sans. A plain, neutral workhorse
  sans that doesn't compete with Chakra Petch's display personality. Google serves this
  family as a single variable-font file across its whole weight range rather than
  per-weight statics; `fonts.css`'s four @font-face rules (400/500/600/700) all point at
  that one file (`hanken-grotesk-variable.woff2`) with a different `font-weight`
  descriptor each — the same technique Google's own CSS API uses for variable-font-capable
  browsers, so it's stored once rather than as four identical copies.
- **IBM Plex Mono** (`--font-mono`) — **unchanged**. Already exactly the right register
  for this identity (technical, tabular, telemetry-adjacent); no reason to replace a face
  that already fits perfectly. Keep every existing rule and file as-is.

**Self-hosted, never linked from a third-party CDN** — this rule is unchanged and
non-negotiable: the app runs at live events on whatever wifi the venue has. Both new
families are SIL Open Font License 1.1 (self-hosting explicitly permitted), downloaded
once from `fonts.gstatic.com` and served from `src/ui/tokens/fonts/`.

## Guidelines

Everything Cherry's DESIGN.md said under **Do** / **Don't** still applies unchanged
(consume tokens, never hand-pick a hex, `--font-mono` + `.tabular-nums` for every score/
timer, `--color-gold` ceremonial-only, `--color-focus-ring` stays neutral, no
third-party font CDN, no new font weight without a real consumer). Two additions
specific to Petrol:

- **Do** reach for `.btn-bevel` / `.btn-primary.btn-lg` for a big primary button, and `--radius-sm` for
  everything small. **Don't** put a `clip-path` on anything focusable.
- **Don't** hand-pick a `border-radius` or a transition duration/easing. Pick the role's
  `--radius-*` and a `--dur-*`/`--ease-out`; if none fits, raise it rather than patching
  locally. `--radius-full` is for circles only.

## Open items

1. `--color-gold`'s exact hue only got a light nudge to sit on the new graphite ramp; it
   wasn't independently re-derived from scratch the way the rest of the palette was.
   Fine as shipped (contrast still checked, see table above), but worth a second look if
   gold ever gets a larger role than today's ceremonial-only usage.
2. Login + Setup are the only console screens actually restyled against Petrol's angular
   shape language so far (from the earlier design-system pilot). Every other screen
   (scoring, standings, viewer/projector, timer, roster, dashboard) still needs its own
   pass — the token layer supports them already (everything reads through `var()`), but
   nobody has verified each screen's specific layout against the Hybrid radii/`.cut-*` yet.
3. Petrol V2 is in progress on its own branch: P1 (tokens) and P2 (bevel buttons, press and busy states,
   selected-state classes, input edges, `.cut-*` retired from buttons) done; P3 (screens, and adopting the selected
   classes) and the drift guard (`tokenDrift.test.js`) are done.
   Existing `--radius-full` pills and badges were moved to `--radius-sm` in P1 so they do
   not turn into pills.

## Petrol V2 P3: surfaces

- **Rank slides and score ticks:** `core/rankMotion.js` (+ `.css`). A format marks a row `data-rank-key`
  (its name) and the cells that can change `data-rank-value` (`markRankRow`); `viewer-shell` (every phone body)
  and `stagePageLoop` (every projector standings page) redraw through it, so rows slide (FLIP, `--dur-stage`,
  `--ease-out`) and changed numbers tick in. Reduced motion: no motion, instant update. A key that appears twice
  is not animated. Cup Taster and BTC use it; Throwdown has no standings list yet and uses it unedited when it does.
- **Count-up and champion reveal (shared projector motion):** a standings cell whose first number changes counts
  that number up (`core/countUp.js`, opt-in with `data-rank-value="count"`, which `renderStandingsTable` sets on
  every non-position cell): "12 pts" goes 9, 10, 11, 12 with "pts" held still, "6/8" counts the 6. Times, decimals
  and cells with markup still tick. A table that comes back after a result and rank moment counts from the numbers the room last saw (the display's `rankMemory`). The cell already holds the true number, the
  climb is an `aria-hidden` overlay for one `--dur-stage`, and a timer always restores it. The champion screen's
  label, name, score and podium rise in one after another (`core/stageChampionReveal.js`, called once from each
  format's champion `mount`; the class drops at the end so an in-place republish never replays it). Both are
  decoration: no motion under reduced motion, nothing waits on them, and a winner is only ever on screen once the
  format's own selector says the event is decided.
- **Loading placeholder:** `core/skeletonBoard.js` draws a board-shaped placeholder under the "Connecting…" card,
  in the `connecting` phase only. Dashed hollow outlines, never animated, `aria-hidden`; the TEST banner host is
  untouched.
- **Live blip:** a 4s opacity breathe (`.status-live-dot`, `.stage-band-live-dot`), not a 2s blink. A lost
  connection already reads differently: "Reconnecting…" in the danger colour, no dot, and the holding card.
- **Names:** long names in the phone standings (Cup Taster, BTC) and the projector table are cut with an ellipsis,
  the "(tied)" beside them never is; stage titles use `text-wrap: balance`.
- **Colours:** `colors.css` gained `--clr-white`, `--clr-black` (paper and ink for print) and
  `--clr-chart-1..8` (the categorical chart palette). Behind the Seduh (`bts/index.html`) links the tokens like any
  other page since 2026-11-09 (it used to keep a copy in `public/bts/`), so `src/marketing/bts.css` is drift-guarded.
- **Motion exceptions** (named, deliberately not on the tokens): ambient loops (Guess the Bean
  float/bob/spin, the live blip's 4s breathe), the Guess the Bean
  celebration (pop, confetti, burst), the splash intro, the landing demo's wifi drain (scripted, `eventDayDemo.js`), and stepped animations (Random
  Selector flip, timer blink).

## Public pages: shared primitives

The public pages (landing, pricing, tour, trust, results, community hub, the public header and footer) once drew
their own tags, cards, toggles, buttons and live dots, so Petrol V2 reached the console and skipped them (a "BASIC
FREE" tag stayed square). They now draw from **one** definition each, in `base.css`, the file `index.css` loads on
every page. Not `components.css`: that file is not on the public pages on purpose (its header says why: they style
their own `.form-field` and `.screen-feedback` names), and its `.btn` carries the console's busy and press states.

| Class                             | Is                                                          | Corner | Used by                                                                                            |
| --------------------------------- | ----------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------- |
| `.tag` `.tag-solid` `.tag-dashed` | small mono label; `--tag-edge` / `--tag-ink` recolour it    | 3px    | landing tier tags, pricing "Planned", community status, footer version                             |
| `.panel`                          | the card edge, shape only (1px `--color-border-card`)       | 6px    | pricing cards and rows, tour cards/photo/board, community cards, results card/table, landing plate |
| `.icon-frame`                     | framed square for an icon or index; `--frame-edge` / `-ink` | 3px    | tour numbers, icons and cups, community note mark and instrument                                   |
| `.menu-toggle`                    | hamburger button, 44px                                      | 3px    | landing nav and the public header                                                                  |
| `.action` `-primary` `-outline`   | button-shaped link, accent fill or edged                    | 3px    | landing actions, header "Start free", pricing/tour links, results sheet button                     |
| `.status-live-dot`                | the live blip (already shared)                              | 3px    | landing live bar, public header                                                                    |
| `.btn-bevel`                      | the big call-to-action shape (already shared)               | bevel  | with `.action-primary` on the main CTAs                                                            |

`.card` (components.css) and `.panel` carry the same two declarations, `border` and `border-radius`; a test holds them
equal, so a card and a pricing card cannot drift. A page adds only layout and, where it must, a variable
(`--tag-edge: var(--color-success)`); it never restates the border, fill or corner.

**Stays square, on purpose:** full-bleed page bands and roots, the header bar and mobile menu panel, the landing ticker,
live bar and edge-to-edge format rows, the printable results sheet, a flag glyph and decorative fills. A rounded
corner on something that touches both screen edges reads as a bug, not a style. These are the `SQUARE_ALLOWLIST` in
`tokenDrift.test.js`, each with its reason.

## Feedback ladder (Petrol Kaizen P4)

One answer for each way the app talks back. Pick the lightest step that is still safe. The parts are `core/feedback.js`
(the scripted ones) and `src/ui/tokens/feedback.css` (imported by `index.css`, so every page that loads the tokens has
them; the buttons are the parts' own `.fb-btn` because Guess the Bean, the Timer and Behind the Seduh do not load
`components.css`). Paper and stage modes come from the tokens, so a `data-surface="stage"` ancestor flips them. No
shadows, Hybrid radii (`--radius-sm` buttons and strips, `--radius-md` boxes, `--radius-lg` the dialog), and the
global reduced-motion rule turns the entrance off.

| Step               | Part                                                      | Use it for                                                                                         | Never for                                                                         |
| ------------------ | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 1 inline line      | `.screen-feedback` (`setFeedback`), `.form-field-error`   | Validation, "saving…", a failure, under what caused it                                             |                                                                                   |
| 2 toast            | `toast(message)`, `.toast`                                | Routine success only: "Cupper added". About 3 s, a polite live region                              | **Errors** (a toast is gone before it is read) and anything that needs a decision |
| 3 confirm in place | `confirmInPlace(trigger, opts)`, `.confirm-panel`         | An action that can be undone or done again: lock, redraw, remove a match                           | A permanent delete                                                                |
| 4 dialog           | `confirmDialog(opts)`, `.dialog` on the native `<dialog>` | **Only** a permanent delete: erase a test event's roster, delete guesses, lose a one-time password | Anything with an undo                                                             |

Not yet migrated (follow-ups, not part of P4): the five screens that keep their own in-screen toast (`showToast` in the
BTC matches, standings, setup and bracket screens and Guess the Bean setup) still show errors in it and move focus onto
it; they should move to `toast()` for success and to an inline line for errors. The Cup Taster, Throwdown, Team and
Events screens keep their older inline confirms (`#confirm-finish-*`, `#team-confirm-*`).

Rules every confirm follows: the title names the consequence and the body says how to undo it (or that it cannot be);
focus starts on **Cancel**; Escape closes (and a panel returns focus to its trigger); the trigger carries
`aria-expanded` / `aria-controls` while a panel is open; and when the event is `is_test` the violet **Test event** strip
(`.feedback-test`, `--color-test`) shows at the top, because violet means `is_test` and nothing else. A format passes
`isTest` and words; it never names a format to the part. The panel opens after the trigger's parent (or `anchor`), so
it sits beside the button, and pressing the same trigger again closes it. `window.confirm` is banned in `src/` by
`tokenDrift.test.js`.

**Field states** are on the existing `.form-field` / `.field-input` (`components.css`): a hint is `.form-field-hint`;
an error is `aria-invalid="true"` on the input (a 2px `--color-danger` edge) plus a `.form-field-error` message that has
its own "!" mark, so colour is never the only cue, and the error hides the hint (put the hint after the input);
`readonly` is a dashed edge on the sunken fill; disabled fades to `--opacity-disabled` (0.5, one value for every
disabled control; it was 0.6 in four places and 0.42 in one).

**Empty** is `.empty` with `data-kind`: `first-use` (a "+", says what to do), `done` (a tick, nothing needs doing),
`no-results` (a "?", says what was looked for). `emptyState()` builds one. It replaced six local classes. One of the
six, `.app-shell-context-empty`, was not an empty state at all but a layout flag on the header's context row, and is
now `.app-shell-context-idle`.

## Vocabulary (Petrol Kaizen P5)

Five small parts every screen used to draw for itself. Styles are `src/ui/tokens/vocabulary.css` (imported by
`index.css`, so every page that loads the tokens has them); the builders are `core/vocabulary.js` and `core/tablist.js`.
Paper and stage come from the colour tokens; no shadows, Hybrid radii, no `clip-path`.

| Part      | Markup                                                                               | Rule                                                                                                                                                            |
| --------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.status` | `statusMark(state, label, { light })`: `<span class="status" data-state="live">Live` | One mark and a label, `--radius-sm`, never a pill. The **shape** is a cue as well as the colour. Stroke by default, `.status--light` for a quiet fill.          |
| `.tabs`   | `buildTablist({ idBase, label, tabs, selected, onSelect, panel })`                   | `role="tablist"`/`tab`/`tabpanel`, roving tabindex, ArrowLeft/Right (wrap), Home, End, automatic activation. Selected tab = the surface plus a 2px accent edge. |
| `.stat`   | `buildStat({ label, value, unit, sub, tone })`, in a `.stats` grid                   | Label, figure in mono with `.tabular-nums`, sub-line. `data-tone="ok\|warn"` is a start edge; the sub-line says it in words.                                    |
| `.meter`  | `buildMeter({ label, done, total, active, valueText })`                              | `role="meter"` with `aria-valuenow/min/max` and a sentence in `aria-valuetext`. `.meter-fill` solid, `.meter-active` hatched.                                   |
| `.steps`  | `<ol class="steps">`, `<li data-state="done">`, `<li aria-current="step">`           | A counter number; done gets a check; the current step has a tint **and** a 2px accent edge. A step that navigates holds a `.steps-link` button.                 |

**Status states and shapes:** `live` filled square that breathes (the base.css 4s blip, only under
`prefers-reduced-motion: no-preference`), `queued` hollow, `done` check, `attention` "!", `failed` cross, `offline`
dashed hollow, `test` violet stripes (`--color-test`, solid in both variants; the only violet in the vocabulary, per D9).
The label is the accessible name and the glyph has an empty alt. The kit's own words map through `kitState()`:
not_started to queued, in_progress to live, done to done, blocked to failed, waiting to offline (dashed), and a
warning's error/warning/info to failed/attention/queued. `.status--light` is for the surface colour only (on the paper sunken fill its tint is under 4.5:1). A long sentence does not go inside a mark (it never wraps):
put the mark first and the words beside it.

**Migrated onto the parts:** the organiser kit (`runSheet` phase tags and progress bar, `eventWarnings`,
`groupedMatchList`; `.ok-tag` and `.ok-bar` are gone), the audience chrome (`viewer-shell`: Live, Not live, Reconnecting
as live, queued, offline), the admin console's badges, Cup Taster's dashboard live line and "Confirmed" heat label, Brew
Planner (the cheat-sheet views are a real tablist, the five-step stepper is `.steps`, the verdict tiles are `.stat`,
the "covered" and "short by" pills are `.status`). The urgent ring that was written three times (viewer, the console's timing screen,
the standalone Timer) is one rule, `.countdown-cue` in `core/countdownDisplay.css`.

**Left as they are, on purpose** (each is listed with its reason in `LEFT_AS_IS` in `tokenDrift.test.js`): status
_lines_ of words (`ok-live-status`, `audience-links-status`, the tour and results status text, `standings-status`
column), interactive chips (the header sync chip, Brew Planner and Behind the Seduh filter chips), the splash credit
pill, the station letter badge and Guess the Bean's pills, and a few name chips whose state is already in their words
(`viewer-heat-chip`, BTC and Throwdown stage chips, Guess the Bean's session status): candidates for a later pass.
Guess the Bean's start countdown (`.gtb-display-countdown`) is a 3-2-1 splash, not a clock, so it is not moved onto the
countdown element. There is no standings view switch in the app today, so nothing there moved onto the tablist.
The BTC run sheet's phase cards stay cards (they hold a count, a reason and an action); their state tag and progress
are the new parts, and the current phase keeps `aria-current="step"`.

`tokenDrift.test.js` guards this (no allowlist for the tab rule): a CSS class or `className` containing badge, status,
chip or pill must be on `LEFT_AS_IS` with a reason or it fails (and a stale entry fails), and `role="tab"` may be written
only by `core/tablist.js`.

## Token layers and density (Petrol Kaizen P6)

Three layers, each reading only the one below (Ant Design's seed, map and alias, in Petrol's words):

| Layer    | Where                                       | Names                                                            | Holds                                          |
| -------- | ------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------- |
| ramp     | `colors.css`, `spacing.css`                 | `--clr-teal-700`, `--clr-petrol-400`, `--radius-md`              | the raw values                                 |
| semantic | `colors.css` (paper and stage), `field.css` | `--color-accent`, `--color-border-input`, `--radius-sm`          | what a value means; `data-surface` flips it    |
| role     | `roles.css` (imported by `index.css`)       | `--btn-primary-bg`, `--field-edge`, `--box-edge`, `--radius-box` | what a **part** uses; a bare `var()`, no value |

A role token is a renaming layer: it never holds a literal and never aliases another role, so a part moved onto one
renders the same pixels (checked in a real browser, old tokens against new, over the preview and a synthetic page with
every part in paper, stage and a branded subtree; `roles.test.js` resolves each role through the ramp in both modes).
Change what "a primary button" looks like in one line of `roles.css`, not five files.

**Radius by role** (daisyUI's names): `--radius-field` (something you press or type into: button, input, inline
message), `--radius-selector` (a mark that shows state or choice: tag, status, tab, step, meter, live blip),
`--radius-box` (card, panel, tile, confirm panel, empty state), `--radius-dialog` (the `<dialog>`). Today they are 3, 3,
6 and 10px, the Hybrid values above. The semantic `--radius-sm/-md/-lg` stay (the bevel and the screen sheets read them).

**Colour roles:** `--btn-primary-bg/-fg/-hover`, `--btn-danger-bg/-fg`, `--btn-outline-edge`, `--field-edge`,
`--field-edge-error`, `--box-edge`, `--selected-bg/-fg/-edge`. Add one when the same semantic colour is repeated for the
same job in several files; do not add one for a value a single part uses. Violet is never a role: `--color-test` is read
directly, and only for `is_test`.

**Why the colour roles are declared three times.** A custom property that is a `var()` resolves where it is declared, and
the resolved value inherits. Declared on `:root` alone, `--btn-primary-bg` would stay the paper accent inside a
`data-surface="stage"` subtree (the stage block re-points `--color-accent` on the descendant only). So `roles.css`
declares the colour roles on `:root, [data-surface], [data-brand]`: every element that can re-point a semantic colour,
including an organiser's brand colour (`core/brandSlot.js` sets the accent on a surface-owned node and writes
`data-brand`). The radius roles do not depend on a surface and sit on `:root`.

**Density: `data-density="compact"`** (`density.css`), the way `data-surface` flips colour. A screen's root writes the
attribute and everything inside gets tighter padding, gaps and table cells. **Opt-in per screen, no global switch**: it
is written only by the three screens that need it (the BTC matches screen, the BTC standings screen with its cut
table, the Cup Taster heats screen), never on `<html>`, a page or `:root`. Measured in the harnesses: a Cup Taster heat
card 215 to 183px and the screen 1310 to 1180px at 820px wide; the BTC matches screen 4657 to 4112px at 360px; a kit
match row 123 to 58px at 820px (a round of eight matches gives back about half a screen).

- **The floor.** Compact never trims a control. `--tap-target-min` (44px) is defined once (`spacing.css`) and not
  redefined; `density.css` sets no `height`, `min-height` or `block-size`; and a `[data-density]` rule anywhere may set
  only padding, gap and `margin-top`/`margin-block-start` (and `--density-*` values). Every `.btn`, `.field-input` and
  checkbox label keeps 44px, so a row is shorter only by the space around its content. `tokenDrift.test.js` fails on
  anything else.
- **Where the rules live.** The tokens (`--density-stack`, `-card-pad`, `-row-pad-y`, `-row-pad-x`, `-cell-pad`,
  `-gap`) are in `density.css`; the overrides for the shared parts (screen container, `.card`, the organiser kit) are
  the last block of `components.css`; a format's own parts (a heat card, a standings table) add their own rule in the
  format's stylesheet, reading the same tokens, so `core/` never names a format's class.
- **Not touched:** the modal `<dialog>` and the feedback parts, the projector and phone audience surfaces (a venue
  display is read from across a room; compact is for the hand-held organiser and judge views), and the 360px stacked
  table layouts (they have their own spacing).

## Figma review fixes (2026-11-24)

An outside design review (Figma) was checked against the code. Most of its gaps were already built (role tokens P6,
feedback ladder P4, the tap-target floor, sync state); three were real and are fixed here.

**Stage muted text.** `--color-text-muted` on the stage surface was `petrol-400` (4.46:1 on the canvas, 4.16:1 on the
surface: under 4.5:1). It is now the new ramp step `--clr-petrol-350` (`#82938f`), between 300 and 400:

| pairing (stage)                                     | before | after |
| --------------------------------------------------- | ------ | ----- |
| muted on `--color-canvas`                           | 4.46   | 6.01  |
| muted on `--color-surface`                          | 4.16   | 5.60  |
| muted on `--color-surface-sunken`                   | 3.76   | 5.07  |
| muted on `--color-gold-tint` (the leader highlight) | 3.59   | 4.84  |

It stays quieter than secondary text (`petrol-300`, 7.2:1 on the canvas), so the hierarchy survives. Card and input
edges stay `petrol-400` (4.46 and 4.16 on the canvas and surface: above the 3:1 non-text floor). Paper is unchanged.
`stageMuted.test.js` holds all of this: 4.5:1 on every stage background, about 5:1 of margin on the canvas and surface,
muted quieter than secondary quieter than body, and the 3:1 border floor.

**Freshness on the audience display (`src/core/freshness.js`, mounted by `core/viewer-shell.js`).** A venue display
must never show old results as if they were live. Rule: while results are on screen there are only two honest states.
_Fresh_: a quiet "Updated HH:MM" (muted text, top right, not announced). _Lost_: a full-width bar, "Connection lost
— showing results from HH:MM", with the attention mark (a shape) and words, a warning edge, `role="alert"` so it is
spoken once; the results stay on screen under it and the display's own Live marker is hidden
(`[data-freshness='lost'] .stage-band-live`), so "Live" is never unqualified during a known interruption. Lost means
the realtime channel dropped OR nothing has been heard from the server for 90 s (`STALE_AFTER_MS`). A silently dead
socket gives no error, so the shell re-reads on a 30 s heartbeat (`HEARTBEAT_MS`); one failed beat is not an outage,
three are. The heartbeat redraws nothing when the row is unchanged, and its timers run only while results are on
screen. "Results from" is the session's `snapshot_at`; "Updated" is the last good read. Before the first successful
read there is nothing to keep, so the old "Connection lost" holding card still shows. Sizes come from `--stage-unit`
(capped by `vw` so a portrait window stays sane); stage tokens only; no animation, so reduced motion needs nothing;
`is_test` violet stays in its own banner above and the bar never uses violet. Because it lives in the shell, Cup Taster,
BTC and Throwdown get it and a new format gets it with no edit. The phone view shows the same bar.

**Reset is never beside Stop.** The only timing surface that put a reset next to its start-stop control was the
standalone Timer tool (Pause/Resume next to Reset). Reset is now its own row, a full `--space-6` below Pause/Resume, and
while a run is in progress or paused it asks first through the feedback ladder (`confirmInPlace`, step 3: in place,
never `window.confirm`, never a dialog), "The time left on this run will be lost." Idle and expired runs reset in one
tap. The 44px floor holds. Checked and left unchanged: Cup Taster's timing screen has Stop but no reset or clear
control (a wrong time is corrected through the manual-time editor, which already confirms), and BTC and Throwdown have no
timer controls of this kind.

## Night console and console parts (2026-11-26)

From the BTC event dashboard concept (an organiser console at night, built on Petrol), four additions and one rule. No existing
screen changed; the BTC dashboard thread is the first consumer.

- **`--color-chrome`** (with ramp step `--clr-petrol-975`, `#070a0b`): the ground of the console's side menu and top bar. Stage:
  one step under the canvas, so the frame is the outermost layer at night. Paper: the surface step. Text, secondary, muted and
  accent hold 4.5:1 on it in both modes (`consoleChrome.test.js`). Nothing else reads `--clr-petrol-975`.
- **The organiser console at night is `data-surface="stage"`**, not a third mode. Before this, stage meant the projector and the
  audience; it now also serves a hand-held console in a dark hall. The 360px stacked tables and compact density apply as before.
- **`--tracking-caps`** (`0.14em`) and **`.eyebrow`**: the mono uppercase muted label above a heading, a table head, a stat or a
  section (`--text-2xs`, so 12px, not the concept's 11px). `.ok-next-kicker` stays as it is.
- **`.queue`**: the "needs you" list. `<li>` = a 4px severity edge, `.queue-title` and `.queue-detail`, one `.btn.btn-outline`.
  Default edge is the accent; `data-severity="attention"` is the warning colour and the item must also carry a `.status` mark with its word (the edge is colour only, and forced colours flattens it). **No gold**: the concept drew a tie in gold, but
  gold is ceremonial, so it is dropped. The edge is a background, so forced-colours keeps it with `CanvasText`.
- **`.runsheet`**: an `<ol>` of phase cells, each an `.eyebrow` (with the state in words), `.runsheet-title`, a `.meter` and
  `.runsheet-detail`. The current cell is `aria-current="step"` and takes the selected tint. The sibling of `.steps` for a phase
  with its own progress; cells reflow with `auto-fit`.
- **`.cutline`**: a labelled dashed rule in the accent between two ranks (the cut to the top 8).

Not taken from the concept: the faint grid behind the hero (decorative), a per-viewer accent picker (`data-brand` already
exists), cut-corner buttons (`.btn-bevel` on the primary only, as before), and a small button (`.btn` already keeps 44px; there is
no `.btn-sm` and the concept's `.sm` is not added). All pairings above are in `consoleChrome.test.js`; the live preview has a
"Console parts" section in paper and stage.

## Audience match list: result rows and collapsible rounds (2026-11-27)

From the Throwdown phone view, where the first pass (a one-line result with a score badge, 4.30.5) read as too condensed for a loud
room at arm's length. Three parts in `vocabulary.css`, built by `core/vocabulary.js`, so Cup Taster, BTC and any later format's
phone and projector views take them instead of drawing their own. Throwdown is the first consumer.

- **`.result-row`** (`buildResultRow`): a decided match as a scoreboard. The winner is a band in the selected tint with a mono
  "Winner" eyebrow, the name in display type and the winner's number big on the right; the loser is a plain row below with theirs.
  Names wrap in full, never cut. The number is the winner's own count (never the bracket's side order, which is how "0 to 1" was
  printed). A walkover or bye has no numbers: pass `note` and the word stands where they would, smaller (`data-word`). Colour is a cue
  only: the word "Winner" and the numbers carry it.
- **`.match-block`** (`buildMatchBlock`): a match with no result yet. One competitor per line, "vs" between, then a note in words
  ("Being decided", "Judges scoring").
- **`.round`** (`buildRound`): a collapsible section whose header tells one round, stage or day from the next. A native `<details>`
  (keyboard, screen reader and find-in-page work with no script), the `<summary>` is the header: an `.eyebrow` ("Round 2 · Now"),
  `.round-title`, a mono count ("2 of 4") and a drawn chevron. At least 44px tall (`--tap-target-min`), a hairline under it when
  open. `onToggle` lets a screen that rebuilds on every live update remember what the person opened or closed. Roles only for
  radius, selected tint for the winner band, flat (an edge and a tint), forced-colours keeps a border.

Rule of thumb for any list of matches on a phone: the result is read first, so the name and the number are the two biggest things
on it; everything else is quiet. Tested in `core/vocabulary.test.js` and `throwdown/surfaces.test.js`.

## Petrol RON 98: the field, the arches and one gold line (2026-12-24)

Codename **Cruise** (owner, 2026-12-25): same power, less noise. Owner direction for V6: Seduh no longer has to shout to be noticed. It should read as ready, tested and able, and keep
some of its edge. So the edge moves out of loud lettering and into three things only Seduh has: its green, its mark and
its scores. No existing token changed value. It is on every screen of the site since 2026-12-25, for release 6.0.0; emails and the Android widget still have the old look.

| Before (RON 95)                                              | From RON 98                                                                               |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| Uppercase bold headlines, accent words in teal               | Sentence case, semibold, one colour (`.page-title`, `.name-title`)                        |
| Mono uppercase kicker above most headings                    | None by default. `.eyebrow` stays for table heads, stats and run-sheet cells              |
| Grid backdrop and golden-ratio rings behind a header         | The logo's arches (`core/arches.js`) on a green band                                      |
| Gold for podiums, live, and as decoration (rings, underline) | Gold means **live now** or **won** (a podium, a champion, a career of them). Nothing else |
| Several moving parts on a page                               | One moment per screen, always caused by something real                                    |

- **`data-surface="field"`** (`field.css`) is the third surface, beside paper and stage. It re-points the same semantic tokens, so
  buttons, tags, fields and tabs work on green unedited. Wrap a page's opening in
  `<header class="field-band" data-surface="field">`. One per screen, at the top; content goes on paper or stage below.
  Inside a night page it drops to a deeper green by itself.
- **On the field the accent is paper.** The primary button is the one light thing on the band. Do not put a teal button
  there.
- **`--color-arch`** is the arches' tone. Every ink holds 4.5:1 on the arches as well as on the ground, because
  headlines cross them; `fieldSurface.test.js` holds that by day and by night. Do not lighten the arches without it.
- **`.win-line`** is the gold stroke under the name that won. One per screen. It draws once (`--dur-draw`).
- **`sweepArches()`** runs one sweep of light through the arches. Call it when a result goes out or a connection comes
  back, never on a timer and never on load for decoration. The passing light is brighter than the
  4.5:1 rule allows (about a third of a second at its peak), so sweep only when nothing on the band must be read that instant.
- **`--clr-gold-300`** is gold on the field (`--color-gold` picks it there); `gold-500` is only 3.5:1 on the day green.
- **`--text-page` and `--text-name`** are fluid. `--text-name` is for a person or a winner, never a page's title.

**Where it goes.** Main page: the loudest, with a playable demo. Public sub pages: a slim band and one small moment.
Organiser and admin screens: a slim band holds the screen's title (taller on a dashboard, with the next step), and the body under it is open and calm (below). The projector keeps the
stage surface: a hall screen needs dark, not green. What it takes from RON 98:

- **Open, not boxed.** A match side, a station, a bracket slot or a row has one rule along its top, no box. Names are in the
  display face and take the room the box used; labels are sentence case.
- **Gold is the Live dot, the line over the side that won, and the champion** (the tie-break chip stays gold: it says who won). The
  word "Live" is plain ink.
- **The arches are for the champion and the splash only**, at 10% of the accent over the canvas, so the last screen of the night is
  the one that looks different. `renderScreenFrame({ arches: true })`; they sweep once with the reveal, then stand still.
- **"Updated 13:31" sits under the footer**; the "connection lost" bar stays at the top.

**The open body** (organiser, admin, judge, tools and forms). A box round every section made the screens look like any console, so:

- **A section is a rule and a large heading on the page itself**, not a card. Rows are ruled; names are large; labels are sentence case.
- **One filled button leads.** A row's own actions are quiet underlined words. A decision between two (Approve or Reject) keeps its button edges.
- **Tabs carry a green underline.** On a phone a table row reads as a name with its figures under it.
- **Long, rarely used parts fold.** "Share with your audience" on Events is an accordion: native `<details>`, one open at a time.
- **Look only.** Moving to it changes no control, label or reading order. Files: `core/screenBand.css`, `core/openScreens.css`,
  `core/openBody.css`; `admin.css` for the console; how a screen joins is in `CONVENTIONS.md`.

**Finishing rules** (added 2026-12-28, after a review against twenty common signs of a careless interface):

- **Nothing moves while a page loads.** Hold the space of what is still to come (`/bts/` holds the header's height) or draw its
  outline: hollow, still, `aria-hidden` (`podiumOutline` on Results, `core/skeletonBoard.js` on the audience screens).
- **No emoji as icons.** Draw one line weight in the text's own colour (`core/holdingIcons.js`). Guess the Bean keeps its own.
- **A row that opens something opens from anywhere on it**, with its own controls above that link (Events).
- **A button says what happens**: "Send my scores", "Yes, make owner". Never a bare Submit or Confirm.
- **Messages are sentences.** No long dash to join two; a full stop does it. The test banner keeps its fixed words.
- **A coloured stripe at the side means something to act on.** Never decoration.
- **Reuse a text size** before adding one between two others.

**A band that holds paper or stage objects** (the landing page's tablet and phone) puts `data-surface="field"` on each piece
of the band, not on the band itself, so those objects keep the page's own day or night surface.

**Offline** is the landing demo's own state, not a surface: `.is-offline` on its band drains the green to graphite with broken
arches (`src/marketing/eventDay.css`). It stays on that page.

**The public header on the field** is `buildPublicHeader({ onField: true })`: sentence case, and its "Request access" is an
outline because the page's own button is the band's one light thing. It stays at the top of the screen. At rest it has no
fill, so the arches show behind it; once the page scrolls under it the bar is solid field green (day or night) with a
hairline. Its band needs `z-index: 20`, and anything else that sticks to the top starts at `var(--public-header-height)`.
Links that jump down a page need nothing: the page's `scroll-padding-top` already clears the bar.

**The bands built on it.** Reuse one before drawing another:

| Band                                 | For                       | Its one moment                              |
| ------------------------------------ | ------------------------- | ------------------------------------------- |
| `marketing/pageBand.js`              | Public sub pages          | The page's own first content, passed in     |
| `core/dashboardBand.js`              | Event dashboards          | None: the next step and its button          |
| `core/viewerHero.js`                 | Audience phone            | `.win-line` under a new result, once        |
| `core/registrationFormScreen.js/css` | Registration form         | The arches sweep when the entry is accepted |
| `core/screenBand.css`                | Organiser working screens | None: the screen's own title                |
| `toolChrome.js`                      | Free tools                | One live figure, where the tool has one     |
| `admin.css` (`.adm-head`)            | Admin console             | None: the screen's own title                |

- **Gold on the phone view needs `won: true`.** Someone in front is not a winner: name them in the plain ink.
- **`.status[data-state='live']` is gold on the field**, because the accent there is paper.
- **A short band and an open phone menu:** `.field-band` clips its arches, so while the menu is open it stops clipping and
  hides them (`base.css`). A band needs a `z-index` above the content below it.

**Retired:** the compact header and its rings. So are `.page-hero`, its grid and its kicker, with the country pages' move to
the band: every public page now opens on it.

## Drift guard

A second check covers the public pages (`src/marketing/*.css`, `src/community/communityHub.css`). It is a heuristic,
not a parser: a rule that paints a box (a `border` shorthand with a line style, or a `background`) and sets no
`border-radius` fails unless the page's JS writes that class beside a shared shape class (`pricing-card panel`), and a
painting rule whose last class is named like a primitive (`-tag`, `-badge`, `-chip`, `-pill`, `-dot`, `-toggle`,
`-mark`) fails as a local copy. State rules (`:hover`, `:focus`), pseudo-elements and `border: 0` are skipped. Square
things go in `SQUARE_ALLOWLIST` (file, selector chain, kind, reason; exact both ways).
`src/marketing/sharedPrimitives.test.js` checks the markup really carries the shared classes.

`src/ui/tokens/tokenDrift.test.js` fails CI when a stylesheet outside this folder (every `*.css` under `src/`, and
the inline `<style>` of HTML pages; not `design/` or `*.preview.html` dev harnesses)
writes a raw colour (hex, `rgb()`, `hsl()`), a `border-radius` length that is not `var(--radius-*)`,
`var(--bevel-*)`, `0` or `inherit`, a time or easing literal in `transition`/`animation`, or a
`clip-path: polygon()`. Known gaps: longhand `animation-delay`/`transition-delay` (stagger offsets), named and modern colours (`white`, `oklch()`), and values hidden behind a custom property are not checked. For a translucent token colour use `color-mix(in srgb, var(--clr-white) 8%, transparent)`.

A fourth check guards the role layer and density (Petrol Kaizen P6). The token parts (`components`, `base`, `feedback`,
`vocabulary`) must not read `--radius-sm/-md/-lg` directly (strict, no allowlist) and must read a role-covered semantic
colour (`--color-border-input`, `--color-border-card`, `--color-accent-hover`, `--color-accent-contrast`,
`--color-accent-tint`, `--color-accent-tint-text`, `--color-danger-contrast`) only where `COVERED_COLOUR_READS` lists it
with a reason (a mark's own ink, a flag's edge). The screen, tool and public sheets (22 files, 71 reads) are a **ratchet**,
not a licence: `DIRECT_RADIUS` pins each file's count, exact both ways, so a new direct read fails and a file that
migrates must lower its number; the public `bts` and `results` pages (with its print sheet) and the standalone tools
carry their reason. New work takes the role token. The disabled-opacity rule now also covers `.is-disabled`,
`.disabled` and `[data-disabled]`. The density rules above are checked here too, along with the "written only on a
screen root" rule.

A third check, with no allowlist, guards the feedback ladder: no `window.confirm(` or `confirm(` in `src/` JavaScript, no
CSS class or `className` ending `-field-error` or `-empty` other than the core `.form-field-error` and `.empty`, and a
rule for a disabled control (`:disabled`, `[aria-disabled]`, `[disabled]`) may only set `opacity` to
`var(--opacity-disabled)`.

To allow a value, add an entry to `ALLOWLIST` in that file: the file, the kind, the full selector chain, the exact
literal, and a reason (ideally a named exception above; two Guess the Bean entries, the spinner and the display countdown, are allowlisted on judgment and not yet named there). Entries are exact (a second copy of the value in the
same rule fails, and an entry that stops matching fails), so prefer a token to an entry, and add a token when
several screens need the same value.

## Live preview

`src/ui/tokens/preview.html` renders every token — the field band by day and by night, palette swatches for both surface
modes, the type scale, spacing/radius, buttons (big bevel, busy, disabled), the selected state, inputs and feedback, the feedback ladder (toast, confirm in place, dialog, field states, empty states, in paper and stage), the role tokens as the browser resolves them in paper and stage, compact density next to normal (with the measured row and button heights), the decorative `.cut-lg`, a mock scoreboard using
`.font-mono-score`, and the `is_test` banner. Open it via the dev server (`npm run dev`,
then navigate to `/src/ui/tokens/preview.html`) when changing any token value.

## Night mode is app-wide (9 Dec 2026)

The console's night look (`data-surface="stage"` on `<html>`) now follows one rule on every console screen: this device's saved
choice, else the device's colour scheme, else day. One compact switch lives in the shell menu. How to roll a screen onto it,
the checklist and the traps are in `CONVENTIONS.md`, "Night mode: one theme for every console and dashboard".
