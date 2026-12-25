// Cup Taster viewer body (handoff §14 T5.3/T5.4, listed in the module table
// as "Standings + heat status, mounted into viewer-shell"). This is the
// content `core/viewer-shell.js`'s own `renderBody` callback plugs in once
// a `live_sessions` row has real content — a standings table for the
// current stage, an active-heat panel (status + per-cupper chips + a live
// countdown for a running app-timed heat), and a short list of recently
// completed heats. The PHONE view's body (T5.4); the projector used to reuse it unedited and
// has had its own body (projectorBody.js, built on core/stageDisplay.js) since 2026-10-08, which
// still reads the helpers exported below (cupperStatus, showsCountdown, isNoClockHeat) so both
// apply the same rules. Ported from the shape v4.x's
// own `rAudienceLbHTML`/`rAudienceHeatHTML` established (that app's Cup
// Taster audience view was only ever an operator-device overlay, never a
// standalone live surface — the content SHAPE carries over, nothing about
// how it was delivered does). The live countdown (T5.3's own addition) is
// the concrete answer to the handoff's cross-surface AC — "prove organiser,
// projector, and phone all agree on remaining time" — reusing
// `core/countdown.js`'s own organiser/projector/phone-agnostic engine and
// `timingScreen.js`'s established tick pattern verbatim.
//
// `live_sessions.payload`'s shape is this module's own contract — nothing
// else in this codebase builds this payload yet; that's real-data wiring,
// deliberately out of this task's scope (matching T5.1/T5.2's own
// logic/shell-only precedent):
//
// {
//   stage: null | { kind: 'prelims'|'semis'|'finals', ordinal, setCount },
//   standings: [{ position, displayName, numCorrect, totalElapsedSecs,
//                 tieStatus: null | 'tied' | 'advancing' }],
//   eventName: null | string,      (additive; the venue display's band)
//   upNext: null | { heatNumber, kind, cuppers: [{ displayName, station }] },   (additive; the next
//                                    heat still waiting, for the venue display)
//   activeHeat: null | {
//     heatNumber, kind: 'normal'|'tiebreak', stageKind, status: 'timing'|'scoring',
//     timingMode: 'app'|'manual', startedAt: <ISO string>|null, durationSecs,
//     cuppers: [{ displayName, station, totalElapsedSecs, maxed }],
//   },
//   recentHeats: [{ heatNumber, kind, stageKind, results: [{ displayName, numCorrect, totalElapsedSecs, maxed }] }],   (`kind` and `maxed` additive)
//   champion: null | string,
// }
//
// `champion` (2026-09-06, user request) — the whole tournament's own winner,
// not a per-stage one: only ever non-null once the TERMINAL stage (the one
// with no cutoff) has been resolved, populated in liveSession.js's
// buildLiveSessionPayload from that same resolution's own standings, position
// 1. Before then (including every non-terminal stage's own "Advanced to the
// next stage" resolution) this stays null — there is no whole-tournament
// champion yet, just a stage winner who continues on.
//
// camelCase throughout, deliberately — a JSON wire payload built for this
// viewer, not a raw DB row shape, so it isn't tied to any particular
// table's own column naming (standings.js's `numCorrect`/
// `total_elapsed_secs` split, for one, doesn't need to survive the trip).
// `totalElapsedSecs` everywhere a duration appears (the per-cupper active-
// heat/recent-heat fields included, not just the stage-standings one) —
// matches `standings.js`'s own `total_elapsed_secs` naming (this is just its
// camelCase wire-payload form). This module's own code only ever reads these
// fields via member access, which `no-raw-elapsed-write` doesn't flag; a
// bare `elapsedSecs` would only trip the rule in the TEST fixtures' object
// literals (`{ elapsedSecs: 240 }`) — the same situation eslint.config.js
// already exempts other test files for — so this naming choice is about
// matching the DB-shape precedent, not dodging lint. These values are
// always read-only display copies of an already-clamped
// `ct_heat_entries.elapsed_secs`, never a second write path for one.
import { markRankRow } from '../../core/rankMotion.js';
import { el, withSrExpansion } from '../../core/dom.js';
import { createViewerHero } from '../../core/viewerHero.js';
import { chainComparators } from '../../core/ranking.js';
import { renderCountdown } from '../../core/countdownDisplay.js';
import { formatDuration, formatDurationLong } from '../../core/duration.js';
import { stageKindLabel } from './setup.js';
import { formatHeatName } from './heats.js';

