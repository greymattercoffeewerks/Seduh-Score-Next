// The "Public results" card on the BTC event dashboard (organiser console). Publishes, updates and unpublishes the
// event's results to the public archive through core/publicResults.js, as Throwdown's publishCard.js does, and links the
// printable results sheet (/results/?sheet=<event id>, src/marketing/resultsSheet.js).
//
// A test event is never published (D9; the database refuses it). Instead the card offers a PREVIEW of the same sheet,
// built from the event's own data and marked TEST DATA, opened in a new tab through localStorage (same origin): nothing
// is stored on the server.
import { getSupabase } from '../../core/supabaseClient.js';
import { el } from '../../core/dom.js';
import { raceTimeout, DEFAULT_LOAD_TIMEOUT_MS } from '../../core/timeout.js';
import {
  findPublishedResultForEvent,
  publishEventResults,
  unpublishEventResults,
} from '../../core/publicResults.js';
import { findEvent } from '../../core/events.js';
import { listTeams } from './teams.js';
import { fetchBracket, bracketMatchIds, fetchBracketScores } from './bracket.js';
import { fetchSeedingOrder } from './seeding.js';
import { loadCutExtras } from './cutData.js';
import { derivePodium } from './podium.js';
import {
  buildBtcPayload,
  publishBlocker,
  describePublishError,
  BLOCKER_WORDS,
  PUBLISH_NOTICE,
} from './resultsPublishing.js';

export const PREVIEW_KEY_PREFIX = 'seduh-sheet-preview:';

// Reads everything fresh and builds the payload; the blocker (or null) comes back beside it.
export async function loadBtcPayload(eventId, client = getSupabase()) {
  const [event, teams, bracketEntries, seedingRows, extras] = await raceTimeout(
    Promise.all([
      findEvent(eventId, client),
      listTeams(eventId, client),
      fetchBracket(eventId, client),
      fetchSeedingOrder(eventId, client),
      loadCutExtras(eventId, client),
    ]),
    DEFAULT_LOAD_TIMEOUT_MS,
  );
  const bracketScores = await fetchBracketScores(bracketMatchIds(bracketEntries), client);
  const podium = derivePodium({ entries: bracketEntries, scores: bracketScores, teams });
  const blocker = publishBlocker({ bracketEntries, podium });
  if (blocker) return { blocker, payload: null, event };
  const payload = buildBtcPayload({
    event,
    teams,
    seedingRows,
    ...extras,
    bracketEntries,
    bracketScores,
  });
  return { blocker: null, payload, event };
}

