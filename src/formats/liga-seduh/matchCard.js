// One Liga Seduh match on the organiser's screen: votes counted per cup, then (only when the rules call for it) the
// tiebreaker judge's pick and a revote, then Confirm. The card never works a result out itself: it asks resolveMatch.js
// what is missing (matchStage) and what the result would be (a preview); the database repeats the rules and is the authority.
import { el } from '../../core/dom.js';
import {
  asPresent,
  matchStage,
  resolveMatch,
  revotePool,
  voterCount,
  WALKOVER_POINTS,
} from './resolveMatch.js';
import { renderVoteCounter, shortName } from './voteCounter.js';

const STAGE_WORDS = {
  votes: 'Votes',
  judge: 'Judge',
  revote: 'Revote',
  ready: 'Ready',
  confirmed: 'Confirmed',
};
const PLACE = ['1st', '2nd', '3rd'];
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function describeKind(kind) {
  return (
    {
      clean: 'a clear result',
      sweep: 'a sweep, then a revote for 2nd and 3rd',
      judge: 'a deadlock, settled by the judge, then a revote',
      level_top: 'level for first, settled by a revote',
      level_bottom: 'level for second, settled by a revote',
      walkover: 'a walkover',
    }[kind] ?? kind
  );
}

export function resultLines(result, nameOf) {
  return result.placements.map((id, i) => ({
    id,
    text: `${PLACE[i]} ${nameOf(id)}`,
    detail: `${plural(result.points[id], 'point')} · ${plural(result.votesRec[id], 'vote')}`,
  }));
}

// "Someone didn't come" for ONE match (they stay in the event): offered on an unconfirmed regular group of three with no
// vote recorded yet. Once marked, the card says who and what follows, and can put them back until a vote is recorded.
function absenceBlock(match, { nameOf, confirmed, busy, locked, handlers }) {
  if (match.isFinal || confirmed) return match.absentId ? [absentNote(match, nameOf)] : [];
  const noVotes = Object.keys(match.counts ?? {}).length === 0 && !match.judgeVote;
  const off = busy || locked;
  const button = (id, text, absent) => {
    const b = el('button', {
      className: 'liga-pick',
      text,
      attrs: {
        type: 'button',
        'data-focus-key': `m-${match.id}-absent-${id}`,
        ...(off ? { 'aria-disabled': 'true' } : {}),
      },
    });
    b.addEventListener('click', () => {
      if (!off) handlers.markAbsent(id, absent);
    });
    return b;
  };
  if (match.absentId) {
    const out = [absentNote(match, nameOf)];
    if (noVotes)
      out.push(
        button(match.absentId, `${shortName(nameOf(match.absentId))} is here after all`, false),
      );
    return out;
  }
  if (match.type !== 'triad' || !noVotes) return [];
  // One button per row, full width, so "Dewi H. didn't come" is never cut off on a phone.
  const row = el('div', { className: 'liga-absent-row' });
  for (const id of match.brewerIds)
    row.append(button(id, `${shortName(nameOf(id))} didn't come`, true));
  const box = el('details', { className: 'liga-note-box liga-absent' }, [
    el('summary', { text: "Someone didn't come to this match?" }),
    el('p', {
      className: 'liga-note',
      text: 'They stay in the event and score 0 here. The other two play each other: 3 points and 1.',
    }),
    row,
  ]);
  return [box];
}

function absentNote(match, nameOf) {
  const here = match.brewerIds.filter((id) => id !== match.absentId).map(nameOf);
  return el('p', {
    className: 'liga-note-box',
    text: `${nameOf(match.absentId)} did not come to this match: 0 points. ${here.join(' and ')} play each other.`,
  });
}

