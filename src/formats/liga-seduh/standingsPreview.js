// The dashboard's league table: the table as the console draws it, with the cut line after the Final field and a note
// that says when brewers are level at it or how a tie was settled. A preview: nothing here ranks or decides anything
// (standings.js and finalists.js do; this file only lays their answer out). Display only.
import { el } from '../../core/dom.js';
import { kitId } from '../../core/kitLink.js';
import { FINAL_SIZE, finalField } from './finalists.js';
import { METHOD_WORDS } from './words.js';
import { cutState } from './runSheet.js';

export const PREVIEW_ROWS = 8;

// Pure. { state: 'empty'|'rows', rows, hidden, cutAfter, note }.
//   rows: [{ id, position, name, played, points, votes, withdrawn }] (the Final field first once it is known)
//   cutAfter: how many rows sit above the cut line (0 when there is no line to draw)
export function describeStandings(data) {
  const name = (id) => data.entries?.find((e) => e.id === id)?.display_name ?? 'A brewer';
  const { rows, pick, settlement, settled } = cutState(data);
  if (!rows.some((r) => r.played > 0 || r.walkoversMissed > 0))
    return { state: 'empty', rows: [], hidden: 0, cutAfter: 0, note: '' };
  // The Final field is the one finalists.js names (withdrawn brewers skipped), so the line sits where the field ends even
  // when someone who withdrew is still in the top rows. Unsettled: no clear field, so the first places only.
  let ordered = rows;
  let cutAfter = Math.min(FINAL_SIZE, rows.length);
  if (settled) {
    const through = settlement ? settlement.through_entry_ids : [];
    const field = new Set(finalField(rows, pick, { wentThrough: through }));
    ordered = [...rows.filter((r) => field.has(r.id)), ...rows.filter((r) => !field.has(r.id))];
    cutAfter = field.size;
  }
  const shown = ordered.slice(0, PREVIEW_ROWS).map((r) => ({
    id: r.id,
    position: r.position,
    name: name(r.id),
    played: r.played,
    points: r.points,
    votes: r.votes,
    withdrawn: r.withdrawn,
  }));
  let note = 'Draft. The cut and the Final are confirmed in the console.';
  if (!pick.settled && !settled)
    note = `${pick.contested.map(name).join(', ')} are level on points, 1st places and votes at the cut. The organiser settles it and says how.`;
  else if (settlement && !pick.settled)
    note = `Level at the cut, settled by ${(METHOD_WORDS[settlement.method] ?? settlement.method).toLowerCase()} (recorded).`;
  return {
    state: 'rows',
    rows: shown,
    hidden: Math.max(0, ordered.length - shown.length),
    cutAfter: cutAfter < shown.length ? cutAfter : 0,
    note,
  };
}

export function buildStandingsPreview(data) {
  const view = describeStandings(data);
  const headingId = kitId('liga-dash-table-heading');
  const parts = [
    el('div', { className: 'needs-you-head' }, [
      el('h2', { id: headingId, className: 'ok-card-heading', text: 'League table' }),
      el('span', { className: 'eyebrow', text: 'Preview' }),
    ]),
  ];
  if (view.state === 'empty') {
    parts.push(
      el('p', {
        className: 'empty',
        text: 'The table appears after the first match is confirmed.',
      }),
    );
  } else {
    const body = [];
    view.rows.forEach((row, index) => {
      body.push(
        el('tr', { className: row.withdrawn ? 'liga-dash-gone' : '' }, [
          el('td', { className: 'mono', text: String(row.position) }),
          el('th', { attrs: { scope: 'row' } }, [
            document.createTextNode(row.name),
            ...(row.withdrawn
              ? [el('span', { className: 'liga-dash-tag', text: 'Withdrew' })]
              : []),
          ]),
          el('td', { className: 'mono liga-dash-played', text: String(row.played) }),
          el('td', { className: 'mono', text: String(row.points) }),
          el('td', { className: 'mono', text: String(row.votes) }),
        ]),
      );
      if (view.cutAfter && index === view.cutAfter - 1)
        body.push(
          el('tr', {}, [
            el('td', { attrs: { colspan: '5' } }, [
              el('div', {
                className: 'cutline',
                text: `The cut · top ${view.cutAfter} go to the Final`,
              }),
            ]),
          ]),
        );
    });
    parts.push(
      el('table', { className: 'liga-dash-table' }, [
        el('thead', {}, [
          el(
            'tr',
            {},
            ['#', 'Brewer', 'Played', 'Pts', 'Votes'].map((h, i) =>
              el('th', {
                text: h,
                className: i === 2 ? 'liga-dash-played' : '',
                attrs: { scope: 'col' },
              }),
            ),
          ),
        ]),
        el('tbody', {}, body),
      ]),
    );
    if (view.hidden > 0)
      parts.push(
        el('p', { className: 'ok-card-note', text: `${view.hidden} more in the console.` }),
      );
    parts.push(el('p', { className: 'ok-card-note', text: view.note }));
  }
  return el('section', { className: 'ok-card', attrs: { 'aria-labelledby': headingId } }, parts);
}
