// Event banners: the screen where an organiser gives ONE event a wide (16:9) and a tall (9:16) picture (BR-F1 part 2,
// BRANDING-SPEC 3.1 and 4.6). The wide one fills a landscape screen (the splash, the projector's idle screen), the tall
// one a portrait screen. Either may be left out; an event with none looks as it always did. Lives in core/: nothing here
// is format-specific, and it is one of every event's sections.
//
// A picked picture is cropped to the shape (the biggest part with that shape, placed at the start, middle or end: a
// choice, not a drag, so it works from the keyboard) and made small in the browser, put in the private holding area,
// checked and published by `branding-promote`, and only then are the paths saved (event_set_banner). The preview
// shows exactly what will be published. Same screen rules as the Branding screen: every control off while a request is
// out, a pick that is no longer wanted is dropped, nothing is written to the page once the screen has been left.
import { getSupabase } from './supabaseClient.js';
import { el, labeledField } from './dom.js';
import { raceTimeout, DEFAULT_LOAD_TIMEOUT_MS } from './timeout.js';
import { canAccess } from './entitlements.js';
import { findEvent } from './events.js';
import { BANNER_SHAPES, reencodeBanner, BrandingImageError } from './brandingImage.js';
import {
  loadEventBanners,
  saveEventBanners,
  clearEventBanners,
  uploadImage,
  describeBrandingError,
} from './brandingApi.js';

const MAX_ALT = 120;
const SLOTS = [
  {
    shape: 'landscape',
    title: 'Wide banner (16:9)',
    help: 'For landscape screens such as the projector and the splash.',
    focuses: [
      ['start', 'Left'],
      ['center', 'Middle'],
      ['end', 'Right'],
    ],
  },
  {
    shape: 'portrait',
    title: 'Tall banner (9:16)',
    help: 'For portrait screens.',
    focuses: [
      ['start', 'Top'],
      ['center', 'Middle'],
      ['end', 'Bottom'],
    ],
  },
];

// Pure. What is wrong with the description, or null.
export function validateBannerAlt(alt) {
  return alt.length > MAX_ALT ? `The description can be at most ${MAX_ALT} characters.` : null;
}

