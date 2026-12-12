// Branding: the owner's screen for how their organisation looks on the audience screens (BR-F1, BRANDING-SPEC 4.6):
// a display name, one accent colour and a logo, with a preview of the projector band and the phone beside them.
// Lives in core/: nothing here is format-specific.
//
// Saving replaces the whole kit (org_set_branding). A logo is made small in the browser (brandingImage.js), put in a
// private holding area, then checked and published by the `branding-promote` function; only then is its address saved.
// The accent colour is never trusted: the preview shows the colour the system will actually use (brandColor.js), and
// says so when it is not the one asked for. "Powered by Seduh Score" is shown in the preview because it is always
// there (it cannot be hidden). The event banners are on each event's own screen, not here.
//
// The database decides who may do what; this screen only explains it. Where it already knows a refusal is coming
// (not the owner, a plan without branding) it says so up front instead of letting the owner fill the form in.
import { getSupabase } from './supabaseClient.js';
import { el, labeledField, setFeedback } from './dom.js';
import { raceTimeout, DEFAULT_LOAD_TIMEOUT_MS } from './timeout.js';
import { canManageTeam } from './team.js';
import { canAccess } from './entitlements.js';
import { cleanOrgName } from './orgLabel.js';
import { isBrandHex, deriveBrandColors, brandCssVariables } from './brandColor.js';
import { POWERED_BY_TEXT } from './poweredBy.js';
import { MAX_DISPLAY_NAME } from './brandSlot.js';
import { reencodeLogo, BrandingImageError } from './brandingImage.js';
import {
  loadBranding,
  saveBranding,
  clearBranding,
  uploadLogo,
  describeBrandingError,
} from './brandingApi.js';

const MAX_ALT = 120;
const DEFAULT_ACCENT = '#0f766e';

// One tap, no picker needed. The browser's own colour picker (the square beside the code) does not open on every device
// and browser, so the colours most brands start from are buttons, and the hex code stays typeable. What the system will
// actually use is still decided by brandColor.js, whichever way the colour was chosen.
export const ACCENT_PRESETS = [
  { name: 'Teal', hex: '#0f766e' },
  { name: 'Blue', hex: '#1d4ed8' },
  { name: 'Violet', hex: '#7c3aed' },
  { name: 'Pink', hex: '#be185d' },
  { name: 'Red', hex: '#dc2626' },
  { name: 'Orange', hex: '#ea580c' },
  { name: 'Amber', hex: '#ca8a04' },
  { name: 'Green', hex: '#15803d' },
];

// Pure. The kit the form would save, with what is wrong with it (null when it can be saved).
export function validateKit({ displayName, accentHex, logoAlt }) {
  if (cleanOrgName(displayName).length > MAX_DISPLAY_NAME) {
    return `The name can be at most ${MAX_DISPLAY_NAME} characters.`;
  }
  if (accentHex && !isBrandHex(accentHex)) {
    return 'The colour must be like #0f766e: a # and six letters or digits.';
  }
  if (logoAlt.length > MAX_ALT) return `The logo description can be at most ${MAX_ALT} characters.`;
  return null;
}

// Pure. One line about the colour the system will use for a requested one, or null when there is nothing to say.
export function describeAccent(hex) {
  if (!isBrandHex(hex)) return null;
  const projector = deriveBrandColors(hex, 'stage');
  const phone = deriveBrandColors(hex, 'paper');
  if (!projector || !phone) return null;
  if (!projector.adjusted && !phone.adjusted) return 'This colour is readable on both screens.';
  return 'Adjusted to stay readable: the screens show a slightly different shade of this colour.';
}

