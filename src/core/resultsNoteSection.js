// "Note from the organisers" on the organiser's "Public results" card (spec: docs/specs/RESULTS-NOTE-SPEC.md). One short line
// the organiser attaches to a PUBLISHED result (a final played as a 3-way, say) that the public pages show under that
// heading. Format-agnostic: a format's own card mounts this section and tells it whether the result is published; it names no
// format. The note is stored beside the payload and merged into it by the database (migration 20261208100000), so it survives
// "Update published results"; it can never change a place, a score or a name.
//
// What this module does: draws the four states (no note, editing with a live counter and a preview, saved, and the "publish
// first" line), saves and removes through setResultsNote, and says what went wrong in plain words. The database does the real
// cleaning and the length check; the textarea's maxlength is for typing only.
//
// The host card owns publishing. It calls update({ published, note, noteAt }) whenever its own state changes (any key may be
// omitted), mounts `element` inside its own body (the node is reused across the host's re-renders, so a draft survives them),
// and asks hasNote() before an Unpublish: unpublishing deletes the note, so the host shows buildUnpublishNoteConfirm first.
import { el, setBusyDisabled } from './dom.js';
import { setResultsNote } from './publicResults.js';

export const NOTE_MAX = 300;
export const NOTE_HEADING = 'Note from the organisers';
export const NOTE_UNPUBLISHED_HINT =
  'You can add a note from the organisers once the results are published.';
export const NOTE_FIELD_HINT =
  'Optional. One short line shown with the results, for example if a round was played differently. It never changes any place or score.';
export const NOTE_SAVED_STATUS = 'Note saved. It is on the public results now.';
export const NOTE_REMOVED_STATUS = 'Note removed.';
export const NOTE_KEPT_WORDS = 'Your note was kept.';

// Chosen by the database's stable hint (never shown raw); anything else is the generic line.
export function describeNoteError(err) {
  const hint = err?.hint ?? '';
  const text = `${err?.message ?? ''} ${err?.details ?? ''}`;
  if (hint === 'results_not_published') return 'Publish the results first.';
  if (hint === 'note_too_long') return 'Keep it to 300 characters.';
  if (hint === 'note_bad_character') {
    return 'The note has a character that cannot be shown. Remove it and try again.';
  }
  if (/not found/i.test(text)) return 'That event could not be found.';
  return 'Something went wrong saving that note. Check your connection and try again.';
}

function updatedWords(noteAt) {
  const date = noteAt ? new Date(noteAt) : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  return `Updated ${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}`;
}

// What the public page will show, so the organiser sees their own words under the same heading before saving.
function previewBlock(text) {
  return el('div', { className: 'results-note-preview' }, [
    el('span', { className: 'results-note-caption', text: 'How it will look' }),
    el('b', { text: `${NOTE_HEADING}:` }),
    el('span', { text }),
  ]);
}

/**
 * @param {object} options
 * @param {string} options.orgId
 * @param {string} options.eventId
 * @param {object} [options.client] a Supabase client (defaults to the app's)
 * @param {AbortSignal} [options.signal] the host screen's; a save that finishes after it is abandoned changes nothing
 * @param {string} [options.idPrefix] makes the control ids unique when a page holds two sections
 */
