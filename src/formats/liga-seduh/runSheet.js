// Liga Seduh's run sheet: what phase the event is in and what needs the organiser, derived from the reads the console
// already makes (loadLiga). Pure (rows in, phases and warnings out: no DOM, no database, no clock); core/runSheet.js,
// core/runStrip.js and core/needsYou.js draw what this returns. Nothing is stored: derived on every load.
//
// Phases, in order: Setup, Rounds, The cut, Final, Published. Each is { id, label, status, count, progress,
// nextAction: { label, href }, blockedReason } (the contract in core/runSheet.js).
//
// Rules this file keeps:
//   - Who is level, who goes through and what a match resolves to are never worked out here: they come from
//     standings.js, finalists.js and resolveMatch.js (`matchStage`).
//   - Whether the results are PUBLISHED comes in as `data.published` (true, false, or null when unread); null never says "publish".
import { deriveStandings } from './standings.js';
import { pickFinalists } from './finalists.js';
import { matchStage, resolveMatch } from './resolveMatch.js';
import { regularMatches } from './playState.js';

export function ligaLinks(eventId) {
  const home = `#/events/${encodeURIComponent(eventId)}`;
  return { home, console: `${home}/liga/matches` };
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const played = (matches) => regularMatches(matches).filter((m) => m.type !== 'rest');

// The table as the console builds it (confirmed regular matches only; the Final never feeds it).
export function tableRows(data) {
  return deriveStandings(
    (data.brewers ?? []).map((b) => ({
      id: b.entry_id,
      withdrawnAfterRound: b.withdrawn_after_round,
    })),
    regularMatches(data.matches ?? []),
  );
}

// What the cut looks like now: the pick, and whether a settlement already covers it. `through` is the Final field.
export function cutState(data) {
  const rows = tableRows(data);
  const pick = pickFinalists(rows);
  const settlement = (data.settlements ?? [])[0] ?? null;
  const wentThrough = settlement?.through_entry_ids ?? [];
  const settled = pick.settled || (settlement ? wentThrough.length === pick.places : false);
  return { rows, pick, settlement, settled };
}

const nameFor = (data) => (id) =>
  data.entries?.find((e) => e.id === id)?.display_name ?? 'A brewer';

function roundTotals(data) {
  const rounds = new Map();
  for (const m of played(data.matches ?? [])) {
    const r = rounds.get(m.round) ?? { total: 0, done: 0 };
    r.total += 1;
    if (m.confirmed) r.done += 1;
    rounds.set(m.round, r);
  }
  return [...rounds.entries()].sort((a, b) => a[0] - b[0]);
}

function setupPhase(data, links) {
  const active = (data.entries ?? []).filter((e) => !e.withdrawn).length;
  const started = (data.matches ?? []).length > 0;
  const rounds = data.settings?.rounds;
  const count = `${plural(active, 'brewer', 'brewers')}${rounds ? ` · ${plural(rounds, 'round', 'rounds')}` : ''}`;
  const base = { id: 'setup', label: 'Setup', count };
  if (started) return { ...base, status: 'done', nextAction: null, blockedReason: null };
  if (active < 2)
    return {
      ...base,
      status: 'blocked',
      nextAction: { label: 'Add brewers', href: links.console },
      blockedReason: 'Add at least 2 brewers.',
    };
  return { ...base, status: 'in_progress', nextAction: null, blockedReason: null };
}

function roundsPhase(data, links, setup) {
  const matches = played(data.matches ?? []);
  if (matches.length === 0) {
    if (setup.status === 'blocked')
      return {
        id: 'rounds',
        label: 'Rounds',
        status: 'waiting',
        count: 'Not drawn',
        nextAction: null,
        blockedReason: 'Waiting for Setup.',
      };
    return {
      id: 'rounds',
      label: 'Rounds',
      status: 'not_started',
      count: 'Not drawn',
      nextAction: { label: 'Draw and start', href: links.console },
      blockedReason: null,
    };
  }
  const totals = roundTotals(data);
  const done = matches.filter((m) => m.confirmed).length;
  const touched = matches.filter(
    (m) => !m.confirmed && Object.keys(m.counts ?? {}).length > 0,
  ).length;
  const count = totals.map(([r, t]) => `R${r} ${t.done}/${t.total}`).join(' · ');
  const progress = { done, active: touched, total: matches.length };
  if (done === matches.length)
    return {
      id: 'rounds',
      label: 'Rounds',
      status: 'done',
      count: `${plural(matches.length, 'match', 'matches')} confirmed`,
      progress,
      nextAction: null,
      blockedReason: null,
    };
  const current = totals.find(([, t]) => t.done < t.total);
  const [round, t] = current;
  return {
    id: 'rounds',
    label: `Round ${round} of ${totals.length}`,
    status: 'in_progress',
    count: `${plural(t.total - t.done, 'match', 'matches')} left to confirm · ${count}`,
    progress,
    nextAction: { label: `Open round ${round}`, href: links.console },
    blockedReason: null,
  };
}

function cutPhase(data, links, rounds) {
  const base = { id: 'cut', label: 'The cut' };
  const hasFinal = (data.matches ?? []).some((m) => m.isFinal);
  if (hasFinal) {
    const { settlement } = cutState(data);
    return {
      ...base,
      status: 'done',
      count: settlement ? 'Settled and recorded' : 'Top 3 through',
      nextAction: null,
      blockedReason: null,
    };
  }
  if (rounds.status !== 'done')
    return {
      ...base,
      status: 'waiting',
      count: 'Top 3 go to the Final',
      nextAction: null,
      blockedReason: 'Waiting for the rounds.',
    };
  const { settled, pick } = cutState(data);
  if (settled)
    return {
      ...base,
      status: 'done',
      count: 'Top 3 are clear',
      nextAction: null,
      blockedReason: null,
    };
  return {
    ...base,
    status: 'blocked',
    count: `${plural(pick.contested.length, 'brewer', 'brewers')} level for ${plural(pick.places, 'place', 'places')}`,
    nextAction: { label: 'Settle the tie', href: links.console },
    blockedReason: 'Brewers are level at the cut. Say who goes through and how it was settled.',
  };
}

function finalPhase(data, links, cut) {
  const base = { id: 'final', label: 'Final' };
  const finalMatch = (data.matches ?? []).find((m) => m.isFinal);
  const judges = (data.judges ?? []).length;
  if (finalMatch?.confirmed) {
    const [first] = champion(data);
    return {
      ...base,
      status: 'done',
      count: first ? `${nameFor(data)(first)} is champion` : 'Confirmed',
      nextAction: null,
      blockedReason: null,
    };
  }
  if (finalMatch)
    return {
      ...base,
      status: 'in_progress',
      count: 'Votes are being counted',
      nextAction: { label: 'Open the Final', href: links.console },
      blockedReason: null,
    };
  if (cut.status !== 'done')
    return {
      ...base,
      status: 'waiting',
      count: judges >= 2 ? '2 Final judges named' : 'Judges not named',
      nextAction: null,
      blockedReason: 'Waiting for the cut.',
    };
  if (judges < 2)
    return {
      ...base,
      status: 'blocked',
      count: 'Judges not named',
      nextAction: { label: 'Name the Final judges', href: links.console },
      blockedReason: 'Name the 2 Final judges, then start the Final.',
    };
  return {
    ...base,
    status: 'not_started',
    count: '2 Final judges named',
    nextAction: { label: 'Start the Final', href: links.console },
    blockedReason: null,
  };
}

// The Final's places, best first, from resolveMatch (never re-derived here).
export function champion(data) {
  const finalMatch = (data.matches ?? []).find((m) => m.isFinal && m.confirmed);
  const result = finalMatch ? resolveMatch(finalMatch) : null;
  return result ? result.placements : [];
}

// `data.published` is the advisory read of the public archive: true, false, or null when it was not read or failed. The
// phase never claims something is unfinished that may be done: an unknown answer only points at the Results card, which
// checks for itself. A test event is never published (D9), so it has nothing left to do here.
function publishedPhase(data, links, final) {
  const base = { id: 'published', label: 'Published' };
  if (final.status !== 'done')
    return {
      ...base,
      status: 'waiting',
      count: '',
      nextAction: null,
      blockedReason: 'Waiting for the Final.',
    };
  if (data.event?.is_test)
    return {
      ...base,
      status: 'done',
      count: 'Test event: nothing is published',
      nextAction: null,
      blockedReason: null,
    };
  if (data.published === true)
    return {
      ...base,
      status: 'done',
      count: 'On the public results',
      nextAction: null,
      blockedReason: null,
    };
  if (data.published === false)
    return {
      ...base,
      label: 'Publish the results',
      status: 'in_progress',
      count: 'Use the Results card on this page',
      // this page: the dashboard scrolls to its own Results card when the link is used
      nextAction: { label: 'Go to the Results card', href: links.home },
      blockedReason: null,
    };
  return {
    ...base,
    label: 'Results',
    status: 'in_progress',
    count: 'Check the Results card on this page',
    nextAction: null,
    blockedReason: null,
  };
}

export function deriveLigaPhases(data) {
  const links = ligaLinks(data.eventId);
  const setup = setupPhase(data, links);
  const rounds = roundsPhase(data, links, setup);
  const cut = cutPhase(data, links, rounds);
  const final = finalPhase(data, links, cut);
  return [setup, rounds, cut, final, publishedPhase(data, links, final)];
}

export function currentPhaseLabel(phases) {
  const current = phases.find((p) => p.status !== 'done');
  return current ? current.label : 'Complete';
}

// Warnings for core/needsYou.js: [{ id, severity, text, href, actionLabel }]. `severity` is error | warning | info.
export function deriveLigaWarnings(data) {
  const links = ligaLinks(data.eventId);
  const name = nameFor(data);
  const out = [];
  const label = (m) => `Round ${m.round}, match ${m.position}`;
  const group = (m) => m.brewerIds.map(name).join(', ');
  for (const m of data.matches ?? []) {
    if (m.confirmed || m.type === 'rest') continue;
    const where = `${m.isFinal ? 'The Final' : label(m)} (${group(m)})`;
    if (m.type === 'walkover') {
      out.push({
        id: `walkover-${m.id}`,
        severity: 'warning',
        text: `${label(m)}: ${name(m.brewerIds[1])} is not here. ${name(m.brewerIds[0])} wins by walkover, 3 points.`,
        href: links.console,
        actionLabel: 'Open the match',
      });
      continue;
    }
    const stage = matchStage(m);
    if (stage === 'judge')
      out.push({
        id: `judge-${m.id}`,
        severity: 'warning',
        text: `${where}: level on votes. The tiebreaker judge must pick the winner.`,
        href: links.console,
        actionLabel: 'Open the match',
      });
    else if (stage === 'revote')
      out.push({
        id: `revote-${m.id}`,
        severity: 'warning',
        text: `${where}: everyone revotes to set the order of the level cups.`,
        href: links.console,
        actionLabel: 'Open the match',
      });
    else if (stage === 'ready')
      out.push({
        id: `ready-${m.id}`,
        severity: 'info',
        text: `${where}: the votes are in. Confirm the result.`,
        href: links.console,
        actionLabel: 'Open the match',
      });
    if (m.absentId)
      out.push({
        id: `absent-${m.id}`,
        severity: 'info',
        text: `${label(m)}: ${name(m.absentId)} is marked as not coming. The other two play as a duo.`,
        href: links.console,
        actionLabel: 'Open the match',
      });
  }
  const regular = played(data.matches ?? []);
  const allDone = regular.length > 0 && regular.every((m) => m.confirmed);
  const hasFinal = (data.matches ?? []).some((m) => m.isFinal);
  if (allDone && !hasFinal) {
    const { settled, pick } = cutState(data);
    if (!settled)
      out.push({
        id: 'cut-tie',
        severity: 'warning',
        text: `${plural(pick.contested.length, 'brewer', 'brewers')} are level at the cut. Say who goes through and how it was settled.`,
        href: links.console,
        actionLabel: 'Settle the tie',
      });
  }
  if (regular.length > 0 && !hasFinal && (data.judges ?? []).length < 2)
    out.push({
      id: 'final-judges',
      severity: allDone ? 'warning' : 'info',
      text: 'Name the 2 Final judges before the Final.',
      href: links.console,
      actionLabel: 'Name judges',
    });
  if (data.queuedCount > 0)
    out.push({
      id: 'queued',
      severity: 'warning',
      text: `${plural(data.queuedCount, 'change is', 'changes are')} saved on this device and not sent yet.`,
      href: links.console,
      actionLabel: 'Open the console',
    });
  return out;
}