export async function mountBrandingScreen(
  root,
  { orgId, orgName = null, client = getSupabase(), signal } = {},
) {
  let kit = null; // what is saved
  let draft = { displayName: '', accentHex: '', logoAlt: '', logoPath: null };
  let logoBlob = null; // a picked logo, not yet published
  let logoPreviewUrl = null; // its object address, or the saved logo's public address
  let isOwner = true;
  let busy = false;
  let confirmingClear = false;
  let message = null; // { text, tone }
  let unmounted = false;
  let pickToken = 0; // bumps whenever a pending logo pick must be ignored
  let picking = false; // a picked logo is still being made small

  function revokePreview() {
    if (logoBlob && logoPreviewUrl) URL.revokeObjectURL(logoPreviewUrl);
  }

  function section(children) {
    const container = el('section', { className: 'screen-container branding-screen' });
    container.appendChild(
      el('h1', { id: 'branding-heading', text: 'Branding', attrs: { tabindex: '-1' } }),
    );
    for (const child of children) container.appendChild(child);
    root.innerHTML = '';
    root.appendChild(container);
    return container;
  }

  function note(text, tone) {
    const feedback = el('div', {
      className: 'screen-feedback',
      text,
      attrs: { role: 'status', 'aria-live': 'polite', tabindex: '-1' },
    });
    if (tone) feedback.dataset.tone = tone;
    return feedback;
  }

  function renderState(text, withRetry = false) {
    if (signal?.aborted || unmounted) return;
    message = null;
    const children = [note(text, withRetry ? 'error' : undefined)];
    if (withRetry) {
      const retry = el('button', {
        className: 'btn btn-outline tap-target',
        text: 'Retry',
        attrs: { type: 'button' },
      });
      retry.addEventListener('click', () => load());
      children.push(retry);
    }
    section(children).querySelector('.screen-feedback').focus();
  }

  // ----- the preview (rebuilt on every change; the form is not) -----

  function previewName() {
    return cleanOrgName(draft.displayName) || cleanOrgName(orgName ?? '') || 'Your name';
  }

  function previewPanel(surface, title) {
    const panel = el('div', {
      className: 'branding-preview',
      attrs: { 'data-surface': surface },
    });
    const variables = isBrandHex(draft.accentHex)
      ? brandCssVariables(draft.accentHex, surface)
      : null;
    if (variables)
      for (const [name, value] of Object.entries(variables)) panel.style.setProperty(name, value);
    const identity = el('div', { className: 'branding-preview-identity' });
    if (logoPreviewUrl) {
      identity.appendChild(
        el('img', {
          className: 'branding-preview-logo',
          attrs: { src: logoPreviewUrl, alt: draft.logoAlt || '', width: '40', height: '40' },
        }),
      );
    }
    identity.appendChild(el('span', { className: 'branding-preview-name', text: previewName() }));
    panel.appendChild(el('p', { className: 'branding-preview-title', text: title }));
    panel.appendChild(identity);
    panel.appendChild(
      el('span', { className: 'btn btn-primary branding-preview-sample', text: 'Accent colour' }),
    );
    panel.appendChild(el('p', { className: 'branding-preview-credit', text: POWERED_BY_TEXT }));
    return panel;
  }

  function renderPreview(host) {
    host.innerHTML = '';
    host.appendChild(previewPanel('stage', 'Projector'));
    host.appendChild(previewPanel('paper', 'Phone'));
  }

  // ----- the form -----

  function render() {
    if (signal?.aborted || unmounted) return;
    const locked = !canAccess('audience_branding');
    const children = [];
    if (!isOwner) {
      children.push(note('Only an owner of this organisation can change its branding.'));
    }
    if (locked) {
      const lockedNote = note(
        'Your plan does not include audience branding yet. You can look around; saving is switched off. ',
      );
      lockedNote.appendChild(el('a', { text: 'Ask us about it', attrs: { href: '/contact/' } }));
      children.push(lockedNote);
    }
    const canEdit = isOwner && !locked;

    const nameInput = el('input', {
      className: 'field-input',
      id: 'branding-name',
      attrs: {
        type: 'text',
        maxlength: String(MAX_DISPLAY_NAME),
        autocomplete: 'off',
        placeholder: orgName ?? '',
        'aria-label': 'Display name',
      },
    });
    nameInput.value = draft.displayName;
    const nameHelp = el('p', {
      className: 'field-help',
      id: 'branding-name-help',
      text: `Shown beside the logo. At most ${MAX_DISPLAY_NAME} characters. Blank uses the organisation's name.`,
    });
    nameInput.setAttribute('aria-describedby', 'branding-name-help');

    const colorInput = el('input', {
      className: 'branding-color-picker',
      id: 'branding-color-picker',
      attrs: { type: 'color', 'aria-label': 'Pick the accent colour' },
    });
    colorInput.value = isBrandHex(draft.accentHex) ? draft.accentHex : DEFAULT_ACCENT;
    const hexInput = el('input', {
      className: 'field-input branding-hex',
      id: 'branding-hex',
      attrs: {
        type: 'text',
        maxlength: '7',
        autocomplete: 'off',
        spellcheck: 'false',
        placeholder: '#0f766e',
        'aria-label': 'Accent colour as a hex code',
      },
    });
    hexInput.value = draft.accentHex;
    const accentNote = el('p', {
      className: 'field-help',
      id: 'branding-accent-note',
      text: describeAccent(draft.accentHex) ?? 'Optional. One colour for buttons and highlights.',
      attrs: { 'aria-live': 'polite' },
    });
    hexInput.setAttribute('aria-describedby', 'branding-accent-note');
    const swatches = ACCENT_PRESETS.map(({ name, hex }) => {
      const swatch = el('button', {
        className: 'branding-swatch',
        attrs: { type: 'button', 'aria-label': `${name}, ${hex}`, 'aria-pressed': 'false' },
      });
      swatch.dataset.hex = hex;
      swatch.style.setProperty('--swatch', hex);
      return swatch;
    });
    const swatchRow = el(
      'div',
      {
        className: 'branding-swatches',
        attrs: { role: 'group', 'aria-label': 'Suggested colours' },
      },
      swatches,
    );
    function syncSwatches() {
      for (const swatch of swatches) {
        swatch.setAttribute(
          'aria-pressed',
          String(swatch.dataset.hex === draft.accentHex.toLowerCase()),
        );
      }
    }
    syncSwatches();

    const fileInput = el('input', {
      id: 'branding-logo-file',
      attrs: {
        type: 'file',
        accept: 'image/png,image/jpeg,image/webp',
        'aria-label': 'Choose a logo image',
      },
    });
    const removeLogo = el('button', {
      className: 'btn btn-outline tap-target',
      id: 'branding-logo-remove',
      text: 'Remove logo',
      attrs: { type: 'button' },
    });
    removeLogo.hidden = !logoPreviewUrl;
    const logoHelp = el('p', {
      className: 'field-help',
      id: 'branding-logo-help',
      text: 'PNG, JPEG or WebP, no animation. It is shrunk to fit 512 by 512 and 500 KB.',
    });
    fileInput.setAttribute('aria-describedby', 'branding-logo-help');
    const altInput = el('input', {
      className: 'field-input',
      id: 'branding-alt',
      attrs: {
        type: 'text',
        maxlength: String(MAX_ALT),
        autocomplete: 'off',
        'aria-label': 'Logo description',
      },
    });
    altInput.value = draft.logoAlt;

    const feedback = note(message?.text ?? '', message?.tone);
    feedback.id = 'branding-feedback';
    if (!message) feedback.textContent = '';

    const save = el('button', {
      className: 'btn btn-primary tap-target',
      id: 'branding-save',
      text: 'Save branding',
      attrs: { type: 'submit' },
    });
    const form = el('form', { className: 'card', attrs: { novalidate: 'true' } }, [
      labeledField('Display name', nameInput, [nameHelp]),
      labeledField(
        'Accent colour',
        el('div', { className: 'branding-color-row' }, [colorInput, hexInput]),
        [swatchRow, accentNote],
      ),
      labeledField('Logo', fileInput, [logoHelp, removeLogo]),
      labeledField('Logo description (optional)', altInput),
      feedback,
      save,
    ]);
    for (const control of [
      nameInput,
      colorInput,
      hexInput,
      ...swatches,
      fileInput,
      removeLogo,
      altInput,
      save,
    ]) {
      control.disabled = busy || !canEdit;
    }

    const previewHost = el('div', { className: 'branding-previews' });
    renderPreview(previewHost);
    const previewCard = el('div', { className: 'card' }, [
      el('h2', { text: 'Preview' }),
      previewHost,
      el('p', {
        className: 'field-help',
        text: 'Rough sizes. The real screens are larger. "Powered by Seduh Score" is always shown.',
      }),
    ]);

    const children2 = [...children, form, previewCard];
    if (kit && canEdit) children2.push(clearCard());
    section(children2);

    function refresh() {
      renderPreview(previewHost);
      const accentText =
        describeAccent(draft.accentHex) ?? 'Optional. One colour for buttons and highlights.';
      // Only when it changed: the note is a live region and must not repeat itself on every keystroke.
      if (accentNote.textContent !== accentText) accentNote.textContent = accentText;
      removeLogo.hidden = !logoPreviewUrl;
      syncSwatches();
    }
    nameInput.addEventListener('input', () => {
      draft.displayName = nameInput.value;
      refresh();
    });
    altInput.addEventListener('input', () => {
      draft.logoAlt = altInput.value;
      refresh();
    });
    hexInput.addEventListener('input', () => {
      draft.accentHex = hexInput.value.trim();
      if (isBrandHex(draft.accentHex)) colorInput.value = draft.accentHex;
      refresh();
    });
    for (const swatch of swatches) {
      swatch.addEventListener('click', () => {
        draft.accentHex = swatch.dataset.hex;
        hexInput.value = draft.accentHex;
        colorInput.value = draft.accentHex;
        refresh();
      });
    }
    colorInput.addEventListener('input', () => {
      draft.accentHex = colorInput.value;
      hexInput.value = colorInput.value;
      refresh();
    });
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      pickToken += 1;
      const mine = pickToken;
      picking = true;
      setFeedback(feedback, 'Preparing the image…', 'info');
      try {
        const blob = await reencodeLogo(file);
        // The screen was rebuilt, left, or another file was picked meanwhile: this one is not wanted any more.
        if (mine !== pickToken || signal?.aborted || unmounted) return;
        picking = false;
        revokePreview();
        logoBlob = blob;
        logoPreviewUrl = URL.createObjectURL(blob);
        draft.logoPath = null;
        setFeedback(feedback, 'Image ready. Save to publish it.', 'success');
        refresh();
      } catch (err) {
        if (mine !== pickToken || signal?.aborted || unmounted) return;
        picking = false;
        fileInput.value = '';
        setFeedback(
          feedback,
          err instanceof BrandingImageError ? err.message : 'That image could not be used.',
          'error',
        );
      }
    });
    removeLogo.addEventListener('click', () => {
      pickToken += 1;
      picking = false;
      revokePreview();
      logoBlob = null;
      logoPreviewUrl = null;
      draft.logoPath = null;
      draft.logoAlt = '';
      altInput.value = '';
      fileInput.value = '';
      refresh();
      fileInput.focus();
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      handleSave();
    });
    if (message) {
      feedback.focus();
      message = null;
    }
  }

  function clearCard() {
    const card = el('div', { className: 'card' }, [el('h2', { text: 'Remove all branding' })]);
    if (!confirmingClear) {
      const ask = el('button', {
        className: 'btn btn-outline tap-target',
        id: 'branding-clear',
        text: 'Remove all branding…',
        attrs: { type: 'button' },
      });
      ask.disabled = busy;
      ask.addEventListener('click', () => {
        confirmingClear = true;
        render();
        root.querySelector('#branding-clear-cancel')?.focus();
      });
      card.appendChild(ask);
    } else {
      card.appendChild(
        el('p', {
          text: 'Remove the name, colour and logo? The audience screens go back to the Seduh Score look. Event banners are not touched.',
        }),
      );
      const confirm = el('button', {
        className: 'btn btn-danger tap-target',
        id: 'branding-clear-confirm',
        text: 'Yes, remove all branding',
        attrs: { type: 'button' },
      });
      const cancel = el('button', {
        className: 'btn btn-outline tap-target',
        id: 'branding-clear-cancel',
        text: 'Keep it',
        attrs: { type: 'button' },
      });
      confirm.disabled = busy;
      cancel.addEventListener('click', () => {
        confirmingClear = false;
        render();
        root.querySelector('#branding-clear')?.focus();
      });
      confirm.addEventListener('click', handleClear);
      card.appendChild(el('div', { className: 'branding-actions' }, [confirm, cancel]));
    }
    return card;
  }

  async function handleSave() {
    if (busy) return;
    const invalid = validateKit(draft);
    if (invalid || picking) {
      message = {
        text: invalid ?? 'Wait for the image to finish preparing, then save.',
        tone: 'error',
      };
      render();
      return;
    }
    busy = true;
    // Re-render so every control is switched off while the request is out: nothing typed now could be saved.
    message = { text: logoBlob ? 'Checking and publishing the logo…' : 'Saving…', tone: 'info' };
    render();
    try {
      let logoPath = draft.logoPath;
      if (logoBlob)
        logoPath = await raceTimeout(
          uploadLogo(orgId, logoBlob, client),
          DEFAULT_LOAD_TIMEOUT_MS * 2,
        );
      await raceTimeout(
        saveBranding(orgId, { ...draft, logoPath }, client),
        DEFAULT_LOAD_TIMEOUT_MS,
      );
      busy = false;
      message = { text: 'Branding saved.', tone: 'success' };
      await load({ quiet: true });
    } catch (err) {
      busy = false;
      message = {
        text: err?.timedOut
          ? 'No answer from the server. Check the preview, then try saving again.'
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
      await raceTimeout(clearBranding(orgId, client), DEFAULT_LOAD_TIMEOUT_MS);
      busy = false;
      confirmingClear = false;
      message = { text: 'All branding removed.', tone: 'success' };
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
    if (!quiet) renderState('Loading branding…');
    try {
      const [loaded, owner] = await raceTimeout(
        Promise.all([loadBranding(orgId, client), canManageTeam(orgId, client)]),
        DEFAULT_LOAD_TIMEOUT_MS,
      );
      if (signal?.aborted || unmounted) return;
      kit = loaded;
      isOwner = owner !== false;
      pickToken += 1;
      picking = false;
      revokePreview();
      logoBlob = null;
      logoPreviewUrl = kit?.logoUrl ?? null;
      draft = {
        displayName: kit?.displayName ?? '',
        accentHex: kit?.accentHex ?? '',
        logoAlt: kit?.logoAlt ?? '',
        logoPath: kit?.logoPath ?? null,
      };
      // A confirmation is read from the status line, which render() focuses; otherwise start at the heading.
      const hadMessage = Boolean(message);
      render();
      if (!hadMessage) root.querySelector('#branding-heading')?.focus();
    } catch {
      const saved = message?.tone === 'success';
      renderState(
        saved
          ? 'Your change was saved, but the screen could not refresh. Retry to reload it.'
          : 'Branding could not load. Check your connection.',
        true,
      );
    }
  }

  await load();

  return {
    unmount() {
      unmounted = true;
      revokePreview();
    },
  };
}