// The `hasContent` predicate viewer-shell.js's inversion-of-control
// contract calls for — whether THIS payload counts as real content is a
// Cup-Taster-specific question core/ can't answer on its own (see
// viewer-shell.js's own module comment). Standings alone or an active heat
// alone both count; an empty stage descriptor with neither does not.
export function hasViewableContent(payload) {
  return Boolean(payload?.standings?.length > 0 || payload?.activeHeat);
}

// M:SS, not raw seconds — matches standingsScreen.js/reportScreen.js's own
// organiser-facing tables (user-reported, 2026-09-05: seconds alone read as
// less human-friendly than the same clock format the countdown above
// already uses). Delegates to formatDuration() rather than hand-rolling a
// second formatter — this module already imports it for the countdown.
// Only used by renderRecentHeat below now (a plain string interpolated into
// one <li>'s own text) — renderStandingsTable's own time cell moved to
// renderTimeCell (below), which pairs the same M:SS text with a screen-
// reader expansion; that treatment wasn't retrofitted here too (found in
// review, ui-accessibility-reviewer, scoped explicitly to "the standings/
// report tables" — a recent-heat's own summary line isn't one), left as a
// known, deliberately deferred gap rather than restructuring this <li>'s
// single-string shape to fit an expansion span in this same pass.
function formatElapsed(secs) {
  return secs == null ? '—' : formatDuration(secs);
}

// An em dash needs no screen-reader expansion (already unambiguous); a real
// duration gets one, via withSrExpansion — see that helper's own comment
// (core/dom.js) for why.
function renderTimeCell(secs) {
  if (secs == null) return el('td', { text: '—', attrs: { 'data-label': 'Time' } });
  return el(
    'td',
    { attrs: { 'data-label': 'Time' } },
    withSrExpansion(formatDuration(secs), formatDurationLong(secs)),
  );
}

// Decorative only — the numeral itself (already required reading for
// anyone, medal or not) still always renders, so this is a bonus visual
// cue on top of existing information, never a replacement for it (matches
// this file's own "text-carried, not color/icon-alone" convention above,
// just inverted: here the TEXT already carries the meaning, the emoji is
// the purely-additive part, so aria-hidden is correct rather than a gap).
const MEDAL_BY_POSITION = { 1: '🥇', 2: '🥈', 3: '🥉' };

// Before anyone in the stage has tasted, every cupper is level on nothing: no places, no medals and no "tied".
export function nobodyScoredYet(standings) {
  return standings.every((row) => !row.numCorrect && row.totalElapsedSecs == null);
}

function renderPositionCell(position) {
  const medal = MEDAL_BY_POSITION[position];
  if (!medal) return el('td', { text: String(position), attrs: { 'data-label': 'Pos' } });
  return el('td', { attrs: { 'data-label': 'Pos' } }, [
    el('span', { text: medal, attrs: { 'aria-hidden': 'true' } }),
    document.createTextNode(` ${position}`),
  ]);
}

