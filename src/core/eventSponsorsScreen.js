// Event sponsors: the screen where an organiser lists the sponsors of ONE event (BR-F2, Branding+; BRANDING-SPEC "Out of
// scope" item, owner decisions 2026-12-10 and 2026-12-12). A sponsor is a name and a logo. Every listed sponsor's logo is
// shown (a page of the projector's idle loop, a strip on the splash, the footer of the printed results sheet), up to 12.
// Lives in core/: nothing here is format-specific, and it is one of every event's sections.
//
// The list is edited here and saved in one go (event_set_sponsors replaces the whole list). A logo is made small in the
// browser (the same code as the organisation's logo), put in the private holding area, checked and published by
// `branding-promote`, and only then listed. Each NEW logo needs its own permission box ticked ("I have this sponsor's
// permission"); the database records who ticked and when, and keeps that record for a logo that stays on the list. A list
// is never carried to another event by itself: "Copy from another event" fills this one's list, after the organiser says
// the sponsors still allow it. Same screen rules as the Branding screen: every control off while a request is out, and
// nothing is written to the page once the screen has been left.
import { getSupabase } from './supabaseClient.js';
import { el, labeledField } from './dom.js';
import { raceTimeout, DEFAULT_LOAD_TIMEOUT_MS } from './timeout.js';
import { canAccess } from './entitlements.js';
import { MAX_SPONSORS } from './brandSlot.js';
import { findEvent, listEventsForOrg } from './events.js';
import { reencodeLogo, BrandingImageError, ACCEPTED_TYPES } from './brandingImage.js';
import {
  loadEventSponsors,
  saveEventSponsors,
  clearEventSponsors,
  uploadImage,
  describeBrandingError,
} from './brandingApi.js';

export { MAX_SPONSORS };
export const MAX_SPONSOR_NAME = 60;
const PUBLIC = 'branding';

// Pure. What is wrong with a sponsor's name, or null.
export function validateSponsorName(name) {
  const clean = String(name ?? '').trim();
  if (!clean) return 'Enter the sponsor’s name.';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(clean))
    return 'The name cannot contain line breaks or control characters.';
  if (clean.length > MAX_SPONSOR_NAME)
    return `The name can be at most ${MAX_SPONSOR_NAME} characters.`;
  return null;
}

