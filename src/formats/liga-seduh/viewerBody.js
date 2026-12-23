// Liga Seduh's phone body (the audience view): what core/viewer-shell.js mounts once a Liga live session has content. One
// column of cards, 360px first: the champion (when decided), the Final, the table, what is being played now and the latest
// results. Reads only the live payload (liveSession.js): names, places and points, never vote counts. The TEST banner is the
// shell's. Meaning is carried by words ("1st", "did not come", "level for the last Final place"), never colour alone.
import { el } from '../../core/dom.js';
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

export function createLigaViewerBody() {
  function renderBody(container, payload) {
    const cards = [];
    if (payload.champion) {
      cards.push(
        el(
          'section',
          { className: 'card liga-aud-champion', attrs: { 'aria-label': 'Champion' } },
          [
            el('p', { className: 'liga-aud-kicker', text: 'Champion' }),
            el('p', { className: 'liga-aud-champion-name', text: payload.champion.name }),
            payload.champion.runnerUp
              ? el('p', { text: `Runner-up: ${payload.champion.runnerUp}` })
              : null,
            payload.champion.thirdPlace
              ? el('p', { text: `3rd place: ${payload.champion.thirdPlace}` })
              : null,
          ].filter(Boolean),
        ),
      );
    }
    if (payload.phase === 'setup') {
      cards.push(
        card('Starting soon', [
          el('p', { text: `${payload.brewers ?? 0} brewers. The draw has not been made yet.` }),
        ]),
      );
    }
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
    container.append(el('div', { className: 'liga-aud-phone' }, cards));
  }
  return { hasContent: hasLigaPublicContent, renderBody };
}