function renderStandingsTable(stage, standings) {
  if (standings.length === 0) {
    return el('p', { className: 'stage-meta', text: 'No scores yet.' });
  }

  const waiting = nobodyScoredYet(standings);
  const rows = standings.map((row) => {
    const tieStatus = waiting ? null : row.tieStatus;
    // Text-carried, not color-alone (matches the cupper-chip convention
    // above): standingsScreen.css's `.standings-row[data-status]` already
    // styles these two states by color, but that alone isn't a signal for
    // anyone who can't distinguish it, so the label carries the word too.
    const statusSuffix =
      tieStatus === 'tied' ? ' (tied)' : tieStatus === 'advancing' ? ' (advancing)' : '';
    const tr = el(
      'tr',
      { className: 'standings-row', attrs: tieStatus ? { 'data-status': tieStatus } : {} },
      [
        renderPositionCell(waiting ? '—' : row.position),
        // The name is cut with an ellipsis, the "(tied)" beside it never is (core/stageVocabulary.js's pattern).
        el(
          'td',
          {
            className: 'standings-name-cell',
            attrs: { 'data-label': 'Cupper', title: row.displayName },
          },
          [
            el(
              'div',
              { className: 'standings-name-row' },
              [
                el('span', { className: 'standings-name-text', text: row.displayName }),
                statusSuffix
                  ? el('span', { className: 'standings-name-suffix', text: statusSuffix })
                  : null,
              ].filter(Boolean),
            ),
          ],
        ),
        el('td', {
          // `stage` can be absent (see mountViewerBody) — fall back to a
          // bare count rather than crashing or showing "N/undefined".
          text: waiting
            ? '—'
            : stage?.setCount != null
              ? `${row.numCorrect}/${stage.setCount}`
              : String(row.numCorrect),
          attrs: { 'data-label': 'Correct' },
        }),
        renderTimeCell(row.totalElapsedSecs),
      ],
    );
    // Slides to its new place and ticks a changed number (core/rankMotion.js).
    return markRankRow(tr, row.displayName, [tr.cells[0], tr.cells[2], tr.cells[3]]);
  });

  return el('table', { className: 'standings-table' }, [
    el('thead', {}, [
      el('tr', {}, [
        el('th', { text: 'Pos' }),
        el('th', { text: 'Cupper' }),
        el('th', { text: 'Correct' }),
        el('th', { text: 'Time' }),
      ]),
    ]),
    el('tbody', {}, rows),
  ]);
}

// `maxed` must be checked before `totalElapsedSecs` — a maxed cupper's
// totalElapsedSecs is set to the duration cap (a real number, not null; see
// core/timeclamp.js's clampElapsed()), so checking `done` first would
// misreport every maxed cupper as done.
// Exported for the projector's heat screen, which shows the same three states in its own layout.
export function cupperStatus(cupper) {
  if (cupper.maxed) return 'maxed';
  if (cupper.totalElapsedSecs != null) return 'done';
  return 'running';
}

// All three states are text-carried, not color-alone — including "running",
// the unstyled default, which previously had no non-color signal at all.
function cupperChip(cupper) {
  const status = cupperStatus(cupper);
  const label = cupper.station ? `${cupper.displayName} · ${cupper.station}` : cupper.displayName;
  const suffix = status === 'done' ? ' ✓ (done)' : status === 'maxed' ? ' (max)' : ' (timing)';
  return el('li', {
    className: 'viewer-heat-chip',
    attrs: { 'data-status': status },
    text: label + suffix,
  });
}

// §8.2's own defined no-clock state: a manual heat with no `started_at` has
// no timer to show at all — cupper names/station/finished-or-not only,
// never a blank or zeroed countdown standing in for one. Exported for
// direct testing since the AC names this state specifically.
export function isNoClockHeat(activeHeat) {
  return activeHeat.timingMode === 'manual' && !activeHeat.startedAt;
}

// A live countdown only makes sense for an app-timed heat that's actually
// running with a real duration — manual mode never has a real live clock
// driving it (times are entered by hand after the fact, matching
// timingManual.js's own design; see isNoClockHeat above), a heat already in
// 'scoring' has no remaining time left to show, and a missing/malformed
// durationSecs (this module trusts its own documented contract everywhere
// else, but a payload this broken has no sane rendering at all — found in
// review: without this check, remainingSecs/isExpired both silently produce
// NaN, which live-renders as "NaN:NaN") falls back to no countdown at all
// rather than a broken one.
// Exported so the projector's heat screen applies the identical rule.
export function showsCountdown(activeHeat) {
  return (
    activeHeat.timingMode === 'app' &&
    activeHeat.status === 'timing' &&
    Boolean(activeHeat.startedAt) &&
    activeHeat.durationSecs != null
  );
}

