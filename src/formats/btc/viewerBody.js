// BTC's phone view: the same published payload as the projector (formats/btc/liveSession.js), as one scrolling
// column of cards in the paper theme, readable at 360px and a companion to the room's screen: the champion once
// there is one, where the event is up to, what is up next, the standings (the top places, the rest on request),
// the bracket and the latest results. Nothing here recomputes who won or who is level: a team's winner flag, a
// match's level and tie-break and a row's position are the payload's own, and the words for them are words.js's,
// shared with the projector so the two never say the same fact differently.
//
// core/viewer-shell.js rebuilds the body on EVERY live update (renderBody is called after it clears the node), so
// the one thing the viewer can change, whether the whole table is showing, lives here, in the body's closure
// (one body per event: core/formatBody.js), and the toggle's focus is carried across the rebuild through the
// cleanup the shell calls just before it clears (the only moment the old toggle is still in the page). The
// toggle itself works in place (it shows and hides rows, it does not rebuild the column), because the shell's
// body is a polite live region and a rebuild would have a screen reader read the whole page again.
import { markRankRow } from '../../core/rankMotion.js';
import { el } from '../../core/dom.js';
import { createViewerHero } from '../../core/viewerHero.js';
import { buildCountryChip } from '../../core/countryChip.js';
import { sharedPositions } from '../../core/rankMovement.js';
import {
  btcBand,
  hasBtcPublicContent,
  matchHeadline,
  matchesPlayedLine,
  upNextKicker,
  knockoutMeeting,
  judgesLine,
  thenLine,
  standingsHeading,
  tiedSuffix,
  winsText,
  qualifyingNote,
  outcomeLine,
  withTiebreak,
  slotOutcome,
  finalScoreLine,
  scoreLine,
  renderScoreLine,
  decidedPodiumPlaces,
  TO_BE_DECIDED,
  podiumPlace as placeOf,
  withCountry,
} from './words.js';
import { roundHeading } from './roundNames.js';

// The places shown before "Show all": ties at the last of them are kept together.
export const PHONE_TOP_PLACES = 5;

const STANDINGS_HEADING_ID = 'btc-phone-standings-heading';

const card = (children) => el('section', { className: 'card' }, children);
const meta = (text) => el('p', { className: 'stage-meta', text });
const heading = (text, attrs = {}) => el('h2', { text, attrs });

// A heading that carries its own context ("Up next · Preliminary  A vs B"), so heading navigation lists
// something meaningful rather than a bare name.
const titledHeading = (kicker, title, className) =>
  el('h2', { className }, [
    el('span', { className: 'btc-phone-kicker', text: kicker }),
    document.createTextNode(' '),
    el('span', { className: 'btc-phone-title', text: title }),
  ]);

// qualifyingNote reads as a footer fragment ("top 8 qualify"); on its own line it is a sentence.
const sentence = (text) => text.charAt(0).toUpperCase() + text.slice(1);

// ---------- cards ----------

const championDecided = (payload) => placeOf(payload, 'champion')?.state === 'decided';

// What the green band says: the champion with the final's score, else the latest result, else the event alone. A level
// result has no winner yet, so neither side is marked.
function heroOf(payload) {
  const { eventName } = btcBand(payload);
  if (championDecided(payload)) {
    const champion = placeOf(payload, 'champion');
    const score = finalScoreLine(payload);
    return {
      eventName,
      className: 'btc-phone-champion',
      kicker: 'Champion',
      lines: [{ name: withCountry(champion.teamName, champion.country), won: true }],
      notes: [score ? el('p', { className: 'viewer-hero-note' }, [renderScoreLine(score)]) : null],
    };
  }
  const latest = payload.recentResults?.[0];
  if (!latest) return { eventName };
  const lines = [...latest.teams]
    .sort((a, b) => Number(Boolean(b.winner)) - Number(Boolean(a.winner)))
    .map((team) => ({
      name: withCountry(team.name, team.country),
      score: team.total,
      won: Boolean(team.winner),
    }));
  return {
    eventName,
    kicker: `Latest result, ${latest.roundLabel}`,
    lines,
    notes: [withTiebreak(outcomeLine(latest), latest.tiebreak)],
  };
}

function renderPodium(payload) {
  const decided = decidedPodiumPlaces(payload);
  if (!championDecided(payload) || decided.length === 0) return null;
  return card([
    heading('Podium'),
    el(
      'dl',
      { className: 'btc-phone-podium' },
      [placeOf(payload, 'champion'), ...decided].flatMap((place) => [
        el('dt', { text: place.label }),
        el('dd', { text: withCountry(place.teamName, place.country) }),
      ]),
    ),
  ]);
}

