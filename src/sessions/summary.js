// A finished (or revealed) session as something a host can keep: the one-page sheet and the spreadsheet. Pure: it takes
// the host's own view of ONE session (the same object tasting_host_view answers) and returns plain data or a CSV string,
// so the page, the printed sheet and the file can never disagree. It can show no more than the host already sees.
//
// What each one carries:
//   * the sheet (to share): the session, the cups in rank order with their scores, counts. NO guest names, NO contacts.
//   * the spreadsheet (for the host's own records): the same, plus the guests who ticked "share my details" with what
//     they shared, and the full counts per cup (like / neutral / not for me, would-buy answers).
import { buildCsvForTables } from '../core/export.js';
import { normaliseResults } from './rows.js';
import { DETAIL_FIELDS } from './sampleInfo.js';

export const PHASE_LABELS = {
  lobby: 'Not started',
  tasting: 'Running',
  revealed: 'Revealed',
  ended: 'Ended',
};
export const PLAN_LABELS = { community: 'Community', session: 'Paid session' };
// A cup's results are only final once the reveal has happened; before that there is nothing honest to hand over.
export const isSummarisable = (view) => view?.phase === 'revealed' || view?.phase === 'ended';

export function formatDay(iso, timeZone) {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone,
  });
}

// A spreadsheet treats a cell starting with = + - @ (or a tab or return) as a formula. Guests type their own nickname
// and contact, so anything they typed is written as text: a leading apostrophe is the spreadsheet's own "this is text".
export function csvSafe(value) {
  const s = value == null ? '' : String(value);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

const cupName = (r) => r.revealName || '';
const detail = (r, label) => r.info.find((l) => l.label === label)?.value ?? '';

export function summaryModel(view, { timeZone } = {}) {
  const askBuy = Boolean(view.askBuy);
  const rows = normaliseResults(view.results, { scale: view.scale, askBuy }).map((r) => ({
    place: r.place,
    cup: r.id,
    name: cupName(r),
    details: DETAIL_FIELDS.map((f) => detail(r, f.label))
      .filter(Boolean)
      .join(' · '),
    score: !r.answered
      ? 'No answers'
      : view.scale === 'reaction'
        ? `${r.percentLiked}% liked`
        : `${r.average} of 10`,
    answers: r.n,
    buy: askBuy && r.buyN > 0 ? `${r.buy.yes} of ${r.buyN} would buy` : '',
    raw: r,
  }));
  const guests = view.guests ?? [];
  return {
    title: view.name,
    isTest: view.isTest === true,
    day: formatDay(view.createdAt, timeZone),
    status: PHASE_LABELS[view.phase] ?? view.phase,
    plan: PLAN_LABELS[view.tier] ?? view.tier,
    scaleLabel: view.scale === 'reaction' ? 'Like / Neutral / Not for me' : '1 to 10',
    guestCount: guests.length,
    sharedCount: guests.filter((g) => g.shareContact).length,
    cupCount: (view.samples ?? []).length,
    askBuy,
    rows,
  };
}

export function summaryCsv(view, opts = {}) {
  const m = summaryModel(view, opts);
  const reaction = view.scale === 'reaction';
  const session = [
    ['Session', m.title],
    ['Test session', m.isTest ? 'Yes: not a real tasting' : 'No'],
    ['Date', m.day],
    ['Status', m.status],
    ['Plan', m.plan],
    ['Scoring', m.scaleLabel],
    ['Guests', m.guestCount],
    ['Cups', m.cupCount],
  ].map(([field, value]) => ({ field, value: csvSafe(value) }));
  const cupColumns = [
    { key: 'place', label: 'Place' },
    { key: 'cup', label: 'Cup' },
    { key: 'name', label: 'Name' },
    ...DETAIL_FIELDS.map((f) => ({ key: f.key, label: f.label })),
    { key: 'answers', label: 'Answers' },
    ...(reaction
      ? [
          { key: 'liked', label: 'Liked (%)' },
          { key: 'like', label: 'Like' },
          { key: 'neutral', label: 'Neutral' },
          { key: 'dislike', label: 'Not for me' },
        ]
      : [{ key: 'average', label: 'Average (1 to 10)' }]),
    ...(m.askBuy
      ? [
          { key: 'buyYes', label: 'Would buy: yes' },
          { key: 'buyMaybe', label: 'Would buy: maybe' },
          { key: 'buyNo', label: 'Would buy: no' },
        ]
      : []),
  ];
  const cups = m.rows.map((r) => ({
    place: r.place ?? '',
    cup: r.cup,
    name: csvSafe(r.name),
    ...Object.fromEntries(DETAIL_FIELDS.map((f) => [f.key, csvSafe(detail(r.raw, f.label))])),
    answers: r.answers,
    liked: r.raw.percentLiked ?? '',
    like: r.raw.like ?? '',
    neutral: r.raw.neutral ?? '',
    dislike: r.raw.dislike ?? '',
    average: r.raw.average ?? '',
    buyYes: r.raw.buy?.yes ?? '',
    buyMaybe: r.raw.buy?.maybe ?? '',
    buyNo: r.raw.buy?.no ?? '',
  }));
  const shared = (view.guests ?? [])
    .filter((g) => g.shareContact)
    .map((g) => ({ nickname: csvSafe(g.nickname), contact: csvSafe(g.contact) }));
  return buildCsvForTables([
    {
      title: 'Session',
      columns: [
        { key: 'field', label: 'Field' },
        { key: 'value', label: 'Value' },
      ],
      rows: session,
    },
    { title: 'Results by cup', columns: cupColumns, rows: cups },
    {
      title: 'Guests who shared their details',
      columns: [
        { key: 'nickname', label: 'Nickname' },
        { key: 'contact', label: 'Shared with you' },
      ],
      rows: shared,
    },
  ]);
}

// One file name for both downloads: test sessions say so, the rest is the session's name and day.
export function summaryFilename(view, ext, opts = {}) {
  const slug =
    String(view.name ?? 'session')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'session';
  const d = new Date(view.createdAt);
  const day = Number.isNaN(d.getTime())
    ? ''
    : `-${d.toLocaleDateString('en-CA', { timeZone: opts.timeZone })}`;
  return `${view.isTest === true ? 'TEST-' : ''}seduh-session-${slug}${day}.${ext}`;
}
