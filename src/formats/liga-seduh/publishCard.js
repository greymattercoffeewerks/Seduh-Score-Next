// The "Public results" card on the Liga Seduh event screen (organiser console, never printed). Publishes (and updates, and
// unpublishes) the event's results to the public archive through core/publicResults.js, as Cup Taster's report does.
//
// What an organiser should know, and the card says: publishing puts the podium (or the full standings) on the public
// results page, and is what lets Seduh ID learn the competitors' names. It does NOT create anyone's Seduh ID on the
// spot: the owner reviews a queue first (CONVENTIONS.md, "Seduh ID feed"). A test event is never published; the card
// says so instead of offering a button the database would refuse.
import { getSupabase } from '../../core/supabaseClient.js';
import { el } from '../../core/dom.js';
import {
  TEST_EVENT_PREVIEW_WORDS,
  buildSheetLink,
  createCardFeedback,
  openSheetPreview,
} from '../../core/publishCardKit.js';
import { raceTimeout, DEFAULT_LOAD_TIMEOUT_MS } from '../../core/timeout.js';
import {
  findPublishedResultForEvent,
  publishEventResults,
  unpublishEventResults,
} from '../../core/publicResults.js';
import {
  createResultsNoteSection,
  buildUnpublishNoteConfirm,
  NOTE_KEPT_WORDS,
} from '../../core/resultsNoteSection.js';
import { loadLiga } from './data.js';
import {
  buildLigaPayload,
  publishBlocker,
  describePublishError,
  BLOCKER_WORDS,
  DEFAULT_PUBLISH_SCOPE,
  PUBLISH_SCOPE_NOTICE,
} from './resultsPublishing.js';

const LEVEL_WORDS = { podium: 'the podium only', full: 'the full standings' };