// match: the shape resolveMatch.js takes (with `id`, `round`, `position`, `confirmed`), already laid over with queued taps.
// handlers: { setVotes(stage, cupId, n, { total, need, what }), pickJudge(id), markAbsent(id, absent), confirmResult(placings), reopen(placings) } (all return nothing; the screen queues writes).
export function renderMatchCard(
  match,
  { nameOf, busy = false, locked = false, reopenArmed = false, handlers, label = null },
) {
  const confirmed = match.confirmed;
  const stage = confirmed ? 'confirmed' : match.type === 'rest' ? 'ready' : matchStage(match);
  const title = label ?? `Round ${match.round} · Match ${match.position}`;
  const card = el('article', {
    className: 'liga-match',
    attrs: { 'data-match': match.id, 'data-stage': stage, 'aria-label': title },
  });
  card.append(
    el('div', { className: 'liga-match-head' }, [
      el('h3', {
        className: 'liga-match-title',
        id: `m-${match.id}-title`,
        text: title,
        attrs: { tabindex: '-1' },
      }),
      el('span', { className: `liga-tag liga-tag-${stage}`, text: STAGE_WORDS[stage] }),
    ]),
    el('p', {
      className: 'liga-note',
      text: match.brewerIds.map((id) => shortName(nameOf(id))).join(' · '),
    }),
  );

  if (match.type === 'rest') {
    card.append(
      el('p', {
        text: `${nameOf(match.brewerIds[0])} rests this round: there is no match to play, and no points.`,
      }),
    );
    return card;
  }
  if (match.type === 'walkover') {
    const [present, absent] = match.brewerIds;
    card.append(
      el('p', {
        text: `${nameOf(present)} wins by walkover (${nameOf(absent)} did not come): ${plural(WALKOVER_POINTS, 'point')}.`,
      }),
    );
  } else {
    const play = asPresent(match);
    const cups = play.brewerIds.map((id) => ({ id, name: nameOf(id) }));
    const need = voterCount(match);
    card.append(...absenceBlock(match, { nameOf, confirmed, busy, locked, handlers }));
    card.append(
      el('b', { className: 'liga-q', text: 'How many votes did each cup get?' }),
      renderVoteCounter({
        idPrefix: `m-${match.id}-first`,
        cups,
        counts: match.counts,
        need,
        disabled: confirmed || busy || locked,
        onSet: (cup, n, info) => handlers.setVotes('first', cup, n, info),
      }),
    );
    if (!confirmed && (stage === 'judge' || match.judgeVote)) {
      const note = el('div', { className: 'liga-note-box' }, [
        el('b', {
          text: play.type === 'duo' ? 'Level, 1-1.' : 'Deadlock, 1-1-1.',
        }),
        el('span', { text: ' The tiebreaker judge picks the winner.' }),
      ]);
      const row = el('div', {
        className: 'liga-cols',
        attrs: { style: `--n:${play.brewerIds.length}` },
      });
      for (const id of play.brewerIds) {
        const b = el('button', {
          className: 'liga-pick',
          text: shortName(nameOf(id)),
          attrs: {
            type: 'button',
            'aria-pressed': String(match.judgeVote === id),
            'aria-label': `The judge picks ${nameOf(id)}`,
            'data-focus-key': `m-${match.id}-judge-${id}`,
            ...(busy || locked ? { 'aria-disabled': 'true' } : {}),
          },
        });
        b.addEventListener('click', () => {
          if (busy || locked) return;
          handlers.pickJudge(id);
        });
        row.append(b);
      }
      note.append(row);
      card.append(note);
    }
    const pool = !confirmed ? revotePool(match) : null;
    if (pool) {
      card.append(
        el('div', { className: 'liga-note-box' }, [
          el('b', { text: 'Revote' }),
          el('span', {
            text: ` between ${pool.map((id) => shortName(nameOf(id))).join(' and ')}: count the new votes. It only orders them; no points are added.`,
          }),
          renderVoteCounter({
            idPrefix: `m-${match.id}-revote`,
            cups: pool.map((id) => ({ id, name: nameOf(id) })),
            counts: match.revoteCounts,
            need,
            what: 'revotes',
            disabled: busy || locked,
            onSet: (cup, n, info) => handlers.setVotes('revote', cup, n, info),
          }),
        ]),
      );
    }
  }

  const result = !confirmed && stage !== 'ready' ? null : resolveMatch(match);
  if (result) {
    card.append(
      el(
        'ol',
        { className: 'liga-result' },
        resultLines(result, nameOf).map((line) =>
          el('li', {}, [el('span', { text: line.text }), el('b', { text: line.detail })]),
        ),
      ),
      el('p', { className: 'liga-note', text: `Decided by ${describeKind(result.kind)}.` }),
    );
  }
  if (stage === 'ready') {
    const ok = el('button', {
      className: 'btn btn-primary tap-target',
      text: 'Confirm result',
      attrs: { type: 'button', 'data-focus-key': `m-${match.id}-confirm` },
    });
    if (busy || locked) ok.setAttribute('aria-disabled', 'true');
    ok.addEventListener('click', () => {
      if (busy || locked) return;
      handlers.confirmResult(result.placements);
    });
    card.append(ok);
  }
  // The Final is undone with the screen's own "Undo the Final" (the database refuses liga_reopen_match once it exists).
  if (confirmed && !locked && !match.isFinal) {
    const undo = el('button', {
      className: 'btn btn-outline tap-target',
      text: reopenArmed ? 'Tap again to undo this result' : 'Undo result',
      attrs: { type: 'button', 'data-focus-key': `m-${match.id}-reopen` },
    });
    if (busy) undo.setAttribute('aria-disabled', 'true');
    undo.addEventListener('click', () => {
      if (!busy) handlers.reopen(resolveMatch(match)?.placements);
    });
    card.append(undo);
  }
  return card;
}
