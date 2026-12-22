// The Liga table: position, brewer, played, points, 1st places, votes. Level brewers share a position; a line marks the
// cut for the Final, and a note says when brewers are level at it. Walkovers won and a withdrawn brewer are marked so a tie
// at the cut can be judged. Pure view: the rows come from standings.js (derived, never stored).
import { el } from '../../core/dom.js';
import { FINAL_SIZE } from './finalists.js';

export function renderStandingsCard(rows, { nameOf, size = FINAL_SIZE, contested = null }) {
  const table = el('table', { className: 'liga-table' });
  table.append(
    el('caption', { className: 'liga-caption', text: 'Table' }),
    el('thead', {}, [
      el(
        'tr',
        {},
        ['#', 'Brewer', 'Played', 'Points', '1sts', 'Votes'].map((h) =>
          el('th', { text: h, attrs: { scope: 'col' } }),
        ),
      ),
    ]),
  );
  const body = el('tbody');
  rows.forEach((row, i) => {
    const marks = [];
    if (row.withdrawn) marks.push('withdrew');
    if (row.walkoversWon)
      marks.push(row.walkoversWon === 1 ? 'walkover' : `${row.walkoversWon} walkovers`);
    const tr = el(
      'tr',
      {
        className: [row.withdrawn ? 'liga-withdrawn' : '', i === size - 1 ? 'liga-cut' : '']
          .filter(Boolean)
          .join(' '),
        attrs: { 'data-entry': row.id },
      },
      [
        el('td', { text: String(row.position) }),
        el('th', { attrs: { scope: 'row' } }, [
          document.createTextNode(nameOf(row.id)),
          ...(marks.length
            ? [el('span', { className: 'liga-mark', text: ` (${marks.join(', ')})` })]
            : []),
        ]),
        el('td', { text: String(row.played) }),
        el('td', { text: String(row.points) }),
        el('td', { text: String(row.wins) }),
        el('td', { text: String(row.votes) }),
      ],
    );
    body.append(tr);
  });
  table.append(body);
  const wrap = el('div', { className: 'liga-table-wrap' }, [table]);
  if (contested?.length)
    wrap.append(
      el('p', {
        className: 'liga-note',
        text: `${contested.map(nameOf).join(', ')} are level at the cut. You will choose who goes through before the Final.`,
      }),
    );
  return wrap;
}
