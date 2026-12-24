// Liga Seduh's phone body (the audience view): what core/viewer-shell.js mounts once a Liga live session has content. One
// column of cards, 360px first: the champion (when decided), the Final, the table, what is being played now and the latest
// results. Reads only the live payload (liveSession.js): names, places and points, never vote counts. The TEST banner is the
// shell's. Meaning is carried by words ("1st", "did not come", "level for the last Final place"), never colour alone.
import { el } from '../../core/dom.js';
import { createViewerHero } from '../../core/viewerHero.js';
import { METHOD_WORDS, matchKindWords, placeWord } from './words.js';

export function hasLigaPublicContent(payload) {
  return Boolean(payload && typeof payload === 'object' && (payload.eventName || payload.table));
}

const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;

// One match as lines: places and points once decided, otherwise the names and "Being decided".
export function matchNode(match) {
  const lines = match.places
    ? match.places.map((p) =>
        el('li', {}, [
          el('span', { text: `${placeWord(p.place)} ${p.name}` }),
          el('b', { className: 'liga-aud-pts', text: plural(p.points, 'pt') }),
        ]),
      )
    : match.brewers.map((name) => el('li', {}, [el('span', { text: name })]));
  return el('div', { className: 'liga-aud-match' }, [
    el('h3', { className: 'liga-aud-match-title', text: `Match ${match.number}` }),
    el('ol', { className: 'liga-aud-lines' }, lines),
    el('p', { className: 'liga-aud-note', text: matchKindWords(match) }),
  ]);
}

// The words under the table about the last Final place, or null.
export function cutWords(cut) {
  if (!cut) return null;
  if (cut.settled)
    return `Level at the cut. ${cut.settled.through.join(' and ')} goes through (${
      METHOD_WORDS[cut.settled.method] ?? cut.settled.method
    }).`;
  return `Level for the last Final place: ${cut.contested.join(', ')}.`;
}

function card(title, children, extra = '') {
  return el('section', { className: `card liga-aud-card ${extra}`.trim() }, [
    el('h2', { text: title }),
    ...children,
  ]);
}

// What the green band says: the champion, else the newest match's winner, else where the event has got to. Points, never
// vote counts.
function heroOf(payload) {
  const base = { eventName: payload.eventName };
  if (payload.champion) {
    const { name, runnerUp, thirdPlace } = payload.champion;
    return {
      ...base,
      className: 'liga-aud-champion',
      kicker: 'Champion',
      lines: [{ name, won: true }],
      notes: [
        runnerUp ? `Runner-up: ${runnerUp}` : null,
        thirdPlace ? `3rd place: ${thirdPlace}` : null,
      ],
    };
  }
  if (payload.phase === 'setup') {
    return {
      ...base,
      lines: [{ name: 'Starting soon' }],
      notes: [`${payload.brewers ?? 0} brewers. The draw has not been made yet.`],
    };
  }
  // a match that was played, not a walkover or a rest
  const latest = payload.recent?.find((m) => m.kind === 'triad' || m.kind === 'duo');
  const firsts = latest?.places?.filter((p) => p.place === 1) ?? [];
  if (firsts.length !== 1) return base;
  return {
    ...base,
    kicker: `Latest result, ${latest.round ? `round ${latest.round}, ` : ''}match ${latest.number}`,
    lines: [{ name: firsts[0].name, score: plural(firsts[0].points, 'pt'), won: true }],
  };
}

export function createLigaViewerBody() {
  const buildHero = createViewerHero();
  function renderBody(container, payload) {
    const cards = [];
    if (payload.final && !payload.champion) {
      cards.push(
        card(
          'The Final',
          [
            el('p', {
              text: payload.final.drawn === false ? 'Through to the Final:' : 'In the Final:',
            }),
            el(
              'ol',
              { className: 'liga-aud-lines' },
              payload.final.finalists.map((name) => el('li', {}, [el('span', { text: name })])),
            ),
            payload.final.judges.length
              ? el('p', {
                  className: 'liga-aud-note',
                  text: `Two external judges vote with the brewers: ${payload.final.judges.join(' and ')}.`,
                })
              : null,
          ].filter(Boolean),
        ),
      );
    }
    if (payload.phase !== 'setup' && payload.table?.length) {
      const rows = payload.table.map((r) =>
        el('li', { className: r.withdrawn ? 'liga-aud-out' : '' }, [
          el('span', { className: 'liga-aud-pos', text: String(r.position) }),
          el('span', {
            className: 'liga-aud-name',
            text: `${r.name}${r.level ? ' (level)' : ''}${r.withdrawn ? ' (left)' : ''}`,
          }),
          el('b', { className: 'liga-aud-pts', text: plural(r.points, 'pt') }),
        ]),
      );
      const note = cutWords(payload.cut);
      cards.push(
        card(
          'The table',
          [
            el('ol', { className: 'liga-aud-table' }, rows),
            note ? el('p', { className: 'liga-aud-note', text: note }) : null,
          ].filter(Boolean),
        ),
      );
    }
    if (payload.nowPlaying?.length && !payload.champion) {
      cards.push(
        card(
          payload.rounds?.current ? `Round ${payload.rounds.current}` : 'Now playing',
          payload.nowPlaying.map(matchNode),
        ),
      );
    }
    if (payload.recent?.length) cards.push(card('Latest results', payload.recent.map(matchNode)));
    container.append(buildHero(heroOf(payload)), el('div', { className: 'liga-aud-phone' }, cards));
  }
  return { hasContent: hasLigaPublicContent, renderBody };
}