export async function mountEventSponsorsScreen(
  root,
  { eventId, client = getSupabase(), signal } = {},
) {
  let event = null;
  let others = []; // the organisation's other events, for "Copy from another event"
  // The working list. `permission` is true only for a logo ticked in THIS visit (the database keeps older ticks).
  let rows = [];
  let savedKey = ''; // what the database holds, to say whether there is anything to save
  let busy = false;
  let confirmingClear = false;
  let message = null; // { text, tone }
  let unmounted = false;
  let pickToken = 0;
  let adding = false;
  let draft = { name: '', permission: false, file: null };
  let copyFrom = '';
  let copyOk = false;

  const gone = () => Boolean(signal?.aborted || unmounted);
  const keyOf = (list) => JSON.stringify(list.map((row) => [row.name, row.path]));
  const publicUrl = (path) =>
    client.storage?.from(PUBLIC)?.getPublicUrl(path)?.data?.publicUrl ?? null;

  function page(children) {
    const container = el('section', { className: 'screen-container branding-screen' });
    container.appendChild(
      el('h1', { id: 'sponsors-heading', text: 'Sponsors', attrs: { tabindex: '-1' } }),
    );
    for (const child of children) container.appendChild(child);
    root.innerHTML = '';
    root.appendChild(container);
  }

  function status(text, tone, id = null) {
    const node = el('div', {
      className: 'screen-feedback',
      text,
      attrs: { role: 'status', 'aria-live': 'polite', tabindex: '-1', ...(id ? { id } : {}) },
    });
    if (tone) node.dataset.tone = tone;
    return node;
  }

  function renderState(text, withRetry = false) {
    if (gone()) return;
    message = null;
    const children = [status(text, withRetry ? 'error' : undefined)];
    if (withRetry) {
      const retry = el('button', {
        className: 'btn btn-outline tap-target',
        text: 'Retry',
        attrs: { type: 'button' },
      });
      retry.addEventListener('click', () => load());
      children.push(retry);
    }
    page(children);
    root.querySelector('.screen-feedback').focus();
  }

  function button(text, id, onClick, { primary = false, danger = false, disabled = false } = {}) {
    const node = el('button', {
      className: `btn ${primary ? 'btn-primary' : danger ? 'btn-danger' : 'btn-outline'} tap-target`,
      text,
      attrs: { type: 'button', id },
    });
    node.disabled = disabled || busy;
    node.addEventListener('click', onClick);
    return node;
  }

  function checkbox(id, label, checked, onChange) {
    const input = el('input', { attrs: { type: 'checkbox', id } });
    input.checked = checked;
    input.disabled = busy;
    input.addEventListener('change', () => onChange(input.checked));
    return el('label', { className: 'form-check', attrs: { for: id } }, [
      input,
      document.createTextNode(` ${label}`),
    ]);
  }

  function rowView(row, index) {
    const logo = row.url
      ? el('img', {
          className: 'sponsor-logo',
          attrs: {
            src: row.url,
            alt: '',
            width: '64',
            height: '64',
            referrerpolicy: 'no-referrer',
          },
        })
      : null;
    const note = row.permission
      ? 'Permission ticked. Save to record it.'
      : 'Permission is on record.';
    const item = el(
      'li',
      { className: 'sponsor-row', attrs: { id: `sponsor-row-${index}`, tabindex: '-1' } },
      [
        ...(logo ? [logo] : []),
        el('div', { className: 'sponsor-row-text' }, [
          el('strong', { text: row.name }),
          el('span', { className: 'form-hint', text: note }),
        ]),
        el('div', { className: 'sponsor-row-actions' }, [
          button('Move up', `sponsor-up-${index}`, () => move(index, -1), {
            disabled: index === 0,
          }),
          button('Move down', `sponsor-down-${index}`, () => move(index, 1), {
            disabled: index === rows.length - 1,
          }),
          button('Remove', `sponsor-remove-${index}`, () => removeRow(index)),
        ]),
      ],
    );
    for (const control of item.querySelectorAll('button')) {
      control.setAttribute('aria-label', `${control.textContent} ${row.name}`);
    }
    return item;
  }

  function addForm() {
    const nameInput = el('input', {
      className: 'field-input',
      attrs: {
        id: 'sponsor-name',
        type: 'text',
        maxlength: String(MAX_SPONSOR_NAME),
        autocomplete: 'off',
      },
    });
    nameInput.value = draft.name;
    nameInput.disabled = busy || adding;
    nameInput.addEventListener('input', () => {
      draft.name = nameInput.value;
    });
    const file = el('input', {
      className: 'form-input',
      attrs: {
        id: 'sponsor-file',
        type: 'file',
        accept: ACCEPTED_TYPES.join(','),
        'aria-label': 'Logo (PNG, JPEG or WebP)',
      },
    });
    file.disabled = busy || adding;
    // A re-render builds a new picker; hand it the logo already chosen so the organiser does not pick it twice.
    file.addEventListener('change', () => {
      draft.file = file.files?.[0] ?? null;
    });
    if (draft.file) {
      try {
        const transfer = new DataTransfer();
        transfer.items.add(draft.file);
        file.files = transfer.files;
      } catch {
        draft.file = null;
      }
    }
    const full = rows.length >= MAX_SPONSORS;
    const addButton = button(
      adding ? 'Adding…' : 'Add sponsor',
      'sponsor-add',
      () => handleAdd(file),
      {
        disabled: full || adding,
      },
    );
    if (full) addButton.setAttribute('aria-describedby', 'sponsor-full-hint');
    return el('fieldset', { className: 'form-fieldset', attrs: { id: 'sponsor-add-form' } }, [
      el('legend', { text: 'Add a sponsor' }),
      labeledField('Sponsor name', nameInput),
      labeledField('Logo (PNG, JPEG or WebP)', file),
      checkbox(
        'sponsor-permission',
        'I have this sponsor’s permission to show their logo on this event’s screens and printed results.',
        draft.permission,
        (value) => {
          draft.permission = value;
        },
      ),
      ...(full
        ? [
            el('p', {
              className: 'form-hint',
              text: `The most you can list is ${MAX_SPONSORS}.`,
              attrs: { id: 'sponsor-full-hint' },
            }),
          ]
        : []),
      addButton,
    ]);
  }

  function copyForm() {
    if (others.length === 0) return null;
    const select = el(
      'select',
      {
        className: 'field-input',
        attrs: { id: 'sponsor-copy-from', 'aria-label': 'Event to copy sponsors from' },
      },
      [
        el('option', { text: 'Choose an event', attrs: { value: '' } }),
        ...others.map((other) => el('option', { text: other.name, attrs: { value: other.id } })),
      ],
    );
    select.value = copyFrom;
    select.disabled = busy;
    select.addEventListener('change', () => {
      copyFrom = select.value;
    });
    return el('fieldset', { className: 'form-fieldset' }, [
      el('legend', { text: 'Copy from another event' }),
      el('p', {
        className: 'form-hint',
        text: 'Sponsors are not carried over by themselves. This fills this list with another event’s sponsors.',
      }),
      labeledField('Event', select),
      checkbox(
        'sponsor-copy-ok',
        'These sponsors still allow their logos to be shown.',
        copyOk,
        (value) => {
          copyOk = value;
        },
      ),
      button('Copy sponsors', 'sponsor-copy', handleCopy),
    ]);
  }

  function render(focusId = null) {
    if (gone()) return;
    const canEdit = canAccess('audience_branding_plus');
    const children = [];
    if (event) {
      children.push(
        el('p', {
          className: 'form-hint',
          text: `Sponsors for ${event.name}. Every sponsor listed here has their logo shown on the projector, the splash and the printed results.`,
        }),
      );
    }
    if (!canEdit) {
      children.push(
        status(
          'Sponsor logos are part of the Branding+ plan, which this plan does not include. You can still see and remove what is listed.',
          'info',
        ),
      );
    }
    if (message) children.push(status(message.text, message.tone, 'sponsors-status'));
    if (rows.length === 0) {
      children.push(el('p', { text: 'No sponsors listed for this event.' }));
    } else {
      children.push(el('ol', { className: 'sponsor-list' }, rows.map(rowView)));
    }
    if (canEdit) {
      children.push(addForm());
      const copy = copyForm();
      if (copy) children.push(copy);
      children.push(
        button('Save sponsors', 'sponsors-save', handleSave, {
          primary: true,
          disabled: keyOf(rows) === savedKey && !rows.some((row) => row.permission),
        }),
      );
    }
    if (rows.length > 0 || savedKey !== keyOf([])) {
      children.push(
        confirmingClear
          ? el('div', { className: 'form-actions' }, [
              el('p', { text: 'Remove every sponsor from this event?' }),
              button('Yes, remove all', 'sponsors-clear-confirm', handleClear, { danger: true }),
              button('Keep them', 'sponsors-clear-cancel', () => {
                confirmingClear = false;
                render('sponsors-clear');
              }),
            ])
          : button('Remove all sponsors', 'sponsors-clear', () => {
              confirmingClear = true;
              render('sponsors-clear-confirm');
            }),
      );
    }
    page(children);
    if (focusId) root.querySelector(`#${focusId}`)?.focus();
    else if (message) root.querySelector('#sponsors-status')?.focus();
  }

  function move(index, delta) {
    if (busy) return;
    const target = index + delta;
    if (target < 0 || target >= rows.length) return;
    [rows[index], rows[target]] = [rows[target], rows[index]];
    message = null;
    render(`sponsor-${delta < 0 ? 'up' : 'down'}-${target}`);
    // The control just used may now be dimmed (the row reached an end); keep focus in the row, never on the page.
    if (root.ownerDocument.activeElement === root.ownerDocument.body) {
      (
        root.querySelector(`#sponsor-${delta < 0 ? 'down' : 'up'}-${target}:not(:disabled)`) ??
        root.querySelector(`#sponsor-row-${target}`)
      )?.focus();
    }
  }

  function removeRow(index) {
    if (busy) return;
    const [removed] = rows.splice(index, 1);
    message = { text: `${removed.name} removed from the list. Save to keep this.`, tone: 'info' };
    render('sponsors-status');
  }

  async function handleAdd(fileInput) {
    if (busy || adding || gone()) return;
    const problem = validateSponsorName(draft.name);
    const picked = fileInput.files?.[0] ?? null;
    if (rows.length >= MAX_SPONSORS) return;
    if (problem || !picked || !draft.permission) {
      message = {
        text:
          problem ??
          (!picked
            ? 'Choose the sponsor’s logo.'
            : 'Tick the permission box to confirm you may show this logo.'),
        tone: 'error',
      };
      render('sponsors-status');
      return;
    }
    adding = true;
    const token = (pickToken += 1);
    message = { text: 'Preparing the logo…', tone: 'info' };
    render('sponsors-status');
    try {
      const blob = await reencodeLogo(picked);
      if (gone() || token !== pickToken) return;
      const path = await raceTimeout(
        uploadImage(event.org_id, blob, { kind: 'sponsor_logo', eventId }, client),
        DEFAULT_LOAD_TIMEOUT_MS,
      );
      if (gone() || token !== pickToken) return;
      // The limit is checked again here: a copy may have filled the list while the logo was on its way.
      if (rows.length >= MAX_SPONSORS) {
        adding = false;
        message = {
          text: `The list is full (the most is ${MAX_SPONSORS}). The logo was not added.`,
          tone: 'error',
        };
        render('sponsors-status');
        return;
      }
      rows.push({ name: draft.name.trim(), path, url: publicUrl(path), permission: true });
      draft = { name: '', permission: false, file: null };
      adding = false;
      message = { text: 'Added to the list. Save to keep it.', tone: 'success' };
      render('sponsors-status');
    } catch (err) {
      adding = false;
      if (gone() || token !== pickToken) return;
      message = {
        text:
          err instanceof BrandingImageError
            ? err.message
            : err?.timedOut
              ? 'No answer from the server. Try adding it again.'
              : describeBrandingError(err),
        tone: 'error',
      };
      render('sponsors-status');
    }
  }

  async function handleCopy() {
    if (busy || adding) return;
    if (!copyFrom) {
      message = { text: 'Choose the event to copy from.', tone: 'error' };
      render('sponsors-status');
      return;
    }
    if (!copyOk) {
      message = {
        text: 'Tick the box to confirm the sponsors still allow their logos to be shown.',
        tone: 'error',
      };
      render('sponsors-status');
      return;
    }
    busy = true;
    message = { text: 'Copying…', tone: 'info' };
    render('sponsors-status');
    try {
      const list = await raceTimeout(loadEventSponsors(copyFrom, client), DEFAULT_LOAD_TIMEOUT_MS);
      if (gone()) return;
      busy = false;
      const have = new Set(rows.map((row) => row.path));
      const fresh = list.filter((sponsor) => !have.has(sponsor.path));
      const room = MAX_SPONSORS - rows.length;
      for (const sponsor of fresh.slice(0, room)) rows.push({ ...sponsor, permission: true });
      const dropped = fresh.length - Math.min(fresh.length, room);
      message = {
        text: list.length
          ? `Copied ${Math.min(fresh.length, room)} sponsor${Math.min(fresh.length, room) === 1 ? '' : 's'}${dropped ? `; ${dropped} did not fit (the most is ${MAX_SPONSORS})` : ''}. Save to keep them.`
          : 'That event has no sponsors listed.',
        tone: list.length ? 'success' : 'info',
      };
      render('sponsors-status');
    } catch (err) {
      busy = false;
      if (gone()) return;
      message = {
        text: err?.timedOut ? 'No answer from the server. Try again.' : describeBrandingError(err),
        tone: 'error',
      };
      render('sponsors-status');
    }
  }

  async function handleSave() {
    if (busy || adding) return;
    busy = true;
    message = { text: 'Saving…', tone: 'info' };
    render('sponsors-status');
    try {
      await raceTimeout(saveEventSponsors(eventId, rows, client), DEFAULT_LOAD_TIMEOUT_MS);
      busy = false;
      message = { text: 'Sponsors saved.', tone: 'success' };
      await load({ quiet: true });
    } catch (err) {
      busy = false;
      message = {
        text: err?.timedOut
          ? 'No answer from the server. Reload to see where it stands, then save again if needed.'
          : describeBrandingError(err),
        tone: 'error',
      };
      render('sponsors-status');
    }
  }

  async function handleClear() {
    if (busy) return;
    busy = true;
    message = { text: 'Removing…', tone: 'info' };
    render('sponsors-status');
    try {
      await raceTimeout(clearEventSponsors(eventId, client), DEFAULT_LOAD_TIMEOUT_MS);
      busy = false;
      confirmingClear = false;
      message = { text: 'All sponsors removed.', tone: 'success' };
      await load({ quiet: true });
    } catch (err) {
      busy = false;
      confirmingClear = false;
      message = {
        text: err?.timedOut
          ? 'No answer from the server. Reload to see where it stands.'
          : describeBrandingError(err),
        tone: 'error',
      };
      render('sponsors-status');
    }
  }

  async function load({ quiet = false } = {}) {
    if (!quiet) renderState('Loading sponsors…');
    try {
      const [loadedEvent, sponsors] = await raceTimeout(
        Promise.all([findEvent(eventId, client), loadEventSponsors(eventId, client)]),
        DEFAULT_LOAD_TIMEOUT_MS,
      );
      if (gone()) return;
      event = loadedEvent;
      rows = sponsors.map((sponsor) => ({ ...sponsor, permission: false }));
      savedKey = keyOf(rows);
      pickToken += 1;
      adding = false;
      // The other events are a convenience: a failure to list them hides the copy form and nothing else.
      try {
        const all = await raceTimeout(
          listEventsForOrg(event.org_id, client),
          DEFAULT_LOAD_TIMEOUT_MS,
        );
        others = (all ?? []).filter((other) => other.id !== eventId);
      } catch {
        others = [];
      }
      if (gone()) return;
      const hadMessage = Boolean(message);
      render();
      if (!hadMessage) root.querySelector('#sponsors-heading')?.focus();
    } catch {
      const wasSaved = message?.tone === 'success';
      renderState(
        wasSaved
          ? 'Your change was saved, but the screen could not refresh. Retry to reload it.'
          : 'Sponsors could not load. Check your connection.',
        true,
      );
    }
  }

  await load();

  return {
    unmount() {
      unmounted = true;
      pickToken += 1;
    },
  };
}
