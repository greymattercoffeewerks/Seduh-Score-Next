// The summary of one session: a one-page sheet on paper (what the host can print or save as a PDF and share) and the
// spreadsheet (for their own records). Built from the host's own view by summary.js, so the screen, the print and the
// file say the same thing. The PDF is the browser's own Print, Save as PDF against hostSessions.css's print rules, the way
// every other printed sheet here is made (core/export.js); it carries no guest names or contacts.
import { el } from '../../core/dom.js';
import { downloadCsv } from '../../core/export.js';
import { summaryModel, summaryCsv, summaryFilename, isSummarisable } from '../summary.js';

const back = (id, text = 'Back to the session') =>
  el('a', { className: 'act quiet', text, attrs: { href: `#/host/session/${id}` } });

export function buildSheet(m, orgName) {
  const cols = ['Place', 'Cup', 'Score', 'Answers'];
  return el(
    'article',
    { className: 'summary-sheet', attrs: { 'aria-label': `Summary of ${m.title}` } },
    [
      ...(m.isTest
        ? [
            el('p', {
              className: 'sheet-test',
              text: 'Test session: not a real tasting',
              attrs: { role: 'note' },
            }),
          ]
        : []),
      el('header', { className: 'sheet-head' }, [
        el('p', { className: 'sheet-kicker', text: 'Seduh Sessions' }),
        el('h2', { text: m.title }),
        el('p', {
          className: 'sheet-meta',
          text: [
            m.day,
            orgName && `Run by ${orgName}`,
            `${m.guestCount} ${m.guestCount === 1 ? 'guest' : 'guests'}`,
            `${m.cupCount} ${m.cupCount === 1 ? 'cup' : 'cups'}`,
            m.scaleLabel,
          ]
            .filter(Boolean)
            .join(' · '),
        }),
      ]),
      el('table', { className: 'sheet-table' }, [
        el('thead', {}, [
          el(
            'tr',
            {},
            cols.map((c) => el('th', { text: c, attrs: { scope: 'col' } })),
          ),
        ]),
        el(
          'tbody',
          {},
          m.rows.map((r) =>
            el('tr', {}, [
              el('td', { text: r.place == null ? '–' : String(r.place) }),
              el('td', {}, [
                el('strong', { text: `Cup ${r.cup}${r.name ? ` · ${r.name}` : ''}` }),
                ...(r.details ? [el('span', { className: 'sheet-sub', text: r.details })] : []),
              ]),
              el('td', {}, [
                el('span', { text: r.score }),
                ...(r.buy ? [el('span', { className: 'sheet-sub', text: r.buy })] : []),
              ]),
              el('td', { text: String(r.answers) }),
            ]),
          ),
        ),
      ]),
      el('p', {
        className: 'sheet-foot',
        text: 'Made with Seduh Sessions. Results are from guests who answered; no guest details are on this page.',
      }),
    ],
  );
}

export async function showSummary(root, api, sessionId, ctx) {
  root.replaceChildren(el('p', { className: 'muted', text: 'Loading the summary…' }));
  const r = await api.hostView(sessionId);
  if (r.error) {
    root.replaceChildren(
      el('main', { className: 'host live' }, [
        el('p', {
          className: 'error',
          attrs: { role: 'alert' },
          text:
            r.error === 'not_found'
              ? 'That session was not found for your organisation.'
              : 'Could not load the summary. Check the connection and try again.',
        }),
        el('a', { className: 'act primary', text: 'My sessions', attrs: { href: '#/host' } }),
      ]),
    );
    return;
  }
  const view = r.data;
  if (!isSummarisable(view)) {
    root.replaceChildren(
      el('main', { className: 'host live' }, [
        el('h1', { text: view.name }),
        el('p', { text: 'The summary is ready once the cups have been revealed.' }),
        back(sessionId, 'Carry on with the session'),
      ]),
    );
    return;
  }
  const m = summaryModel(view);
  const print = el('button', {
    className: 'act primary',
    text: 'Print or save as PDF',
    attrs: { type: 'button' },
  });
  print.addEventListener('click', () => {
    // the browser offers the page title as the PDF's file name
    const kept = document.title;
    document.title = summaryFilename(view, 'pdf').replace(/\.pdf$/, '');
    window.print();
    document.title = kept;
  });
  const csv = el('button', {
    className: 'act',
    text: 'Download spreadsheet (CSV)',
    attrs: { type: 'button' },
  });
  csv.addEventListener('click', () => downloadCsv(summaryFilename(view, 'csv'), summaryCsv(view)));
  root.replaceChildren(
    el('main', { className: 'host live summary-page' }, [
      el('div', { className: 'no-print' }, [
        el('div', { className: 'page-head' }, [
          el('h1', { text: 'Summary and downloads' }),
          el('p', {
            className: 'muted',
            text: 'The PDF is a short sheet to share and has no guest details. The spreadsheet is for your own records and lists the guests who chose to share theirs.',
          }),
        ]),
        el('div', { className: 'controls' }, [print, csv]),
        el('p', { className: 'page-links' }, [
          back(sessionId),
          el('a', { className: 'act quiet', text: 'My sessions', attrs: { href: '#/host' } }),
        ]),
      ]),
      buildSheet(m, ctx.org?.name),
    ]),
  );
}
