// Throwdown's phone body (the audience view): what core/viewer-shell.js mounts once a Throwdown live session has
// content. The green band first (core/viewerHero.js: the champion, or the latest result), then one column: earlier results, what is being played now
// and the bracket by round. Reads only the live payload (liveSession.js). The TEST banner is the shell's
// (it is told isTest by the live row), so it is on this surface from the first publish.
//
// Words, never colour alone: the winner is labelled "Winner", a walkover says "Walkover", a bye says "Bye". Names are set as
// text. A round that has not been earned does not appear (the payload never contains one).
import { el } from '../../core/dom.js';
import { createViewerHero } from '../../core/viewerHero.js';
import { buildMatchBlock, buildResultRow, buildRound } from '../../core/vocabulary.js';

export function hasThrowdownPublicContent(payload) {
  return Boolean(payload && typeof payload === 'object' && (payload.eventName || payload.rounds));
}

// A match as the shared vocabulary draws it (core/vocabulary.js): decided with a winner is a scoreboard, anything else is
// the "vs" block with its status in words. The score is winner first (the sides are listed in bracket order, which is why
// the old line could say "0 to 1"). A walkover or a bye has no counts: the word stands where the numbers would.
function matchNode(match) {
  // a redemption group lists its brewers ("Group 2: A, B, C"): none is "versus" another, and every brewer's votes are said
  if (match.pool) {
    const winner = match.sides.find((s) => s.winner);
    const counts = match.sides.map((s) => s.votes);
    const split = counts.every((n) => typeof n === 'number')
      ? ` · ${[...counts].sort((a, b) => b - a).join(' to ')}`
      : '';
    const note = match.decided
      ? match.resultKind === 'walkover'
        ? `${winner?.name ?? 'The winner'} wins · Walkover`
        : `${winner ? `${winner.name} wins` : 'Decided'}${split}`
      : match.judging
        ? 'Judges scoring'
        : 'Being decided';
    const names = match.sides.map((s) => s.name ?? 'To be decided').join(', ');
    return buildMatchBlock({ names: [`Group ${match.number}: ${names}`], note });
  }
  // a solo round (one brewer): the word stands where the opponent would be
  if (match.solo) {
    const note = match.decided
      ? match.soloOutcome === 'failed'
        ? 'Out'
        : 'Through'
      : 'Solo round';
    return buildMatchBlock({ names: [match.sides[0]?.name ?? 'To be decided'], note });
  }
  const winner = match.sides.find((s) => s.winner);
  const loser = match.sides.find((s) => !s.winner);
  if (match.decided && winner) {
    const note =
      match.resultKind === 'walkover' ? 'Walkover' : match.resultKind === 'bye' ? 'Bye' : null;
    const counted =
      Boolean(loser) && typeof winner.votes === 'number' && typeof loser.votes === 'number';
    return buildResultRow({
      winner: { name: winner.name ?? 'To be decided', score: counted ? winner.votes : null },
      loser: loser
        ? { name: loser.name ?? 'To be decided', score: counted ? loser.votes : null }
        : null,
      note: counted ? null : note,
    });
  }
  return buildMatchBlock({
    names: match.sides.map((s) => s.name ?? 'To be decided'),
    note: match.decided ? 'Decided' : match.judging ? 'Judges scoring' : 'Being decided',
  });
}

function matchList(matches) {
  return el(
    'ul',
    { className: 'td-phone-list' },
    matches.map((m) => el('li', {}, [matchNode(m)])),
  );
}

function card(title, children) {
  return el('section', { className: 'card td-phone-card' }, [
    el('h2', { text: title }),
    ...children,
  ]);
}

// What the green band says: the champion, else the latest result, else where the event has got to. A redemption group or a
// solo round has no winner and loser to set against each other, so it stays in the lists below.
function heroOf(payload) {
  const base = { eventName: payload.eventName };
  if (payload.champion) {
    const { name, runnerUp, thirdPlace } = payload.champion;
    return {
      ...base,
      className: 'td-phone-champion',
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
      notes: [`${payload.competitors ?? 0} competitors. The draw has not been made yet.`],
    };
  }
  // a bye is a place in the next round, not something that was played
  const latest = payload.recent?.find((m) => m.resultKind !== 'bye');
  const winner = latest?.sides.find((s) => s.winner);
  if (!winner?.name || latest.pool || latest.solo) return base;
  const loser = latest.sides.find((s) => !s.winner);
  const counted = typeof winner.votes === 'number' && typeof loser?.votes === 'number';
  return {
    ...base,
    latest,
    kicker: ['Latest result', latest.roundLabel].filter(Boolean).join(', '),
    lines: [
      { name: winner.name, score: counted ? winner.votes : null, won: true },
      ...(loser?.name ? [{ name: loser.name, score: counted ? loser.votes : null }] : []),
    ],
    notes: [latest.resultKind === 'walkover' ? 'Walkover' : null],
  };
}

export function createThrowdownViewerBody() {
  const buildHero = createViewerHero();
  const userOpen = new Map();
  function renderBody(container, payload) {
    const cards = [];
    const { latest, ...hero } = heroOf(payload);
    // The band already shows the newest one.
    const recent = (payload.recent ?? []).filter((m) => m !== latest);
    if (recent.length) {
      cards.push(card(latest ? 'Earlier results' : 'Latest results', [matchList(recent)]));
    }
    if (payload.nowPlaying?.length) {
      cards.push(card('Now playing', [matchList(payload.nowPlaying)]));
    }
    // The newest round is open, earlier ones are closed; a person's own open or close is kept across live updates
    // (the shell rebuilds the body on every publish), keyed by the round's id.
    const rounds = payload.rounds ?? [];
    [...rounds].reverse().forEach((round, i) => {
      const key = round.id ?? round.label;
      const decided = round.matches.filter((m) => m.decided).length;
      const done = decided === round.matches.length;
      cards.push(
        buildRound({
          className: 'card td-phone-card',
          eyebrow: `${round.label}${done ? ' \u00b7 Done' : ' \u00b7 Now'}`,
          title: round.roundLabel ?? round.label,
          count: `${decided} of ${round.matches.length} decided`,
          open: userOpen.has(key) ? userOpen.get(key) : i === 0,
          onToggle: (open) => userOpen.set(key, open),
          focusKey: `round-${key}`,
          children: [matchList(round.matches)],
        }),
      );
    });
    container.append(buildHero(hero), el('div', { className: 'td-phone' }, cards));
  }
  return { hasContent: hasThrowdownPublicContent, renderBody };
}