function knockoutProgress(bracket) {
  const slots = (bracket?.rounds ?? []).flatMap((round) => round.slots ?? []);
  return slots.length
    ? `${slots.filter((slot) => slot.status === 'confirmed').length} of ${slots.length} knockout matches played`
    : null;
}

function renderStatus(payload) {
  const { sectionLabel } = btcBand(payload);
  const progress =
    payload.phase === 'preliminary'
      ? matchesPlayedLine(payload.progress)
      : payload.phase === 'knockout'
        ? knockoutProgress(payload.bracket)
        : null;
  const children = [
    sectionLabel ? heading(sectionLabel) : null,
    progress ? meta(progress) : null,
  ].filter(Boolean);
  return children.length ? card(children) : null;
}

function renderUpNext(upNext, thenNext) {
  const judges = judgesLine(upNext.judges);
  const meeting = knockoutMeeting(upNext);
  return card(
    [
      titledHeading(upNextKicker(upNext.roundLabel), matchHeadline(upNext)),
      meeting ? meta(meeting) : null,
      judges ? meta(judges) : null,
      thenNext ? meta(thenLine(thenNext)) : null,
    ].filter(Boolean),
  );
}

// The whole table is in the page; the rows past the top places are `hidden` until asked for.
function renderStandings(payload, { isShowingAll, onToggle, chipFor }) {
  const standings = payload.standings;
  const shared = sharedPositions(standings, (row) => row.position);
  const beyondTop = (row) => row.position > PHONE_TOP_PLACES;
  const extraCount = standings.filter(beyondTop).length;
  const preliminary = payload.phase === 'preliminary';
  const rows = standings.map((row) => {
    const tr = el('tr', {}, [
      el('td', { text: String(row.position) }),
      // Words, never colour alone: a tie among teams with results is written in the row.
      // The name (with its country) is cut with an ellipsis, the "(tied)" beside it never is.
      el(
        'th',
        {
          className: 'btc-phone-name-cell',
          attrs: { scope: 'row', title: withCountry(row.teamName, row.country) },
        },
        [
          el(
            'div',
            { className: 'btc-phone-name-row' },
            [
              el('span', {
                className: 'btc-phone-name-text',
                text: withCountry(row.teamName, row.country),
              }),
              // The team's country as a link to its record page: null (nothing drawn) while the country pages are
              // not public (core/countryPages.js).
              chipFor(row.country),
              tiedSuffix(row, shared)
                ? el('span', { className: 'btc-phone-name-suffix', text: tiedSuffix(row, shared) })
                : null,
            ].filter(Boolean),
          ),
        ],
      ),
      el('td', { text: winsText(row.wins) }),
      el('td', { text: String(row.points) }),
    ]);
    // Slides to its new place and ticks a changed number (core/rankMotion.js).
    markRankRow(tr, row.teamName, [tr.cells[0], tr.cells[2], tr.cells[3]]);
    if (beyondTop(row)) {
      tr.setAttribute('data-extra', 'true');
      tr.hidden = !isShowingAll();
    }
    return tr;
  });
  const table = el(
    'table',
    { className: 'btc-phone-table', attrs: { 'aria-labelledby': STANDINGS_HEADING_ID } },
    [
      el('thead', {}, [
        el('tr', {}, [
          el('th', { text: 'Pos', attrs: { scope: 'col' } }),
          el('th', { text: 'Team', attrs: { scope: 'col' } }),
          el('th', { text: 'Wins', attrs: { scope: 'col' } }),
          el('th', { text: 'Pts', attrs: { scope: 'col' } }),
        ]),
      ]),
      el('tbody', {}, rows),
    ],
  );
  // The label says what a tap will do; the state is in the label, so no aria-expanded to double it.
  const labelFor = (showing) =>
    showing ? `Show the top ${PHONE_TOP_PLACES}` : `Show all ${standings.length} teams`;
  const toggle =
    extraCount > 0
      ? el('button', {
          className: 'btn btn-outline tap-target',
          text: labelFor(isShowingAll()),
          attrs: { type: 'button', 'data-btc-toggle': 'standings' },
        })
      : null;
  toggle?.addEventListener('click', () => {
    const showing = onToggle();
    for (const tr of table.querySelectorAll('tr[data-extra]')) tr.hidden = !showing;
    toggle.textContent = labelFor(showing);
  });
  return {
    toggle,
    element: card(
      [
        heading(standingsHeading(payload.phase), { id: STANDINGS_HEADING_ID }),
        table,
        toggle,
        preliminary ? meta(sentence(qualifyingNote(standings))) : null,
      ].filter(Boolean),
    ),
  };
}

