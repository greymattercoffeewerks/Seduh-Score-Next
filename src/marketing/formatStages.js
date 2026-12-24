// The four small stages on the Formats page, one per live format: three cups to try, a team match adding itself up, a
// bracket whose line finds its winner, a league table that settles round by round. Each is drawn in its FINISHED state; where the browser can watch scrolling and the
// visitor has not asked for less motion, the last three reset and play once as they come into view.
//
// The BTC, Throwdown and Liga Seduh stages are illustrations with invented names: labelled "Sample" and hidden from assistive tech
// on their outermost element. The cups are a real control, so they are not hidden.
import { el, svgEl } from '../core/dom.js';

const STEP_MS = 150;

const stage = (className, children, hidden = true) =>
  el(
    'div',
    {
      className: `tour-stage ${className}`,
      attrs: { 'data-surface': 'stage', ...(hidden && { 'aria-hidden': 'true' }) },
    },
    children,
  );
const sampleNote = () => el('p', { className: 'tour-stage-sample', text: 'Sample' });

// Runs `play` once when the node is half in view. Returns false (nothing will play) without support or with reduced motion.
function playOnceInView(node, play) {
  if (typeof IntersectionObserver === 'undefined') return false;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
  const observer = new IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      play();
    },
    { threshold: 0.5 },
  );
  observer.observe(node);
  return true;
}

// ---------- Cup Taster: spot the odd cup ----------

const ODD_CUP = 1;
const CUP_SAYS = {
  start: 'One cup is a different shade. Tap it.',
  right: 'That’s the one. On the day it is done by taste, against the clock.',
  wrong: 'Not that one. Look again.',
};

function cupDrawing(odd) {
  const svg = svgEl('svg', { viewBox: '0 0 100 100', 'aria-hidden': 'true', focusable: 'false' });
  const ring = (r, className) => svgEl('circle', { cx: 50, cy: 50, r, class: className });
  svg.append(
    ring(46, 'tour-cup-rim'),
    ring(40, 'tour-cup-well'),
    ring(36, `tour-cup-coffee${odd ? ' tour-cup-coffee-odd' : ''}`),
    svgEl('path', { d: 'M24 40a28 28 0 0 1 20-17', class: 'tour-cup-shine' }),
  );
  return svg;
}

export function cupStage() {
  const says = el('p', {
    className: 'tour-stage-says',
    text: CUP_SAYS.start,
    attrs: { role: 'status', 'aria-live': 'polite' },
  });
  const cups = [0, 1, 2].map((i) =>
    el(
      'button',
      {
        className: 'tour-cup-pick',
        attrs: { type: 'button', 'aria-label': `Cup ${i + 1}`, 'aria-pressed': 'false' },
      },
      [cupDrawing(i === ODD_CUP)],
    ),
  );
  cups.forEach((cup, i) =>
    cup.addEventListener('click', () => {
      const right = i === ODD_CUP;
      cups.forEach((other) => {
        other.setAttribute('aria-pressed', String(other === cup));
        other.classList.toggle('is-right', other === cup && right);
      });
      says.textContent = right ? CUP_SAYS.right : CUP_SAYS.wrong;
    }),
  );
  return stage(
    'tour-stage-cups',
    [
      el(
        'div',
        { className: 'tour-cups', attrs: { role: 'group', 'aria-label': 'Three cups of coffee' } },
        cups,
      ),
      says,
    ],
    false,
  );
}

// ---------- BTC: three tokens a cup ----------

// Follows the real scoring (src/formats/btc/scoring.js, not imported here): 15 preliminary cups, each split from three
// tokens between the teams; more tokens earns +5, the fastest team +2. The totals are derived, so the picture cannot
// show a split that is not three tokens.
export const BTC_BOARD = Object.freeze({
  teams: ['Kopi Kaki', 'Roast Rangers'],
  cups: [
    [2, 1],
    [3, 0],
    [1, 2],
    [2, 1],
    [2, 1],
    [3, 0],
    [1, 2],
    [2, 1],
    [2, 1],
    [1, 2],
    [2, 1],
    [1, 2],
    [2, 1],
    [1, 2],
    [1, 2],
  ],
  moreTokensBonus: 5,
  fastestBonus: 2,
  fastestTeam: 1,
});

export function btcBoardTotals(board = BTC_BOARD) {
  const tokens = [0, 0];
  for (const [a, b] of board.cups) {
    tokens[0] += a;
    tokens[1] += b;
  }
  const moreTokens = tokens[0] === tokens[1] ? -1 : tokens[0] > tokens[1] ? 0 : 1;
  const total = [...tokens];
  if (moreTokens >= 0) total[moreTokens] += board.moreTokensBonus;
  total[board.fastestTeam] += board.fastestBonus;
  return { tokens, total, moreTokens };
}

