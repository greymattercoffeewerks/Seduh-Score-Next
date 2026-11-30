// Throwdown's match log as a CSV (the dashboard's Records card). Pure: a derived bracket in, a table spec out; the
// file is built by core/export.js's `buildCsv` (RFC 4180 quoting of commas, quotes and line breaks), which
// core/recordsCard.js's `csvText` also accepts as a table spec. Nothing here decides a winner: `deriveBracket`
// already did, and the log only words it.
import { buildCsv } from '../../core/export.js';
import { formatGeneratedAt } from '../../core/signOffSheet.js';
import { soloResultLine } from './soloRound.js';

export const MATCH_LOG_COLUMNS = Object.freeze([
  { key: 'round', label: 'Round' },
  { key: 'match', label: 'Match' },
  { key: 'competitorA', label: 'Competitor A' },
  { key: 'competitorB', label: 'Competitor B' },
  { key: 'votesA', label: 'Votes A' },
  { key: 'votesB', label: 'Votes B' },
  { key: 'resultKind', label: 'Result' },
  { key: 'winner', label: 'Winner' },
  { key: 'confirmedAt', label: 'Confirmed at' },
]);

// A redemption group holds 2 to 4 brewers, so a log with one needs the extra columns (Competitor C and D, Votes C and D). An
// event without a group keeps exactly the columns above: nothing about the module appears in its file.
const WIDE_COLUMNS = Object.freeze([
  { key: 'competitorA', label: 'Competitor A' },
  { key: 'competitorB', label: 'Competitor B' },
  { key: 'competitorC', label: 'Competitor C' },
  { key: 'competitorD', label: 'Competitor D' },
  { key: 'votesA', label: 'Votes A' },
  { key: 'votesB', label: 'Votes B' },
  { key: 'votesC', label: 'Votes C' },
  { key: 'votesD', label: 'Votes D' },
]);

// A log with a solo round (the solo round module) gains one column saying whether the brewer went through and, for a failure,
// the organiser's reason. An event without one keeps exactly the columns above.
const SOLO_COLUMN = Object.freeze({ key: 'soloResult', label: 'Solo round' });
const hasSolo = (bracket) =>
  bracket.rounds.some((round) => round.matches.some((match) => match.isSolo));

const isWide = (bracket) =>
  bracket.rounds.some((round) => round.matches.some((match) => match.sides.length > 2));

export function matchLogColumns(bracket) {
  let columns = MATCH_LOG_COLUMNS;
  if (isWide(bracket)) {
    const base = MATCH_LOG_COLUMNS.filter((c) => !/^(competitor|votes)[AB]$/.test(c.key));
    const at = base.findIndex((c) => c.key === 'resultKind');
    columns = [...base.slice(0, at), ...WIDE_COLUMNS, ...base.slice(at)];
  }
  if (hasSolo(bracket)) {
    const at = columns.findIndex((c) => c.key === 'winner');
    columns = [...columns.slice(0, at), SOLO_COLUMN, ...columns.slice(at)];
  }
  return columns;
}

// Pure. Competitor names are typed by people. A spreadsheet runs a cell starting with = + - @ as a formula, so a
// leading apostrophe keeps it text; a bare carriage return is not quoted by core/export.js, so it becomes a space.
function safeText(value) {
  const text = value == null ? '' : String(value).replace(/\r\n?/g, ' ');
  return /^[=+\-@\t]/.test(text) ? `'${text}` : text;
}

// Pure. One row per match, rounds in the bracket's order (the 3rd place match last).
export function matchLogRows(bracket) {
  const rows = [];
  const wide = isWide(bracket);
  const solo = hasSolo(bracket);
  for (const round of bracket.rounds) {
    round.matches.forEach((match, index) => {
      const [a, b, c, d] = match.sides;
      // A walkover or bye is never a tally, and a scored match has no taps: those rows carry no vote counts.
      const tapped = match.resultKind === null || match.resultKind === 'votes';
      rows.push({
        round: safeText(round.label),
        match: index + 1,
        competitorA: safeText(a?.name),
        competitorB: safeText(b?.name),
        votesA: tapped ? (a?.votes ?? '') : '',
        votesB: tapped ? (b?.votes ?? '') : '',
        ...(wide
          ? {
              competitorC: safeText(c?.name),
              competitorD: safeText(d?.name),
              votesC: tapped ? (c?.votes ?? '') : '',
              votesD: tapped ? (d?.votes ?? '') : '',
            }
          : {}),
        resultKind: match.resultKind ?? '',
        ...(solo
          ? { soloResult: match.isSolo && match.decided ? safeText(soloResultLine(match)) : '' }
          : {}),
        winner: safeText(match.sides.find((s) => s.winner)?.name),
        confirmedAt: match.confirmedAt ? formatGeneratedAt(new Date(match.confirmedAt)) : '',
      });
    });
  }
  return rows;
}

// Pure. The CSV text: a header row and one row per match.
export function matchLogCsv(bracket) {
  return buildCsv({
    title: 'Matches',
    columns: matchLogColumns(bracket),
    rows: matchLogRows(bracket),
  });
}

// Pure. `<event-slug>-matches-<YYYY-MM-DD>.csv`, the same shape BTC's score files use.
export function matchLogFilename(event, now = new Date()) {
  const slug =
    String(event?.name ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'throwdown-event';
  return `${slug}-matches-${formatGeneratedAt(now).slice(0, 10)}.csv`;
}