export async function mountEventBannersScreen(
  root,
  { eventId, client = getSupabase(), signal } = {},
) {
  let event = null;
  let saved = null; // what the database holds
  // One per shape: the saved address, a picked (not yet published) blob and its preview, where it was cropped from.
  let slots = {};
  let alt = '';
  let busy = false;
  let confirmingClear = false;
  let message = null; // { text, tone }
  let unmounted = false;
  // Per shape: which pick is the wanted one, and whether it is still being prepared. A newer pick, Remove or a reload
  // of THAT shape retires the older one; the other shape is never touched.
  const pickTokens = { landscape: 0, portrait: 0 };
  const picking = { landscape: false, portrait: false };
  const anyPicking = () => picking.landscape || picking.portrait;

  const gone = () => Boolean(signal?.aborted || unmounted);

  function freshSlots() {
    const next = {};
    for (const { shape } of SLOTS) {
      const url = saved?.[`${shape}Url`] ?? null;
      next[shape] = {
        path: saved?.[`${shape}Path`] ?? null,
        url,
        blob: null,
        file: null,
        focus: 'center',
      };
    }
    return next;
  }

  function revokeAll() {
    for (const slot of Object.values(slots))
      if (slot.blob && slot.url) URL.revokeObjectURL(slot.url);
  }

  function page(children) {
    const container = el('section', { className: 'screen-container branding-screen' });
    container.appendChild(
      el('h1', { id: 'banners-heading', text: 'Banners', attrs: { tabindex: '-1' } }),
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

  // `focusId`: put focus back on that control (a pick or a crop must not throw a keyboard user to the bottom of the form);
  // without it, a message that was just written is focused so it is read out.
  function render(focusId = null) {
    if (gone()) return;
    const locked = !canAccess('audience_branding');
    const canEdit = !locked;
    const children = [];
    if (event) {
      children.push(
        el('p', {
          text: `Banners for ${event.name}. They show on this event's venue screens, between heats or matches and on the splash screen, together with your organisation's Branding (a name or a logo, set by an owner). Without one, no banner shows.`,
        }),
      );
    }
    if (locked) {
      const note = status(
        'Your plan does not include audience branding yet. You can look around; saving is switched off. ',
      );
      note.appendChild(el('a', { text: 'Ask us about it', attrs: { href: '/contact/' } }));
      children.push(note);
    }

    const feedback = status(message?.text ?? '', message?.tone, 'banners-feedback');
    const controls = [];
    const cards = SLOTS.map((spec) => {
      const slot = slots[spec.shape];
      const file = el('input', {
        id: `banner-${spec.shape}-file`,
        attrs: {
          type: 'file',
          accept: 'image/png,image/jpeg,image/webp',
          'aria-label': `Choose the ${spec.title.toLowerCase()} picture`,
        },
      });
      const focus = el('select', {
        className: 'field-input',
        id: `banner-${spec.shape}-focus`,
        attrs: {
          'aria-label': `Which part of the picture to keep for the ${spec.title.toLowerCase()}`,
        },
      });
      for (const [value, label] of spec.focuses) {
        const option = el('option', { text: label, attrs: { value } });
        option.selected = slot.focus === value;
        focus.appendChild(option);
      }
      focus.hidden = !slot.file;
      const keepField = labeledField('Keep this part', focus);
      keepField.hidden = !slot.file;
      const remove = el('button', {
        className: 'btn btn-outline tap-target',
        id: `banner-${spec.shape}-remove`,
        text: 'Remove',
        attrs: { type: 'button', 'aria-label': `Remove the ${spec.title.toLowerCase()}` },
      });
      remove.hidden = !slot.url;
      const preview = el('div', { className: `banner-preview banner-preview-${spec.shape}` });
      const drawPreview = () => {
        preview.innerHTML = '';
        preview.hidden = !slot.url;
        if (slot.url) {
          preview.appendChild(el('img', { attrs: { src: slot.url, alt: '' } }));
        }
      };
      drawPreview();
      controls.push(file, focus, remove);

      file.addEventListener('change', () =>
        pick(spec.shape, file.files?.[0] ?? null, feedback, () =>
          render(`banner-${spec.shape}-file`),
        ),
      );
      focus.addEventListener('change', () => {
        slot.focus = focus.value;
        if (slot.file)
          pick(spec.shape, slot.file, feedback, () => render(`banner-${spec.shape}-focus`), true);
      });
      remove.addEventListener('click', () => {
        pickTokens[spec.shape] += 1;
        picking[spec.shape] = false;
        if (slot.blob && slot.url) URL.revokeObjectURL(slot.url);
        slots[spec.shape] = { path: null, url: null, blob: null, file: null, focus: 'center' };
        render();
        root.querySelector(`#banner-${spec.shape}-file`)?.focus();
      });
      return el('div', { className: 'card' }, [
        el('h2', { text: spec.title }),
        el('p', { className: 'field-help', text: spec.help }),
        labeledField('Picture', file, [
          el('p', {
            className: 'field-help',
            text: 'PNG, JPEG or WebP. It is cropped to this shape and made smaller for you.',
          }),
        ]),
        keepField,
        preview,
        remove,
      ]);
    });

    const altInput = el('input', {
      className: 'field-input',
      id: 'banner-alt',
      attrs: {
        type: 'text',
        maxlength: String(MAX_ALT),
        autocomplete: 'off',
        'aria-label': 'Banner description',
      },
    });
    altInput.value = alt;
    altInput.addEventListener('input', () => {
      alt = altInput.value;
    });
    const save = el('button', {
      className: 'btn btn-primary tap-target',
      id: 'banners-save',
      text: 'Save banners',
      attrs: { type: 'submit' },
    });
    controls.push(altInput, save);
    for (const control of controls) control.disabled = busy || !canEdit;

    const form = el('form', { attrs: { novalidate: 'true' } }, [
      ...cards,
      el('div', { className: 'card' }, [
        labeledField('Description (optional)', altInput, [
          el('p', {
            className: 'field-help',
            text: 'Read aloud for people who cannot see the banner. Leave blank if it is only decoration.',
          }),
        ]),
        feedback,
        save,
      ]),
    ]);
    form.addEventListener('submit', (domEvent) => {
      domEvent.preventDefault();
      handleSave();
    });
    children.push(form);
    if (saved && canEdit) children.push(clearCard());
    page(children);
    if (focusId && root.querySelector(`#${focusId}`)) {
      root.querySelector(`#${focusId}`).focus();
      message = null;
    } else if (message) {
      root.querySelector('#banners-feedback')?.focus();
      message = null;
    }
  }

  function clearCard() {
    const card = el('div', { className: 'card' }, [el('h2', { text: 'Remove both banners' })]);
    if (!confirmingClear) {
      const ask = el('button', {
        className: 'btn btn-outline tap-target',
        id: 'banners-clear',
        text: 'Remove both banners…',
        attrs: { type: 'button' },
      });
      ask.disabled = busy;
      ask.addEventListener('click', () => {
        confirmingClear = true;
        render();
        root.querySelector('#banners-clear-cancel')?.focus();
      });
      card.appendChild(ask);
      return card;
    }
    card.appendChild(
      el('p', {
        text: 'Remove both banners from this event? Its audience screens go back to how they looked without them.',
      }),
    );
    const confirm = el('button', {
      className: 'btn btn-danger tap-target',
      id: 'banners-clear-confirm',
      text: 'Yes, remove both',
      attrs: { type: 'button' },
    });
    const cancel = el('button', {
      className: 'btn btn-outline tap-target',
      id: 'banners-clear-cancel',
      text: 'Keep them',
      attrs: { type: 'button' },
    });
    confirm.disabled = busy;
    cancel.addEventListener('click', () => {
      confirmingClear = false;
      render();
      root.querySelector('#banners-clear')?.focus();
    });
    confirm.addEventListener('click', handleClear);
    card.appendChild(el('div', { className: 'branding-actions' }, [confirm, cancel]));
    return card;
  }

  // Crops and shrinks one picked picture. `again`: the same file with another part kept (no new pick).
  async function pick(shape, file, feedback, rerender, again = false) {
    if (!file) return;
    pickTokens[shape] += 1;
    const mine = pickTokens[shape];
    picking[shape] = true;
    feedback.textContent = 'Preparing the picture…';
    feedback.dataset.tone = 'info';
    const slot = slots[shape];
    try {
      const blob = await reencodeBanner(file, shape, slot.focus);
      if (mine !== pickTokens[shape] || gone()) return;
      picking[shape] = false;
      if (slot.blob && slot.url) URL.revokeObjectURL(slot.url);
      slot.blob = blob;
      slot.file = file;
      slot.url = URL.createObjectURL(blob);
      message = {
        text: again ? 'Cropped again. Save to publish it.' : 'Picture ready. Save to publish it.',
        tone: 'success',
      };
      rerender();
    } catch (err) {
      if (mine !== pickTokens[shape] || gone()) return;
      picking[shape] = false;
      message = {
        text: err instanceof BrandingImageError ? err.message : 'That picture could not be used.',
        tone: 'error',
      };
      rerender();
    }
  }

  async function handleSave() {
    if (busy) return;
    const invalid = validateBannerAlt(alt);
    if (invalid || anyPicking()) {
      message = {
        text: invalid ?? 'Wait for the picture to finish preparing, then save.',
        tone: 'error',
      };
      render();
      return;
    }
    busy = true;
    const publishing = SLOTS.some(({ shape }) => slots[shape].blob);
    message = {
      text: publishing ? 'Checking and publishing the pictures…' : 'Saving…',
      tone: 'info',
    };
    render();
    try {
      const paths = {};
      for (const { shape } of SLOTS) {
        const slot = slots[shape];
        paths[shape] = slot.blob
          ? await raceTimeout(
              uploadImage(
                event.org_id,
                slot.blob,
                { kind: BANNER_SHAPES[shape].kind, eventId },
                client,
              ),
              DEFAULT_LOAD_TIMEOUT_MS * 2,
            )
          : slot.path;
      }
      await raceTimeout(
        saveEventBanners(
          eventId,
          { landscapePath: paths.landscape, portraitPath: paths.portrait, alt },
          client,
        ),
        DEFAULT_LOAD_TIMEOUT_MS,
      );
      busy = false;
      message = { text: 'Banners saved.', tone: 'success' };
      await load({ quiet: true });
    } catch (err) {
      busy = false;
      message = {
        text: err?.timedOut
          ? 'No answer from the server. Check the previews, then try saving again.'
          : describeBrandingError(err),
        tone: 'error',
      };
      render();
    }
  }

  async function handleClear() {
    if (busy) return;
    busy = true;
    message = { text: 'Removing…', tone: 'info' };
    render();
    try {
      await raceTimeout(clearEventBanners(eventId, client), DEFAULT_LOAD_TIMEOUT_MS);
      busy = false;
      confirmingClear = false;
      message = { text: 'Both banners removed.', tone: 'success' };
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
      render();
    }
  }

  async function load({ quiet = false } = {}) {
    if (!quiet) renderState('Loading banners…');
    try {
      const [loadedEvent, banners] = await raceTimeout(
        Promise.all([findEvent(eventId, client), loadEventBanners(eventId, client)]),
        DEFAULT_LOAD_TIMEOUT_MS,
      );
      if (gone()) return;
      event = loadedEvent;
      saved = banners;
      for (const { shape } of SLOTS) {
        pickTokens[shape] += 1;
        picking[shape] = false;
      }
      revokeAll();
      slots = freshSlots();
      alt = banners?.alt ?? '';
      const hadMessage = Boolean(message);
      render();
      if (!hadMessage) root.querySelector('#banners-heading')?.focus();
    } catch {
      const wasSaved = message?.tone === 'success';
      renderState(
        wasSaved
          ? 'Your change was saved, but the screen could not refresh. Retry to reload it.'
          : 'Banners could not load. Check your connection.',
        true,
      );
    }
  }

  await load();

  return {
    unmount() {
      unmounted = true;
      revokeAll();
    },
  };
}