export function teamStage() {
  const { teams, cups, moreTokensBonus, fastestBonus, fastestTeam } = BTC_BOARD;
  const { total, moreTokens } = btcBoardTotals();
  const verdict = `More tokens earned ${teams[moreTokens]} +${moreTokensBonus}. ${teams[fastestTeam]} were fastest, for +${fastestBonus}.`;
  const scores = total.map((n) =>
    el('span', { className: 'tour-team-score tabular-nums', text: String(n) }),
  );
  const cells = cups.map(([a]) =>
    el(
      'span',
      { className: 'tour-tokens-cup' },
      [0, 1, 2].map((k) => el('i', { className: k < a ? 'tour-token-a' : 'tour-token-b' })),
    ),
  );
  const says = el('p', { className: 'tour-stage-says', text: verdict });
  const node = stage('tour-stage-team', [
    sampleNote(),
    el(
      'div',
      { className: 'tour-teams' },
      teams.map((name, i) =>
        el('div', { className: 'tour-team' }, [
          el('span', { className: 'tour-team-name', text: name }),
          scores[i],
        ]),
      ),
    ),
    el('div', { className: 'tour-tokens' }, cells),
    says,
  ]);

  const show = (score) => score.forEach((n, i) => (scores[i].textContent = String(n)));
  const play = () => {
    const running = [0, 0];
    let i = 0;
    const timer = setInterval(() => {
      if (i === cups.length) {
        clearInterval(timer);
        show(total);
        says.textContent = verdict;
        return;
      }
      cells[i].classList.remove('is-waiting');
      cups[i].forEach((n, team) => (running[team] += n));
      show(running);
      i += 1;
    }, STEP_MS);
  };
  if (playOnceInView(node, play)) {
    show([0, 0]);
    cells.forEach((cell) => cell.classList.add('is-waiting'));
    says.textContent = 'Three tokens a cup, split by the judges.';
  }
  return node;
}

// ---------- Throwdown: the line finds the winner ----------

export function bracketStage() {
  const svg = svgEl('svg', { class: 'tour-bracket', viewBox: '0 0 440 236', focusable: 'false' });
  const line = (d, className) => svgEl('path', { d, class: className, pathLength: 1 });
  const word = (x, y, text, className) => {
    const node = svgEl('text', { x, y, class: className });
    node.textContent = text;
    return node;
  };
  svg.append(
    line(
      'M0 40h150v56H0M0 160h150v56H0M150 68h150v120M150 188h150M300 128h140',
      'tour-bracket-rail',
    ),
    line('M0 216h150v-28h150v-60', 'tour-bracket-run'),
    line('M0 40h150v28h150v60h140', 'tour-bracket-run tour-bracket-won'),
    word(0, 30, 'Aina', 'tour-bracket-name'),
    word(0, 86, 'Rizal', 'tour-bracket-out'),
    word(0, 150, 'Nur', 'tour-bracket-out'),
    word(0, 206, 'Iqbal', 'tour-bracket-name'),
    word(162, 58, 'Aina', 'tour-bracket-name tour-bracket-late'),
    word(162, 178, 'Iqbal', 'tour-bracket-name tour-bracket-late'),
    word(312, 116, 'Aina', 'tour-bracket-winner tour-bracket-late'),
  );
  const node = stage('tour-stage-bracket', [
    sampleNote(),
    svg,
    el('p', {
      className: 'tour-stage-says',
      text: 'Judges vote, the winner moves on, and the line follows.',
    }),
  ]);
  if (playOnceInView(node, () => node.classList.add('is-playing'))) {
    node.classList.add('is-waiting');
  }
  return node;
}

// ---------- Liga Seduh: the table settles round by round ----------

// Nine invented brewers, three rounds of blind groups of three, each group in finishing order. As in the real format
// nobody meets twice, and first, second and third earn 3, 1 and 0. The table is derived, so it cannot disagree with
// the groups.
export const LEAGUE_BOARD = Object.freeze({
  brewers: ['Aina', 'Rizal', 'Nur', 'Iqbal', 'Dewi', 'Hana', 'Faiz', 'Mei', 'Omar'],
  rounds: [
    [
      [0, 1, 2],
      [4, 3, 5],
      [8, 6, 7],
    ],
    [
      [3, 0, 6],
      [1, 4, 7],
      [8, 2, 5],
    ],
    [
      [8, 0, 4],
      [1, 6, 5],
      [2, 7, 3],
    ],
  ],
  points: [3, 1, 0],
  finalists: 3,
});

/** The table after `played` rounds: [{ brewer, points }], best first, level brewers in list order. */
export function leagueTable(played, board = LEAGUE_BOARD) {
  const rows = board.brewers.map((_, brewer) => ({ brewer, points: 0 }));
  for (const group of board.rounds.slice(0, played).flat())
    group.forEach((brewer, place) => (rows[brewer].points += board.points[place]));
  return rows.sort((a, b) => b.points - a.points || a.brewer - b.brewer);
}

const LEAGUE_ROUND_MS = 1100;

export function leagueStage() {
  const { brewers, rounds, finalists } = LEAGUE_BOARD;
  const verdict = 'Three points for first, one for second. The top three brew the Final.';
  const scores = brewers.map(() => el('span', { className: 'tour-league-points tabular-nums' }));
  const rows = brewers.map((name, i) =>
    el('div', { className: 'tour-league-row' }, [el('span', { text: name }), scores[i]]),
  );
  const says = el('p', { className: 'tour-stage-says', text: verdict });
  const node = stage('tour-stage-league', [
    sampleNote(),
    el('div', { className: 'tour-league' }, [...rows, el('i', { className: 'tour-league-cut' })]),
    says,
  ]);
  const show = (played) => {
    leagueTable(played).forEach(({ brewer, points }, place) => {
      rows[brewer].style.setProperty('--place', String(place));
      rows[brewer].classList.toggle('is-out', played === rounds.length && place >= finalists);
      scores[brewer].textContent = String(points);
    });
  };
  show(rounds.length);
  const play = () => {
    let played = 0;
    const timer = setInterval(() => {
      if (played === rounds.length) {
        clearInterval(timer);
        says.textContent = verdict;
        return;
      }
      played += 1;
      show(played);
      says.textContent = `Round ${played} of ${rounds.length}`;
    }, LEAGUE_ROUND_MS);
  };
  if (playOnceInView(node, play)) {
    show(0);
    says.textContent = 'Nine brewers, blind groups of three.';
  }
  return node;
}
