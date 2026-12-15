// Pieces every format's "Public results" card shares (owner rule 2026-12-13: the results publishing pipeline is standard
// across competition modules). Format-agnostic: nothing here knows a format's payload or bracket. A card passes in how to
// load its own payload; the kit owns the parts that must behave the same everywhere: the live feedback region, the link to
// the printable sheet, and the TEST-event preview of that sheet.
//
// A test event is never published (D9; the database refuses it). Its card offers a PREVIEW instead: the same sheet, built
// from the event's own data and marked TEST DATA, opened in a new tab through localStorage (same origin). Nothing is stored
// on the server. src/marketing/resultsMain.js reads the key written here.
import { el } from './dom.js';

export const PREVIEW_KEY_PREFIX = 'seduh-sheet-preview:';

export const TEST_EVENT_PREVIEW_WORDS =
  'This is a test event, so its results cannot be published. You can preview the printable sheet from its own data; ' +
  'every page is marked TEST DATA.';

// The status region. Built once and never rebuilt: swapping a live region out in the same tick as its new text can make
// assistive tech drop the announcement. An error is also focused so it is not missed.
export function createCardFeedback() {
  const element = el('div', {
    className: 'screen-feedback',
    attrs: { role: 'status', 'aria-live': 'polite', tabindex: '-1' },
  });
  const say = (message, tone) => {
    element.textContent = message ?? '';
    if (tone) element.dataset.tone = tone;
    else delete element.dataset.tone;
    if (tone === 'error') {
      element.scrollIntoView?.({ block: 'nearest' });
      element.focus();
    }
  };
  return { element, say };
}

export function buildSheetLink(eventId, text = 'View the results sheet') {
  return el(
    'a',
    {
      className: 'btn btn-outline tap-target',
      attrs: {
        href: `/results/?sheet=${encodeURIComponent(eventId)}`,
        target: '_blank',
        rel: 'noopener',
      },
    },
    [
      document.createTextNode(text),
      el('span', { className: 'sr-only', text: ' (opens in a new tab)' }),
    ],
  );
}

// Opens the preview tab and fills it. `loadPayload()` resolves { blocker, payload } (a blocker is a key into
// `blockerWords`). `onBusy(true|false)` lets the card show "Opening…" and re-render around it. The tab is opened inside the
// click, before any await (a browser blocks one opened after a wait); its address is set once the data is stored. The
// opener is cut by hand rather than with `noopener`, which would hide the handle.
export async function openSheetPreview({
  event,
  loadPayload,
  blockerWords,
  describeError,
  say,
  onBusy,
  signal,
  storage = globalThis.localStorage,
  open = (url) => window.open(url, '_blank'),
}) {
  const tab = open('about:blank');
  if (!tab) {
    say(
      'Your browser blocked the new tab. Allow pop-ups for this site, then press Preview again.',
      'error',
    );
    return;
  }
  tab.opener = null;
  onBusy(true);
  try {
    const { blocker, payload } = await loadPayload();
    if (signal?.aborted) return;
    if (blocker) {
      tab.close();
      say(blockerWords[blocker], 'error');
    } else {
      storage.setItem(
        `${PREVIEW_KEY_PREFIX}${event.id}`,
        JSON.stringify({ at: Date.now(), payload: { ...payload, isTestPreview: true } }),
      );
      tab.location.href = `/results/?preview=${encodeURIComponent(event.id)}`;
      say('Opened the preview in a new tab. It is test data, not a published result.', 'success');
    }
  } catch (err) {
    tab.close();
    if (signal?.aborted) return;
    say(describeError(err), 'error');
  }
  onBusy(false);
}
