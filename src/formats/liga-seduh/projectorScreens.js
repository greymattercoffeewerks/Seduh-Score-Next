// Liga Seduh's venue display (the projector), built like Throwdown's: a loop of pages held ten seconds each, and a champion
// screen. All the machinery is core (the loop screen, the champion screen, the standings table, the page rotator); this
// module is only what is Liga: which pages there are and what they say.
//
//   before the first match:   "Starting soon" (how many brewers)
//   once it is under way:     The table (with the cut and how a tie was settled), the round, latest results, the Final
//   once the Final is decided: the champion
//
// Names, places and points only: a match shows its places and points once it is CONFIRMED, otherwise "Being decided";
// vote counts are never on this surface because the payload (liveSession.js) never carries them. The TEST marker is the
// shell's. Meaning is carried by words ("1st", "level for the last Final place", "did not come"), never colour alone.
import { el } from '../../core/dom.js';
import { paginate, pageRange } from '../../core/pageRotator.js';
import { createLoopScreen } from '../../core/stageLoopScreen.js';
import { createChampionScreen } from '../../core/stageChampionScreen.js';
import {
  stageKicker,
  stageSupport,
  renderStandingsHead,
  standingsRangeText,
  renderStandingsTable,
} from '../../core/stageVocabulary.js';
import { hasLigaPublicContent, cutWords } from './viewerBody.js';
import { matchKindWords, placeWord } from './words.js';

export const hasLigaProjectorContent = hasLigaPublicContent;
export const PAGE_DWELL_MS = 10_000;
export const ROWS_PER_PAGE = 8;
// Four cards (two rows of two): a long name wraps to two lines and six cards then ran under the footer.
export const MATCHES_PER_PAGE = 4;

// Where the event is, for the band: the Live marker beside it already says that it is live.
function liveSection({ final, rounds }) {
  if (final) return 'Final';
  return rounds?.current ? `Round ${rounds.current}` : null;
}

export function ligaBand(payload) {
  const section =
    payload.phase === 'complete'
      ? 'Final result'
      : payload.phase === 'live'
        ? liveSection(payload)
        : 'Starting soon';
  return { eventName: payload.eventName, sectionLabel: section, live: true };
}

const pts = (n) => `${n} ${n === 1 ? 'pt' : 'pts'}`;

function startingPage(payload) {
  return {
    kind: 'start',
    label: 'Starting soon',
    render: () => [
      stageKicker('Starting soon'),
      stageSupport(`${payload.brewers ?? 0} brewers. The draw has not been made yet.`),
    ],
  };
}

function tablePages(payload) {
  const rows = payload.table ?? [];
  if (!rows.length) return [];
  const pages = paginate(rows, ROWS_PER_PAGE, { groupOf: (r) => r.position });
  const note = cutWords(payload.cut);
  return pages.map((page, i) => ({
    kind: 'table',
    label: pages.length > 1 ? `The table · page ${i + 1} of ${pages.length}` : 'The table',
    footer: note ?? undefined,
    render: () => [
      renderStandingsHead(
        'The table',
        standingsRangeText(pageRange(pages, i), pages.length, 'brewers'),
      ),
      renderStandingsTable(
        page.map((r) => ({
          position: r.position,
          key: r.name,
          name: r.name,
          suffix: r.withdrawn ? ' (left)' : r.level ? ' (level)' : null,
          cells: [pts(r.points), `${r.played} played`],
        })),
        [
          { className: 'liga-stage-pts', width: '16vw' },
          { className: 'liga-stage-played', width: '16vw' },
        ],
      ),
    ],
  }));
}

function matchBox(match) {
  const lines = match.places
    ? match.places.map((p) =>
        el('li', {}, [
          el('span', { text: `${placeWord(p.place)} ${p.name}` }),
          el('b', { className: 'liga-stage-pts', text: pts(p.points) }),
        ]),
      )
    : match.brewers.map((name) => el('li', {}, [el('span', { text: name })]));
  return el('li', { className: 'liga-stage-match' }, [
    el('h3', { className: 'liga-stage-match-title', text: `Match ${match.number}` }),
    el('ol', { className: 'liga-stage-lines' }, lines),
    el('p', { className: 'liga-stage-note', text: matchKindWords(match) }),
  ]);
}

function roundPages(payload) {
  const matches = (payload.nowPlaying ?? []).filter((m) => m.kind !== 'rest');
  if (!matches.length) return [];
  const pages = paginate(matches, MATCHES_PER_PAGE);
  const name = `Round ${payload.rounds?.current ?? ''}`.trim();
  return pages.map((page, i) => {
    const suffix = pages.length > 1 ? ` · page ${i + 1} of ${pages.length}` : '';
    return {
      kind: 'round',
      label: `${name}${suffix}`,
      render: () => [
        stageKicker(`${name}${suffix}`),
        el('ul', { className: 'liga-stage-list' }, page.map(matchBox)),
      ],
    };
  });
}

function latestPage(payload) {
  const recent = (payload.recent ?? []).filter((m) => m.places);
  if (!recent.length) return null;
  return {
    kind: 'latest',
    label: 'Latest results',
    render: () => [
      stageKicker('Latest results'),
      el('ul', { className: 'liga-stage-list' }, recent.map(matchBox)),
    ],
  };
}

function finalPage(payload) {
  if (!payload.final) return null;
  const f = payload.final;
  return {
    kind: 'final',
    label: 'The Final',
    render: () =>
      [
        stageKicker('The Final'),
        stageSupport(f.drawn === false ? 'Through to the Final' : 'In the Final'),
        el(
          'ol',
          { className: 'liga-stage-finalists' },
          f.finalists.map((n) => el('li', { text: n })),
        ),
        f.judges.length
          ? el('p', {
              className: 'liga-stage-note',
              text: `Two external judges vote with the brewers: ${f.judges.join(' and ')}.`,
            })
          : null,
      ].filter(Boolean),
  };
}

export function ligaPages(payload) {
  if (payload.phase === 'setup' || !(payload.table ?? []).length) return [startingPage(payload)];
  return [
    ...tablePages(payload),
    ...roundPages(payload),
    latestPage(payload),
    finalPage(payload),
  ].filter(Boolean);
}

// Everything the pages say, and nothing they do not: a republish that changes none of it never restarts the loop.
function pagesSignature(payload) {
  return JSON.stringify([
    payload.phase,
    payload.brewers,
    payload.rounds,
    payload.table,
    payload.cut,
    payload.nowPlaying,
    payload.recent,
    payload.final,
  ]);
}

const loopScreen = createLoopScreen({
  key: 'loop',
  pagesFor: ligaPages,
  signatureOf: pagesSignature,
  dwellMs: PAGE_DWELL_MS,
  footerFor: (page) => page.footer ?? page.label,
});

const championScreen = createChampionScreen({
  paint(payload) {
    const c = payload.champion;
    const podium = [
      c.runnerUp ? `Runner-up ${c.runnerUp}` : null,
      c.thirdPlace ? `3rd place ${c.thirdPlace}` : null,
    ]
      .filter(Boolean)
      .join('   ·   ');
    return {
      name: c.name,
      podiumLine: podium || null,
      footerStart: payload.brewers
        ? `Congratulations to all ${payload.brewers} brewers`
        : 'Congratulations to all brewers',
      footerEnd: 'Results stay on screen',
    };
  },
});

export function selectLigaScreen(payload) {
  if (!hasLigaPublicContent(payload)) return null;
  return payload.champion ? championScreen : loopScreen;
}