export function createResultsNoteSection({
  orgId,
  eventId,
  client,
  signal,
  idPrefix = 'results-note',
}) {
  const element = el('div', { className: 'results-note' });
  // Appended once, never rebuilt: a live region swapped out in the same tick as its new text is not reliably announced.
  const status = el('p', {
    className: 'screen-feedback results-note-live',
    attrs: { role: 'status', 'aria-live': 'polite', tabindex: '-1' },
  });
  const body = el('div', { className: 'results-note-body' });
  element.append(body, status);

  let published = false;
  let note = null; // the saved note, or null
  let noteAt = null;
  let editing = false;
  let draft = '';
  let busy = null; // null | 'saving' | 'removing'
  let pendingFocus = null; // a data-focus-key, restored after the next render (a disabled or rebuilt control cannot hold focus)

  function say(message, tone) {
    status.textContent = message ?? '';
    if (tone) status.dataset.tone = tone;
    else delete status.dataset.tone;
    if (tone === 'error') {
      status.scrollIntoView?.({ block: 'nearest' });
      status.focus();
    }
  }

  function button(text, onClick, { primary = false, key = null, disabled = false } = {}) {
    const b = el('button', {
      className: `btn ${primary ? 'btn-primary' : 'btn-outline'} tap-target`,
      text,
      attrs: { type: 'button' },
    });
    if (key) b.dataset.focusKey = key;
    if (busy || disabled) {
      b.disabled = true;
      if (busy) setBusyDisabled(b, true);
    }
    b.addEventListener('click', onClick);
    return b;
  }

  function render() {
    const parts = [];
    if (!published) {
      parts.push(el('p', { className: 'results-note-hint', text: NOTE_UNPUBLISHED_HINT }));
    } else if (editing) {
      parts.push(editor());
    } else if (note) {
      parts.push(savedView());
    } else {
      parts.push(
        el('div', { className: 'form-field' }, [
          el('span', { className: 'form-field-label', text: NOTE_HEADING }),
          el('p', { className: 'form-field-hint', text: NOTE_FIELD_HINT }),
          el('div', { className: 'results-note-actions' }, [
            button('Add a note', () => startEditing(), { key: 'note-edit' }),
          ]),
        ]),
      );
    }
    body.replaceChildren(...parts);
    const key = pendingFocus;
    pendingFocus = null;
    if (key && !busy) body.querySelector(`[data-focus-key="${key}"]`)?.focus();
  }

  function savedView() {
    const words = updatedWords(noteAt);
    return el(
      'div',
      { className: 'form-field' },
      [
        el('span', { className: 'form-field-label', text: NOTE_HEADING }),
        el('p', { className: 'results-note-saved', text: note }),
        words ? el('p', { className: 'results-note-caption', text: words }) : null,
        el('p', {
          className: 'form-field-hint',
          text: 'Shown on the public results. Kept when you update the results. Removed if you unpublish.',
        }),
        el('div', { className: 'results-note-actions' }, [
          button('Edit note', () => startEditing(), { key: 'note-edit' }),
          button(busy === 'removing' ? 'Removing…' : 'Remove note', handleRemove, {
            key: 'note-remove',
          }),
        ]),
      ].filter(Boolean),
    );
  }

  function editor() {
    const fieldId = `${idPrefix}-field`;
    const counterId = `${idPrefix}-counter`;
    const hintId = `${idPrefix}-hint`;
    const field = el('textarea', {
      className: 'field-input results-note-field',
      id: fieldId,
      attrs: {
        maxlength: String(NOTE_MAX),
        rows: '3',
        'aria-describedby': `${hintId} ${counterId}`,
      },
    });
    field.value = draft;
    field.disabled = busy != null;
    const counter = el('p', {
      className: 'form-field-hint results-note-counter',
      id: counterId,
      text: `${draft.length} / ${NOTE_MAX}`,
    });
    const previewHost = el('div', {});
    const save = button(busy === 'saving' ? 'Saving…' : 'Save note', handleSave, {
      primary: true,
      key: 'note-save',
    });
    const refresh = () => {
      counter.textContent = `${field.value.length} / ${NOTE_MAX}`;
      const text = field.value.trim();
      previewHost.replaceChildren(...(text ? [previewBlock(text)] : []));
      // Save needs something to say, and something new to say.
      if (!busy) save.disabled = text === '' || text === (note ?? '');
    };
    field.addEventListener('input', () => {
      draft = field.value;
      refresh();
    });
    refresh();
    return el('div', { className: 'form-field' }, [
      el('label', { className: 'form-field-label', text: NOTE_HEADING, attrs: { for: fieldId } }),
      field,
      el('div', { className: 'results-note-meta' }, [
        el('p', {
          className: 'form-field-hint',
          id: hintId,
          text: 'Plain text. No links or formatting.',
        }),
        counter,
      ]),
      previewHost,
      el('div', { className: 'results-note-actions' }, [
        button('Cancel', handleCancel, { key: 'note-cancel' }),
        save,
      ]),
      el('p', {
        className: 'results-note-caption',
        text: 'The note goes live as soon as you save. You do not need to update the results.',
      }),
    ]);
  }

  function startEditing() {
    if (busy) return;
    editing = true;
    draft = note ?? '';
    say('');
    render();
    body.querySelector('textarea')?.focus();
  }

  function handleCancel() {
    if (busy) return;
    editing = false;
    pendingFocus = 'note-edit';
    say('');
    render();
  }

  async function persist(value, doneWords) {
    busy = value === '' ? 'removing' : 'saving';
    render();
    try {
      const saved = await setResultsNote(orgId, eventId, value, client);
      if (signal?.aborted) return;
      note = saved?.note ?? null;
      noteAt = saved?.noteAt ?? null;
      editing = false;
      busy = null;
      pendingFocus = 'note-edit';
      say(doneWords, 'success');
    } catch (err) {
      if (signal?.aborted) return;
      busy = null;
      // focus goes to the error line (say) so it is read; the button is not refocused over it
      say(describeNoteError(err), 'error');
    }
    render();
  }

  function handleSave() {
    if (busy) return;
    // The server cleans and decides; an empty text here is "remove", which has its own button, so Save never sends one.
    const text = draft.trim();
    if (text === '') return;
    return persist(text, NOTE_SAVED_STATUS);
  }

  function handleRemove() {
    if (busy) return;
    return persist('', NOTE_REMOVED_STATUS);
  }

  render();

  return {
    element,
    hasNote: () => Boolean(note),
    // Any key may be left out. A result that is no longer published has no note (the row, and the note, went).
    update(next = {}) {
      if ('published' in next) {
        published = Boolean(next.published);
        say('');
        if (!published) {
          note = null;
          noteAt = null;
          editing = false;
          draft = '';
        }
      }
      if (published && 'note' in next) note = next.note ? String(next.note) : null;
      if (published && 'noteAt' in next) noteAt = next.noteAt ?? null;
      render();
    },
  };
}

// The question an Unpublish asks first when a note exists (the note is deleted with the row). The host swaps its whole body
// for this and puts its own body back on either answer.
export function buildUnpublishNoteConfirm({ onKeep, onConfirm, busy = false }) {
  const keep = el('button', {
    className: 'btn btn-outline tap-target',
    text: 'Keep published',
    attrs: { type: 'button', 'data-focus-key': 'unpublish-keep' },
  });
  const confirm = el('button', {
    className: 'btn btn-primary tap-target',
    text: busy ? 'Unpublishing…' : 'Unpublish and delete note',
    attrs: { type: 'button', 'data-focus-key': 'unpublish-confirm' },
  });
  if (busy) {
    keep.disabled = true;
    confirm.disabled = true;
    setBusyDisabled(keep, true);
    setBusyDisabled(confirm, true);
  }
  keep.addEventListener('click', onKeep);
  confirm.addEventListener('click', onConfirm);
  return el('div', { className: 'results-note-confirm' }, [
    el('h3', { text: 'Remove from the public archive?' }),
    el('p', {
      text: 'This also deletes the note from the organisers. If you publish again later, you will need to write it again.',
    }),
    el('div', { className: 'results-note-actions' }, [keep, confirm]),
  ]);
}
