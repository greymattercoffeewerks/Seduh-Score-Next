// "What they brought": how the brewer types and filters people chose did over the confirmed matches, as two small tables. It
// only reports what was noted (free text, optional); it ranks nothing and decides nothing. Pure view over brought.js.
import { el } from '../../core/dom.js';
import { summariseBrought } from './brought.js';

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function table(caption, heading, groups) {
  const t = el('table', { className: 'liga-table liga-brought-table' });
  t.append(
    el('caption', { className: 'liga-caption', text: caption }),
    el('thead', {}, [
      el(
        'tr',
        {},
        [heading, 'Played', 'Wins', 'Points'].map((h) =>
          el('th', { text: h, attrs: { scope: 'col' } }),
        ),
      ),
    ]),
  );
  const body = el('tbody');
  for (const g of groups) {
    body.append(
      el('tr', {}, [
        el('th', { text: g.label, attrs: { scope: 'row' } }),
        el('td', { text: String(g.played) }),
        el('td', { text: String(g.wins) }),
        el('td', { text: String(g.points) }),
      ]),
    );
  }
  t.append(body);
  return t;
}

// Returns null while nothing has been noted on a confirmed match, so the screen shows no empty card.
export function renderBroughtCard(matches) {
  const sum = summariseBrought(matches);
  if (sum.brewers.length === 0 && sum.filters.length === 0) return null;
  const section = el('section', {
    className: 'liga-card',
    attrs: { 'aria-labelledby': 'liga-brought-h', 'data-tour': 'liga-brought' },
  });
  section.append(
    el('h2', { id: 'liga-brought-h', text: 'What they brought' }),
    el('p', {
      className: 'liga-note',
      text: `Noted for ${sum.noted} of ${plural(sum.seats, 'seat')} in the matches played so far. A note, not a rule: anyone may bring anything.`,
    }),
  );
  if (sum.brewers.length) section.append(table('Brewers', 'Brewer', sum.brewers));
  if (sum.filters.length) section.append(table('Filters', 'Filter', sum.filters));
  return section;
}
