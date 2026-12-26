// The public info page of a competition (#/info/<org slug>/<event id>). Anyone can open it; nobody signs in. It shows
// what the organiser wrote, the same places bar as the registration form, and the rules PDF. The briefing link is not
// in the page's data at all: it is asked for with a registration's reference number.
import { el, brandLockup, setBusyDisabled } from './dom.js';
import { buildArches } from './arches.js';
import { applyConsoleSurface, resolvePublicSurface, buildSurfaceSwitch } from './consoleSurface.js';
import { getSupabase } from './supabaseClient.js';
import { formatWhen } from './registrationFormScreen.js';
import { buildPlacesBar } from './placesBar.js';
import { loadEventInfo, loadBriefingLink, rulesUrl, safeHttpsUrl } from './eventInfoApi.js';

const link = (text, href, className) =>
  el('a', {
    className,
    text,
    attrs: { href, target: '_blank', rel: 'noopener noreferrer' },
  });

function factRow(label, children) {
  return el('div', { className: 'info-fact' }, [el('dt', { text: label }), el('dd', {}, children)]);
}
const lines = (...texts) => texts.filter(Boolean).map((text) => el('span', { text }));

export async function mountEventInfo(
  root,
  { orgSlug, eventId, client = getSupabase(), signal } = {},
) {
  root.replaceChildren();
  applyConsoleSurface(root, resolvePublicSurface());
  const strip = el('div', { className: 'reg-strip' });
  const bandBody = el('div', { className: 'reg-wrap reg-band-body info-band-body' });
  const page = el('main', { className: 'reg-wrap info-page' });
  const surfaceSwitch = buildSurfaceSwitch({
    target: root,
    initial: root.getAttribute('data-surface') === 'stage' ? 'night' : 'day',
  });
  root.appendChild(
    el('div', { className: 'reg-page' }, [
      strip,
      el('header', { className: 'field-band reg-band', attrs: { 'data-surface': 'field' } }, [
        buildArches(),
        el('div', { className: 'reg-wrap reg-page-head' }, [
          el('span', { className: 'reg-page-brand' }, [brandLockup()]),
          surfaceSwitch,
        ]),
        bandBody,
      ]),
      page,
    ]),
  );
  const heading = (text) => el('h1', { className: 'page-title', text, attrs: { tabindex: '-1' } });
  page.replaceChildren(el('p', { text: 'Loading…', attrs: { role: 'status' } }));
  const done = { unmount() {} };

  let info;
  try {
    info = await loadEventInfo(client, orgSlug, eventId);
  } catch {
    bandBody.replaceChildren(heading('Competition'));
    page.replaceChildren(
      el('p', {
        className: 'screen-feedback',
        text: 'We could not load this page. Check your connection and refresh.',
        attrs: { role: 'alert' },
      }),
    );
    return done;
  }
  if (signal?.aborted) return done;
  if (!info) {
    bandBody.replaceChildren(heading('Competition'));
    page.replaceChildren(
      el('p', { text: 'This page could not be found. Check the link you were given.' }),
    );
    return done;
  }

  if (info.is_test) {
    strip.replaceChildren(
      el('p', {
        className: 'feedback-test',
        text: 'Test event: a rehearsal, not a real competition.',
      }),
    );
  }
  const bar = info.show_places ? buildPlacesBar(info.place_limit, info.taken) : null;
  bandBody.replaceChildren(
    ...[
      el('p', { className: 'reg-kicker', text: info.org_name }),
      heading(info.event_name),
      bar,
    ].filter(Boolean),
  );

  const facts = [];
  if (info.when || info.briefing) {
    facts.push(factRow('When', lines(info.when, info.briefing && `Briefing: ${info.briefing}`)));
  }
  const map = safeHttpsUrl(info.map_url);
  if (info.venue || map) {
    facts.push(
      factRow('Where', [
        ...lines(info.venue),
        ...(map ? [link('Open in maps (new tab)', map)] : []),
      ]),
    );
  }
  if (info.fee && info.fee.mode !== 'none') {
    facts.push(factRow('Fee', lines(info.fee.note || 'Paid to the organiser')));
  }
  if (info.closes_at) facts.push(factRow('Closes', lines(formatWhen(info.closes_at))));

  const main = [];
  if (facts.length) main.push(el('dl', { className: 'info-facts' }, facts));
  if (info.about) {
    main.push(el('h2', { text: 'About' }), el('p', { className: 'info-text', text: info.about }));
  }
  if (info.updates?.length) {
    main.push(
      el('h2', { text: 'Updates' }),
      el(
        'ul',
        { className: 'info-updates' },
        info.updates.map((u) =>
          el('li', {}, [
            el('time', { text: formatWhen(u.posted_at), attrs: { datetime: u.posted_at } }),
            el('p', { className: 'info-text', text: u.body }),
          ]),
        ),
      ),
    );
  }

  const side = [];
  // The storage client builds this from our own project address (http on a local stack), not from typed text.
  const rules = rulesUrl(client, info.rules_path);
  if (rules) {
    const a = link('', rules, 'info-rules');
    a.append(
      el('strong', { text: 'Rules and regulations' }),
      el('span', { text: `PDF: ${info.rules_name}` }),
    );
    side.push(a);
  }
  // Only a registration has a reference number to ask with.
  if (info.has_briefing_link && info.has_registration) side.push(briefingCard());

  if (info.has_registration) {
    const actions = el('div', { className: 'info-register' });
    if (!info.closed_reason) {
      actions.append(
        el('a', {
          className: 'btn btn-primary btn-lg',
          text: 'Register',
          attrs: { href: `#/register/${orgSlug}/${eventId}` },
        }),
      );
    } else {
      actions.append(
        el('p', {
          className: 'info-closed',
          text:
            info.closed_reason === 'full'
              ? 'Registration is full.'
              : info.closed_reason === 'not_open'
                ? 'Registration is not open yet.'
                : 'Registration has closed.',
        }),
      );
    }
    side.push(actions);
  }
  if (info.contact) {
    side.push(
      el('p', { className: 'info-text', text: `Questions? Ask the organiser: ${info.contact}` }),
    );
  }

  function briefingCard() {
    const input = el('input', {
      className: 'field-input',
      id: 'info-ref',
      attrs: { type: 'text', autocomplete: 'off', autocapitalize: 'characters', maxlength: '40' },
    });
    const button = el('button', {
      className: 'btn btn-outline',
      text: 'Show the link',
      attrs: { type: 'submit' },
    });
    const answer = el('p', { className: 'screen-feedback', attrs: { role: 'status' } });
    const form = el('form', { attrs: { novalidate: 'novalidate' } }, [
      el('label', {
        className: 'form-field-label',
        text: 'Registered? Your reference number',
        attrs: { for: 'info-ref' },
      }),
      input,
      button,
      answer,
    ]);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (button.getAttribute('aria-busy') === 'true') return;
      const reference = input.value.trim();
      if (!reference) {
        answer.textContent = 'Type the reference number from your confirmation email.';
        input.focus();
        return;
      }
      setBusyDisabled(button, true);
      answer.textContent = 'Checking…';
      try {
        const url = safeHttpsUrl(await loadBriefingLink(client, orgSlug, eventId, reference));
        if (url) answer.replaceChildren(link('Open the briefing call (new tab)', url));
        else answer.textContent = 'No registration found with that reference number.';
      } catch {
        answer.textContent = 'We could not check that. Try again.';
      } finally {
        setBusyDisabled(button, false);
      }
    });
    return el('section', { className: 'info-briefing' }, [
      el('h2', { text: 'Briefing call' }),
      ...(info.briefing ? [el('p', { text: info.briefing })] : []),
      el('p', { className: 'form-field-hint', text: 'The link is for registered people only.' }),
      form,
    ]);
  }

  page.replaceChildren(
    el('div', { className: 'info-main' }, main),
    el('div', { className: 'info-side' }, side),
  );
  return done;
}