// event: the events row (id, org_id, is_test); data: what the screen already shows (loadLiga), used for the not-ready words.
export function buildPublishCard({
  event,
  data,
  client = getSupabase(),
  signal,
  storage = globalThis.localStorage,
  onPublishedChange = null,
}) {
  const card = el('section', {
    className: 'card liga-card liga-no-print liga-publish',
    attrs: { 'aria-labelledby': 'liga-publish-h' },
  });
  const heading = el('h2', { id: 'liga-publish-h', text: 'Public results' });
  // Appended once and never rebuilt, so a live region is not swapped out in the same tick as its new text.
  const { element: feedback, say: setFeedback } = createCardFeedback();
  const body = el('div', {});
  card.append(heading, body, feedback);
  // The organiser's note (core/resultsNoteSection.js): the node is built once and moved into each rebuilt body, so a draft
  // survives the card's own re-renders.
  const noteSection = createResultsNoteSection({
    orgId: event.org_id,
    eventId: event.id,
    client,
    signal,
    idPrefix: 'liga-results-note',
  });

  let published = null; // null while checking, then true | false
  let publishedScope = null;
  let scope = DEFAULT_PUBLISH_SCOPE;
  let busy = null; // null | 'publishing' | 'unpublishing'
  let pendingFocus = null; // the control to refocus once a busy render is over (a disabled button cannot hold focus)
  let checkFailed = false;
  let confirmingUnpublish = false; // asked "this also deletes the note" before an Unpublish that would delete one

  function button(text, onClick, { primary = false, key = null } = {}) {
    const b = el('button', {
      className: `btn ${primary ? 'btn-primary' : 'btn-outline'} tap-target`,
      text,
      attrs: { type: 'button' },
    });
    if (key) b.dataset.focusKey = key;
    b.disabled = busy != null;
    b.addEventListener('click', onClick);
    return b;
  }

  function scopeChoice() {
    const notice = el('p', {
      className: 'liga-note',
      id: 'liga-publish-notice',
      text: PUBLISH_SCOPE_NOTICE[scope],
    });
    const option = (value, label, hint) => {
      const input = el('input', {
        attrs: {
          type: 'radio',
          name: 'liga-publish-scope',
          value,
          id: `liga-publish-scope-${value}`,
          'aria-describedby': `liga-publish-scope-${value}-hint`,
        },
      });
      input.checked = scope === value;
      input.disabled = busy != null;
      input.addEventListener('change', () => {
        scope = value;
        notice.textContent = PUBLISH_SCOPE_NOTICE[scope];
      });
      return el('div', { className: 'liga-publish-option' }, [
        input,
        el('div', {}, [
          el('label', { text: label, attrs: { for: input.id } }),
          el('span', {
            className: 'liga-note',
            id: `liga-publish-scope-${value}-hint`,
            text: hint,
          }),
        ]),
      ]);
    };
    return el(
      'fieldset',
      { className: 'liga-publish-scope', attrs: { 'aria-describedby': 'liga-publish-notice' } },
      [
        el('legend', { text: 'What to publish' }),
        option('full', 'Full standings', 'Everyone’s place and their league points.'),
        option('podium', 'Podium only', 'The champion, the runner-up and 3rd place.'),
        notice,
      ],
    );
  }

  function render() {
    // Focus follows the control that was pressed (it is rebuilt), found by its stable key.
    const focusKey = busy
      ? null
      : (pendingFocus ?? document.activeElement?.dataset?.focusKey ?? null);
    if (!busy) pendingFocus = null;
    const blocker = publishBlocker(data);
    const parts = [];
    if (event.is_test) {
      // A test event is never published (D9): the card says so and offers the TEST DATA preview of the sheet instead.
      parts.push(
        el('p', { className: 'liga-note', text: TEST_EVENT_PREVIEW_WORDS }),
        button(busy === 'previewing' ? 'Opening…' : 'Preview the results sheet', handlePreview, {
          primary: true,
          key: 'preview',
        }),
        el('span', { className: 'sr-only', text: ' (opens in a new tab)' }),
      );
    } else if (published == null && !checkFailed) {
      parts.push(el('p', { className: 'liga-note', text: 'Checking whether this is published…' }));
    } else if (checkFailed) {
      // Publishing is not offered until the state is known: a blind publish could widen or replace what is public.
      parts.push(
        el('p', {
          className: 'liga-note',
          text: 'Could not check whether these results are already published. Check your connection and try again.',
        }),
        button(
          'Check again',
          () => {
            pendingFocus = 'recheck';
            check();
          },
          { key: 'recheck' },
        ),
      );
    } else if (blocker && !published) {
      parts.push(el('p', { className: 'liga-note', text: BLOCKER_WORDS[blocker] }));
      const b = button('Publish results', () => {});
      b.disabled = true;
      parts.push(b);
    } else if (blocker && published && !confirmingUnpublish) {
      // published, then the Final was undone: the public podium may now be wrong
      parts.push(
        el('p', {
          className: 'liga-note',
          text: `${BLOCKER_WORDS[blocker]} Until then the published results may be out of date: unpublish them, or update once the Final is decided again.`,
        }),
        el('div', { className: 'liga-publish-actions' }, [
          button(busy === 'unpublishing' ? 'Unpublishing…' : 'Unpublish', askUnpublish, {
            key: 'unpublish',
          }),
          buildSheetLink(event.id),
        ]),
      );
    } else if (published && confirmingUnpublish) {
      parts.push(
        buildUnpublishNoteConfirm({
          busy: busy === 'unpublishing',
          onKeep: () => {
            confirmingUnpublish = false;
            pendingFocus = 'unpublish';
            render();
          },
          onConfirm: handleUnpublish,
        }),
      );
    } else if (published) {
      parts.push(
        el('p', {
          text: `These results are published to the public archive (${LEVEL_WORDS[publishedScope] ?? 'the podium'}).`,
        }),
        scopeChoice(),
        noteSection.element,
        el('div', { className: 'liga-publish-actions' }, [
          button(busy === 'unpublishing' ? 'Unpublishing…' : 'Unpublish', askUnpublish, {
            key: 'unpublish',
          }),
          button(busy === 'publishing' ? 'Updating…' : 'Update published results', handlePublish, {
            primary: true,
            key: 'publish',
          }),
          buildSheetLink(event.id),
        ]),
      );
    } else {
      parts.push(
        el('p', { className: 'liga-note', text: 'Not published to the public archive yet.' }),
        scopeChoice(),
        noteSection.element,
        button(busy === 'publishing' ? 'Publishing…' : 'Publish results', handlePublish, {
          primary: true,
          key: 'publish',
        }),
      );
    }
    if (!event.is_test)
      parts.push(
        el('p', {
          className: 'liga-note',
          text: 'Phone numbers and emails are never published. Votes are never published either: only names, places and league points. A brewer with a claimed Seduh ID sees their place on their profile; league points stay off it.',
        }),
      );
    body.replaceChildren(...parts);
    if (focusKey) body.querySelector(`[data-focus-key="${focusKey}"]`)?.focus();
  }

  async function handlePublish() {
    if (busy) return;
    const chosenScope = scope;
    pendingFocus = 'publish';
    busy = 'publishing';
    render();
    try {
      // Read the event again at the moment of publishing, so a correction made since this page opened is what goes out
      // (this screen's own copy may be old).
      const fresh = await loadLiga(event.id, client);
      if (signal?.aborted) return;
      const blocker = publishBlocker(fresh);
      data = fresh;
      if (blocker) {
        setFeedback(BLOCKER_WORDS[blocker], 'error');
      } else {
        const payload = buildLigaPayload({
          event,
          data: fresh,
          scope: chosenScope,
        });
        await publishEventResults(event.org_id, event.id, payload, client);
        if (signal?.aborted) return;
        const was = published;
        published = true;
        publishedScope = chosenScope;
        onPublishedChange?.(true);
        noteSection.update({ published: true });
        setFeedback(
          was
            ? `Updated the published results. They now show ${LEVEL_WORDS[chosenScope]}.${noteSection.hasNote() ? ` ${NOTE_KEPT_WORDS}` : ''}`
            : `Published to the public results archive. It shows ${LEVEL_WORDS[chosenScope]}.`,
          'success',
        );
      }
    } catch (err) {
      if (signal?.aborted) return;
      setFeedback(describePublishError(err), 'error');
    }
    busy = null;
    render();
  }

  async function handlePreview() {
    if (busy) return;
    pendingFocus = 'preview';
    await openSheetPreview({
      event,
      loadPayload: async () => {
        const fresh = await loadLiga(event.id, client);
        const blocker = publishBlocker(fresh);
        if (blocker) return { blocker, payload: null };
        return {
          blocker: null,
          payload: buildLigaPayload({
            event,
            data: fresh,
            scope: 'full',
          }),
        };
      },
      blockerWords: BLOCKER_WORDS,
      describeError: describePublishError,
      say: setFeedback,
      signal,
      storage,
      onBusy: (on) => {
        busy = on ? 'previewing' : null;
        render();
      },
    });
  }

  // Unpublishing deletes the note with the row, so a note makes it a two-step action (nothing is asked when there is none).
  function askUnpublish() {
    if (busy) return;
    if (noteSection.hasNote()) {
      confirmingUnpublish = true;
      pendingFocus = 'unpublish-keep';
      render();
      return;
    }
    return handleUnpublish();
  }

  async function handleUnpublish() {
    if (busy) return;
    pendingFocus = 'publish';
    busy = 'unpublishing';
    render();
    try {
      await unpublishEventResults(event.org_id, event.id, client);
      if (signal?.aborted) return;
      published = false;
      onPublishedChange?.(false);
      publishedScope = null;
      scope = DEFAULT_PUBLISH_SCOPE;
      noteSection.update({ published: false });
      setFeedback('Removed from the public results archive.', 'success');
    } catch (err) {
      if (signal?.aborted) return;
      setFeedback(describePublishError(err), 'error');
    }
    confirmingUnpublish = false;
    busy = null;
    render();
  }

  function check() {
    if (event.is_test) {
      render();
      return Promise.resolve();
    }
    checkFailed = false;
    published = null;
    render();
    return raceTimeout(
      findPublishedResultForEvent(event.id, client, { withNote: true }),
      DEFAULT_LOAD_TIMEOUT_MS,
    )
      .then((existing) => {
        if (signal?.aborted) return;
        published = Boolean(existing);
        if (existing) {
          publishedScope = Array.isArray(existing.payload?.standings) ? 'full' : 'podium';
          scope = publishedScope;
        }
        noteSection.update({
          published,
          note: existing?.organiser_note ?? null,
          noteAt: existing?.organiser_note_at ?? null,
        });
      })
      .catch(() => {
        if (signal?.aborted) return;
        checkFailed = true;
      })
      .then(() => {
        if (!signal?.aborted) render();
      });
  }

  return {
    card,
    ready: check(),
    // the screen hands over what it just loaded, so the not-ready words and the buttons follow an undone Final
    setData(next) {
      data = next;
      render();
    },
  };
}
