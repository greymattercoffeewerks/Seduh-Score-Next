// The dashboard's match list: what is being judged, what waits, what was just decided. It reads the bracket the
// dashboard already loaded and changes nothing; votes and results are entered on the Matches page. Names, titles and
// result words come from words.js, winners from `deriveBracket`: nothing is worked out here.
import { el } from '../../core/dom.js';
import { scoredCups } from './roundRole.js';
import { leadOf } from './votes.js';
import { RESULT_WORDS, matchTitle, resultLine } from './words.js';

const MAX_ROWS = 6;
// Past this many judges the squares are a wall, and the words say the same thing.
const MAX_SQUARES = 9;

const votesIn = (match) => match.sides.reduce((sum, side) => sum + (side.votes ?? 0), 0);

// A round decided on scoresheets takes no taps, so a count of votes would say "Not started" for ever.
const isScored = (match, settings) =>
  scoredCups(settings.modules?.scoresheet, match.roundPhase, match.roundSize) !== null;

// Pure. How far an undecided match has got, in words. `settings` is the event's saved setup.
export function matchProgress(match, settings) {
  if (match.soloPending) return 'Say whether the brewer went through';
  if (!match.playable) return 'Waiting for a brewer';
  if (isScored(match, settings)) return 'On scoresheets';
  const votes = votesIn(match);
  if (votes === 0) return 'Not started';
  if (votes < settings.judge_count) return `${votes} of ${settings.judge_count} votes`;
  const counts = match.sides.filter((side) => side.entryId).map((side) => side.votes ?? 0);
  return leadOf(counts.map((n) => ({ votes: n }))).level
    ? `Level at ${counts.join('–')}`
    : 'All votes are in';
}

// Pure. "Aina beat Omar" for a decided pair; every other match keeps its usual title.
export function dashboardTitle(match) {
  const winner = match.sides.find((side) => side.winner)?.name;
  const losers = match.sides.filter((side) => side.entryId && !side.winner);
  const pair = match.decided && !match.isPool && !match.isSolo && losers.length === 1;
  return pair && winner && losers[0].name ? `${winner} beat ${losers[0].name}` : matchTitle(match);
}

// Pure. A decided match's result, read in the title's order: "Omar beat Aina" is 2 to 1, whichever slot Omar sat in.
export function dashboardResult(match) {
  const seated = match.sides.filter((side) => side.entryId);
  if (match.resultKind === 'votes' && seated.length === 2) {
    const [won, lost] = seated[0].winner ? seated : [seated[1], seated[0]];
    return RESULT_WORDS.votes(won.votes, lost.votes);
  }
  return resultLine(match) ?? 'Decided';
}

// Pure. The rows to show: every open match in bracket order, then the newest results, up to `max`.
export function dashboardMatches(bracket, max = MAX_ROWS) {
  const all = bracket.rounds.flatMap((round) =>
    round.matches.map((match) => ({ match, round: round.label })),
  );
  const open = all.filter(({ match }) => !match.decided);
  const decided = all
    .filter(({ match }) => match.decided && !match.isBye)
    .reverse()
    .sort((a, b) => (b.match.confirmedAt ?? '').localeCompare(a.match.confirmedAt ?? ''));
  const rows = [...open, ...decided];
  return { rows: rows.slice(0, max), more: Math.max(0, rows.length - max) };
}

function row({ match, round }, settings) {
  const judgeCount = settings.judge_count;
  const votes = votesIn(match);
  const squares =
    match.playable && !isScored(match, settings) && judgeCount <= MAX_SQUARES
      ? el(
          'span',
          { className: 'td-dash-votes', attrs: { 'aria-hidden': 'true' } },
          Array.from({ length: Math.max(judgeCount, votes) }, (_, i) =>
            el('i', { className: i < votes ? 'is-in' : '' }),
          ),
        )
      : null;
  const title = dashboardTitle(match);
  const winner = match.sides.find((side) => side.winner)?.name;
  const nameWinner = match.isPool && winner;
  return el('li', { className: 'td-dash-match' }, [
    el('span', { className: 'td-dash-names', text: title }),
    el('span', {
      className: 'td-dash-round',
      text: nameWinner ? `${round}. ${winner} won` : round,
    }),
    el('span', { className: 'td-dash-state' }, [
      ...(squares ? [squares] : []),
      el('span', {
        className: match.decided && match.resultKind === 'votes' ? 'td-dash-score' : '',
        text: match.decided ? dashboardResult(match) : matchProgress(match, settings),
      }),
    ]),
  ]);
}

export function buildDashboardMatches({ bracket, settings, href }) {
  const { rows, more } = dashboardMatches(bracket);
  return el(
    'section',
    {
      className: 'ok-card td-dash-matches',
      attrs: { 'aria-labelledby': 'td-dash-matches-heading' },
    },
    [
      el('h2', { className: 'ok-card-heading', id: 'td-dash-matches-heading', text: 'Matches' }),
      el(
        'ul',
        { className: 'td-dash-list', attrs: { role: 'list' } },
        rows.map((item) => row(item, settings)),
      ),
      ...(more > 0
        ? [
            el('a', {
              className: 'td-dash-more tap-target',
              text: `See ${more} more on the Matches page`,
              attrs: { href },
            }),
          ]
        : []),
    ],
  );
}