export function buildPublishCard({
  event,
  client = getSupabase(),
  signal,
  storage = globalThis.localStorage,
}) {
  const card = el('section', {
    className: 'card btc-publish',
    attrs: { 'aria-labelledby': 'btc-publish-h' },
  });
  card.append(el('h2', { id: 'btc-publish-h', text: 'Public results' }));
  const body = el('div', {});
  const feedback = el('div', {
    className: 'screen-feedback',
    attrs: { role: 'status', 'aria-live': 'polite', tabindex: '-1' },
  });
  card.append(body, feedback);

  let published = null; // null while checking, then true | false
  let busy = null; // null | 'publishing' | 'unpublishing' | 'previewing'
  let checkFailed = false;
  let pendingFocus = null; // the control to refocus once a busy render is over (a pressed button is rebuilt)

  const say = (message, tone) => {
    feedback.textContent = message ?? '';
    if (tone) feedback.dataset.tone = tone;
    else delete feedback.dataset.tone;
    if (tone === 'error') feedback.focus();
  };
  const button = (text, onClick, { primary = false, key } = {}) => {
    const b = el('button', {
      className: `btn ${primary ? 'btn-primary' : 'btn-outline'} tap-target`,
      text,
      attrs: { type: 'button', 'data-focus-key': key ?? text },
    });
    b.disabled = busy != null;
    b.addEventListener('click', onClick);
    return b;
  };
  const sheetLink = () =>
    el(
      'a',
      {
        className: 'btn btn-outline tap-target',
        attrs: {
          href: `/results/?sheet=${encodeURIComponent(event.id)}`,
          target: '_blank',
          rel: 'noopener',
        },
      },
      [
        document.createTextNode('View the results sheet'),
        el('span', { className: 'sr-only', text: ' (opens in a new tab)' }),
      ],
    );

  function render() {
    const focusKey = busy
      ? null
      : (pendingFocus ?? document.activeElement?.dataset?.focusKey ?? null);
    if (!busy) pendingFocus = null;
    const parts = [];
    if (event.is_test) {
      parts.push(
        el('p', {
          className: 'stage-meta',
          text:
            'This is a test event, so its results cannot be published. You can preview the printable sheet from its ' +
            'own data; every page is marked TEST DATA.',
        }),
        button(busy === 'previewing' ? 'Opening…' : 'Preview the results sheet', handlePreview, {
          primary: true,
          key: 'preview',
        }),
        el('span', { className: 'sr-only', text: ' (opens in a new tab)' }),
      );
    } else if (checkFailed) {
      parts.push(
        el('p', {
          className: 'stage-meta',
          text: 'Could not check whether these results are already published. Check your connection and try again.',
        }),
        button('Check again', check, { key: 'recheck' }),
      );
    } else if (published == null) {
      parts.push(el('p', { className: 'stage-meta', text: 'Checking whether this is published…' }));
    } else if (published) {
      parts.push(
        el('p', { text: 'These results are published to the public archive.' }),
        el('div', { className: 'report-actions' }, [
          button(busy === 'unpublishing' ? 'Unpublishing…' : 'Unpublish', handleUnpublish, {
            key: 'unpublish',
          }),
          button(busy === 'publishing' ? 'Updating…' : 'Update published results', handlePublish, {
            primary: true,
            key: 'publish',
          }),
          sheetLink(),
        ]),
      );
    } else {
      parts.push(
        el('p', { className: 'stage-meta', text: 'Not published to the public archive yet.' }),
        button(busy === 'publishing' ? 'Publishing…' : 'Publish results', handlePublish, {
          primary: true,
          key: 'publish',
        }),
      );
    }
    if (!event.is_test) parts.push(el('p', { className: 'stage-meta', text: PUBLISH_NOTICE }));
    body.replaceChildren(...parts);
    if (focusKey) body.querySelector(`[data-focus-key="${focusKey}"]`)?.focus();
  }

  async function handlePublish() {
    if (busy) return;
    pendingFocus = 'publish';
    busy = 'publishing';
    render();
    try {
      // Read again at the moment of publishing, so a correction made since this page opened is what goes out.
      const { blocker, payload } = await loadBtcPayload(event.id, client);
      if (signal?.aborted) return;
      if (blocker) {
        say(BLOCKER_WORDS[blocker], 'error');
      } else {
        const was = published;
        await publishEventResults(event.org_id, event.id, payload, client);
        if (signal?.aborted) return;
        published = true;
        say(
          was ? 'Updated the published results.' : 'Published to the public results archive.',
          'success',
        );
      }
    } catch (err) {
      if (signal?.aborted) return;
      say(describePublishError(err), 'error');
    }
    busy = null;
    render();
  }

  async function handleUnpublish() {
    if (busy) return;
    pendingFocus = 'unpublish';
    busy = 'unpublishing';
    render();
    try {
      await unpublishEventResults(event.org_id, event.id, client);
      if (signal?.aborted) return;
      published = false;
      say('Removed from the public results archive.', 'success');
    } catch (err) {
      if (signal?.aborted) return;
      say(describePublishError(err), 'error');
    }
    busy = null;
    render();
  }

  async function handlePreview() {
    if (busy) return;
    pendingFocus = 'preview';
    // Opened inside the click, before any await: a browser blocks a tab opened after a wait. The address is set once
    // the sheet's data is stored. No `noopener` feature (it hides the handle); the opener is cut by hand.
    const tab = window.open('about:blank', '_blank');
    if (!tab) {
      say(
        'Your browser blocked the new tab. Allow pop-ups for this site, then press Preview again.',
        'error',
      );
      return;
    }
    tab.opener = null;
    busy = 'previewing';
    render();
    try {
      const { blocker, payload } = await loadBtcPayload(event.id, client);
      if (signal?.aborted) return;
      if (blocker) {
        tab.close();
        say(BLOCKER_WORDS[blocker], 'error');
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
      say(describePublishError(err), 'error');
    }
    busy = null;
    render();
  }

  function check() {
    if (event.is_test) return Promise.resolve();
    checkFailed = false;
    published = null;
    render();
    return raceTimeout(findPublishedResultForEvent(event.id, client), DEFAULT_LOAD_TIMEOUT_MS)
      .then((existing) => {
        if (!signal?.aborted) published = Boolean(existing);
      })
      .catch(() => {
        if (!signal?.aborted) checkFailed = true;
      })
      .then(() => {
        if (!signal?.aborted) render();
      });
  }

  render();
  return { card, ready: check() };
}