function renderBracket(bracket) {
  const rounds = bracket.rounds.filter((round) => round.slots?.length > 0);
  return card([
    heading('Bracket'),
    ...rounds.flatMap((round) => [
      el('h3', { className: 'btc-phone-round', text: roundHeading(round.round) }),
      el(
        'ul',
        { className: 'btc-phone-list' },
        round.slots.map((slot) => {
          const [a, b] = slot.teams;
          const nameOf = (team) =>
            team.name ? withCountry(team.name, team.country) : TO_BE_DECIDED;
          const scored = slot.status === 'confirmed' && a.total != null && b.total != null;
          const score = scored
            ? scoreLine({
                prefix: `${nameOf(a)} `,
                first: a.total,
                second: b.total,
                suffix: ` ${nameOf(b)}`,
              })
            : null;
          const outcome = slotOutcome(slot, round.round);
          return el(
            'li',
            {},
            [
              score
                ? el('span', { className: 'btc-phone-line' }, [renderScoreLine(score)])
                : el('span', { className: 'btc-phone-line', text: `${nameOf(a)} vs ${nameOf(b)}` }),
              outcome ? meta(outcome) : null,
              slot.status === 'confirmed'
                ? null
                : meta(
                    a.name === null || b.name === null
                      ? 'Waiting for earlier rounds'
                      : 'Not played yet',
                  ),
            ].filter(Boolean),
          );
        }),
      ),
    ]),
  ]);
}

function renderRecent(results) {
  return card([
    heading('Recent results'),
    el(
      'ul',
      { className: 'btc-phone-list' },
      results.map((result) => {
        const [a, b] = result.teams;
        const score = scoreLine({
          prefix: `${withCountry(a.name, a.country)} `,
          first: a.total,
          second: b.total,
          suffix: ` ${withCountry(b.name, b.country)}`,
        });
        return el('li', {}, [
          el('span', { className: 'btc-phone-line' }, [renderScoreLine(score)]),
          meta(`${result.roundLabel} · ${withTiebreak(outcomeLine(result), result.tiebreak)}`),
        ]);
      }),
    ),
  ]);
}

// ---------- the body ----------

// One phone body for one event. renderBody(container, payload) is what core/viewer-shell.js calls once there is
// something to show; it returns the cleanup the shell calls before its next rebuild and on unmount.
// `countryChip` is for tests (both states of the country-pages switch); production uses the real chip builder.
export function createBtcViewerBody({ countryChip = buildCountryChip } = {}) {
  const buildHero = createViewerHero();
  let showAll = false;
  let toggle = null;
  let focusToggle = false;

  function paint(container, payload) {
    const standings = payload.standings?.length
      ? renderStandings(payload, {
          chipFor: countryChip,
          isShowingAll: () => showAll,
          onToggle: () => {
            showAll = !showAll;
            return showAll;
          },
        })
      : null;
    toggle = standings?.toggle ?? null;
    const bracket = payload.bracket?.rounds?.some((round) => round.slots?.length > 0)
      ? renderBracket(payload.bracket)
      : null;
    const recent = payload.recentResults?.length ? renderRecent(payload.recentResults) : null;
    // The preliminary round is about the table; once there is a bracket that is what the room is following, and
    // the preliminary table is the record behind it.
    const cards = [
      renderPodium(payload),
      renderStatus(payload),
      payload.upNext ? renderUpNext(payload.upNext, payload.thenNext) : null,
      ...(bracket ? [bracket, recent, standings?.element] : [standings?.element, recent]),
    ]
      .flat()
      .filter(Boolean);
    container.append(buildHero(heroOf(payload)), el('div', { className: 'btc-phone' }, cards));
    if (focusToggle) {
      focusToggle = false;
      toggle?.focus();
    }
  }

  function renderBody(container, payload) {
    paint(container, payload);
    // Called by the shell just before it clears the container, and on unmount: the one moment the toggle that
    // has focus is still in the page. The shell renders again straight away (the flag is read by that paint);
    // when it paints a holding card instead, nothing reads it, so it is dropped rather than left to refocus
    // the toggle at some later recovery.
    return () => {
      focusToggle = toggle !== null && document.activeElement === toggle;
      queueMicrotask(() => {
        focusToggle = false;
      });
    };
  }

  return { hasContent: hasBtcPublicContent, renderBody };
}
