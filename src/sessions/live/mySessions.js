// "My sessions": every session the organisation has run, newest first. A running one is at the top with a way back in;
// any of them opens to its results again, and a finished one links straight to the summary and downloads.
// The list is the database's (tasting_my_sessions, members only); nothing is kept in the browser, so it is the same on
// the host's phone and laptop, and closing a tab never loses a session.
import { el } from '../../core/dom.js';
import { formatDay, PHASE_LABELS, isSummarisable } from '../summary.js';

export const LIST_LIMIT = 200; // the door's own cap; the page says so rather than silently stopping
const link = (text, href, className = '') =>
  el('a', { className: `act ${className}`.trim(), text, attrs: { href } });

export function testTag() {
  return el('span', {
    className: 'tag-test',
    text: 'Test',
    attrs: { title: 'A test session: not a real tasting' },
  });
}

function row(s) {
  const open = s.phase !== 'ended';
  const meta = [
    formatDay(s.createdAt),
    PHASE_LABELS[s.phase] ?? s.phase,
    `${s.guests} ${s.guests === 1 ? 'guest' : 'guests'}`,
    `${s.samples} ${s.samples === 1 ? 'cup' : 'cups'}`,
  ].filter(Boolean);
  const base = `#/host/session/${s.id}`;
  return el('li', { className: 'session-row' }, [
    el('div', { className: 'session-row-main' }, [
      el('a', { className: 'session-name', text: s.name, attrs: { href: base } }),
      ...(s.isTest ? [testTag()] : []),
    ]),
    el('p', { className: 'muted', text: meta.join(' · ') }),
    el('div', { className: 'session-row-actions' }, [
      open ? link('Carry on', base, 'primary') : link('See results', base),
      ...(isSummarisable(s) ? [link('Summary and downloads', `${base}/summary`, 'quiet')] : []),
    ]),
  ]);
}

export async function showMySessions(root, api, ctx) {
  root.replaceChildren(el('p', { className: 'muted', text: 'Loading your sessions…' }));
  const r = await api.mySessions(ctx.org.org_id);
  const head = (...more) => [
    el('div', { className: 'page-head' }, [
      el('h1', { text: 'My sessions' }),
      el('p', {
        className: 'muted',
        text: `Run by ${ctx.org.name}. Only people in your organisation can see this page.`,
      }),
    ]),
    link('Start a new session', '#/host/new', 'primary'),
    ...more,
  ];
  if (r.error) {
    const again = el('button', { className: 'act', text: 'Try again', attrs: { type: 'button' } });
    again.addEventListener('click', () => showMySessions(root, api, ctx));
    root.replaceChildren(
      el('main', { className: 'host live' }, [
        ...head(),
        el('p', {
          className: 'error',
          attrs: { role: 'alert' },
          text:
            r.error === 'offline'
              ? 'Could not reach the server. Check the connection and try again.'
              : 'Could not load your sessions. Try again.',
        }),
        again,
      ]),
    );
    return;
  }
  const list = Array.isArray(r.data) ? r.data : [];
  const running = list.filter((s) => s.phase !== 'ended');
  const past = list.filter((s) => s.phase === 'ended');
  const section = (title, items) =>
    items.length === 0
      ? []
      : [el('h2', { text: title }), el('ul', { className: 'session-list' }, items.map(row))];
  root.replaceChildren(
    el('main', { className: 'host live' }, [
      ...head(),
      ...(list.length === 0
        ? [
            el('p', {
              className: 'muted',
              text: 'No sessions yet. The ones you run will be kept here.',
            }),
          ]
        : []),
      ...section('Not finished', running),
      ...section('Finished', past),
      ...(list.length >= LIST_LIMIT
        ? [el('p', { className: 'muted', text: `Showing your latest ${LIST_LIMIT} sessions.` })]
        : []),
    ]),
  );
}