function renderActiveHeat(activeHeat) {
  const noClock = isNoClockHeat(activeHeat);
  // A no-clock heat's own heading must not say "Timing…" — that reads as a
  // running clock right above the "not yet started" message contradicting
  // it, which is exactly the "zeroed timer instead of a defined no-clock
  // state" failure this AC exists to prevent.
  const statusLabel = noClock
    ? 'Not started'
    : activeHeat.status === 'timing'
      ? 'Timing…'
      : 'Scoring…';
  const heading = `${stageKindLabel(activeHeat.stageKind)} · Heat ${activeHeat.heatNumber} — ${statusLabel}`;

  const children = [el('h3', { text: heading })];
  let cleanup = null;
  if (showsCountdown(activeHeat)) {
    const countdown = renderCountdown(activeHeat);
    children.push(...countdown.elements);
    cleanup = countdown.cleanup;
  }
  if (noClock) {
    children.push(el('p', { className: 'stage-meta', text: 'Manual heat — not yet started.' }));
  }
  children.push(el('ul', { className: 'viewer-heat-chips' }, activeHeat.cuppers.map(cupperChip)));

  return { element: el('div', { className: 'card viewer-active-heat' }, children), cleanup };
}

// Reuses core/ranking.js's own combinator rather than a hand-rolled `||`
// chain — matches the module-boundary rule this project enforces
// (formats/* must not reimplement a core/ primitive).
const byMostCorrect = (a, b) => b.numCorrect - a.numCorrect;
// By nullness first, not by `?? Infinity` arithmetic: two untimed rows would be Infinity - Infinity = NaN, which
// is "not a tie" to a comparator and to rank() (the same trap standings.js documents on its own comparator).
const byFastestTime = (a, b) => {
  const aTime = a.totalElapsedSecs;
  const bTime = b.totalElapsedSecs;
  if (aTime == null && bTime == null) return 0;
  if (aTime == null) return 1;
  if (bTime == null) return -1;
  return aTime - bTime;
};
// Exported so the venue display orders a heat's results by the same rule the phone does.
export const compareRecentHeatResults = chainComparators(byMostCorrect, byFastestTime);

function renderRecentHeat(heat) {
  const sorted = [...heat.results].sort(compareRecentHeatResults);
  const rows = sorted.map((r) =>
    el('li', { text: `${r.displayName} — ${r.numCorrect} (${formatElapsed(r.totalElapsedSecs)})` }),
  );
  return el('div', { className: 'viewer-recent-heat' }, [
    el('p', {
      className: 'stage-meta',
      text: `${stageKindLabel(heat.stageKind)} · ${formatHeatName(heat.heatNumber, heat.kind)}`,
    }),
    el('ul', { className: 'viewer-recent-heat-list' }, rows),
  ]);
}

function renderRecentHeats(recentHeats) {
  if (!recentHeats || recentHeats.length === 0) return null;
  return el('div', { className: 'viewer-recent-heats' }, [
    el('h3', { text: 'Recent results' }),
    ...recentHeats.map(renderRecentHeat),
  ]);
}

// Legacy Seduh Score put the champion "in focus on screen" once declared
// (user request, 2026-09-06) — this is that moment's whole reason to exist:
// the single biggest thing this live surface ever shows anyone. Rendered
// FIRST (mountViewerBody below), above the standings table, not instead of
// it — a viewer who wasn't watching a moment ago still gets the full final
// order underneath, medals and all (renderPositionCell above).
//
// Announced via viewer-shell.js's existing aria-live="polite" body region
// (this hero is just another child of that same mutating node), NOT
// escalated to role="alert" the way is_test is (found worth a deliberate
// call, not a silent default, in review: ui-accessibility-reviewer) — D9's
// is_test escalation exists because confusing test data for a real event is
// a safety-relevant mistake; a champion reveal is a celebratory moment, not
// an urgent one, so it stays in the same polite bucket as every other
// content update this passive "watch and wait" surface already makes.
//
// Until then the band names who is in front (never gold: nobody has won yet); level at the top, or before
// anyone has a correct cup (time alone orders them then), it names nobody.
function heroOf(payload) {
  const base = { eventName: payload.eventName };
  if (payload.champion) {
    return {
      ...base,
      className: 'viewer-champion-hero',
      kicker: 'Champion',
      lines: [{ name: payload.champion, won: true }],
    };
  }
  const first = (payload.standings ?? []).filter((row) => row.position === 1);
  if (first.length !== 1 || !first[0].numCorrect) return base;
  const { displayName, numCorrect } = first[0];
  return {
    ...base,
    kicker: payload.stage ? `In front, ${stageKindLabel(payload.stage.kind)}` : 'In front',
    lines: [
      {
        name: displayName,
        score:
          payload.stage?.setCount != null ? `${numCorrect}/${payload.stage.setCount}` : numCorrect,
      },
    ],
  };
}

// The renderBody callback viewer-shell.js's mountViewerShell calls once
// hasViewableContent(payload) is true. Pure DOM construction plus, when an
// active heat has a live countdown running (core/countdownDisplay.js's setInterval) — the
// optional return value is viewer-shell.js's own cleanup-lifecycle contract
// (T5.3's own addition to it): called before the next re-render and again
// on unmount, so a ticking interval never outlives the DOM node it mutates.
// viewer-shell.js also passes a third `{ isTest }` argument; deliberately
// not declared/consumed here — the shell's own role="alert" banner already
// renders is_test unmistakably (D9), so this module doesn't need a second
// treatment of it.
//
// Sections are grouped into a main group (champion, standings) and a side
// group (active heat, recent heats). Both groups are `display: contents`
// (viewerBody.css), so the sections lay out as flat siblings.
// `buildHero` keeps what it last showed, so whoever mounts a body for an event passes one in (liveSurfaces.js).
export function mountViewerBody(container, payload, { buildHero = createViewerHero() } = {}) {
  const hero = heroOf(payload);
  const sections = [];
  const side = [];
  // Standings can arrive without a `stage` descriptor (see the payload-shape
  // comment above) — render the table on its own rather than silently
  // dropping real standings data, which would leave the shell's "Live"
  // chrome over a blank body.
  if (payload.stage || (payload.standings?.length ?? 0) > 0) {
    const heading = payload.stage
      ? el('h2', { text: `${stageKindLabel(payload.stage.kind)} standings` })
      : null;
    sections.push(
      ...(heading ? [heading] : []),
      renderStandingsTable(payload.stage ?? null, payload.standings ?? []),
    );
  }
  // Built before renderActiveHeat below, even though it's appended after —
  // renderRecentHeats has no side effects, but renderActiveHeat can start a
  // real setInterval (its countdown); building the side-effect-free section
  // first means a throw here can never leave an already-started interval
  // with no cleanup handle anywhere (found in review).
  const recent = renderRecentHeats(payload.recentHeats);
  let cleanup;
  if (payload.activeHeat) {
    const activeHeat = renderActiveHeat(payload.activeHeat);
    side.push(activeHeat.element);
    cleanup = activeHeat.cleanup;
  }
  if (recent) side.push(recent);

  const groups = [];
  if (sections.length > 0) groups.push(el('div', { className: 'viewer-body-main' }, sections));
  if (side.length > 0) groups.push(el('div', { className: 'viewer-body-side' }, side));
  container.append(...(hero.eventName || hero.lines ? [buildHero(hero)] : []), ...groups);
  return cleanup;
}
