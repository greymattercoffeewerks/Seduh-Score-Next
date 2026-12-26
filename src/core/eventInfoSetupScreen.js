// The organiser's info page editor (#/events/<id>/registration/page): what the public sees at #/info/<slug>/<id>.
// The page's words are saved with one button; the rules PDF and each update save at once.
import { el, setFeedback, setBusyDisabled } from './dom.js';
import { getSupabase } from './supabaseClient.js';
import { findEvent } from './events.js';
import { renderStatusBand } from './statusBand.js';
import { appendPlansLink } from './plansLink.js';
import { formatWhen } from './registrationFormScreen.js';
import {
  loadInfoSetup,
  saveInfoPage,
  postInfoUpdate,
  deleteInfoUpdate,
  uploadRules,
  removeRules,
  rulesUrl,
  eventInfoUrl,
  describeEventInfoError,
} from './eventInfoApi.js';

// [key, stored column, label, maxlength, hint, multiline]
const FIELDS = [
  ['when', 'when_text', 'Date and time', 120, 'For example: Sat 23 Jan 2027, 9:00 to 17:00.'],
  ['venue', 'venue_text', 'Venue', 200],
  ['map_url', 'map_url', 'Map link', 500, 'A link that starts with https://'],
  ['about', 'about', 'About the competition', 2000, null, true],
  ['briefing', 'briefing_text', 'Briefing date and time', 120],
  [
    'briefing_url',
    'briefing_url',
    'Briefing call link',
    500,
    'Starts with https://. Only someone with a registration reference number can see it.',
  ],
  ['contact', 'contact_text', 'Contact for questions', 200, 'Shown to everyone.'],
];

// Pure. The stored row (or a new page's starting words from the event) as the form's values.
export function toForm(row, event) {
  const form = { published: row?.is_published ?? false, show_places: row?.show_places ?? true };
  for (const [key, column] of FIELDS) form[key] = row?.[column] ?? '';
  if (!row) form.venue = [event.venue, event.city].filter(Boolean).join(', ');
  return form;
}

export async function mountEventInfoSetupScreen(
  root,
  { eventId, orgSlug, takesRegistrations = () => true, client = getSupabase(), signal } = {},
) {
  root.replaceChildren();
  const page = el('main', { className: 'screen-container reg-setup info-setup' });
  root.appendChild(page);
  page.appendChild(el('p', { text: 'Loading…', attrs: { role: 'status' } }));
  const done = { unmount() {} };

  let event;
  let data;
  try {
    event = await findEvent(eventId, client);
    data = await loadInfoSetup(eventId, client);
  } catch {
    page.replaceChildren(
      el('p', {
        className: 'screen-feedback',
        text: 'Could not load the info page. Refresh and try again.',
        attrs: { role: 'alert' },
      }),
    );
    return done;
  }
  if (signal?.aborted) return done;
  if (!takesRegistrations(event.format)) {
    page.replaceChildren(
      el('h1', { text: 'Info page' }),
      el('p', { text: 'This type of event does not take registrations.' }),
    );
    return done;
  }

  const form = toForm(data.page, event);
  let rulesPath = data.page?.rules_path ?? null;
  let rulesName = data.page?.rules_name ?? null;
  let updates = data.updates;

  // Progress and success are polite, a problem is an alert. Each part of the screen has its own pair, beside it.
  function messages() {
    const ok = el('p', { className: 'screen-feedback', attrs: { role: 'status' } });
    const bad = el('p', { className: 'screen-feedback', attrs: { role: 'alert' } });
    const say = (message, tone) => {
      setFeedback(tone === 'error' ? ok : bad, '');
      setFeedback(tone === 'error' ? bad : ok, message, tone);
    };
    const fail = (err) => {
      say(describeEventInfoError(err), 'error');
      appendPlansLink(bad, err);
    };
    return { nodes: [ok, bad], say, fail };
  }
  async function busy(button, msg, task) {
    if (button.getAttribute('aria-busy') === 'true') return;
    setBusyDisabled(button, true);
    msg.say('Saving…');
    try {
      await task();
    } catch (err) {
      msg.fail(err);
    } finally {
      setBusyDisabled(button, false);
    }
  }
  const button = (text, className = 'btn btn-outline', type = 'button') =>
    el('button', { className, text, attrs: { type } });

  // ---- the words ----
  const saveMsg = messages();
  const tick = (key, title, hint) => {
    const box = el('input', { id: `info-${key}`, attrs: { type: 'checkbox' } });
    box.checked = form[key];
    box.addEventListener('change', () => (form[key] = box.checked));
    return el('label', { className: 'reg-choice', attrs: { for: box.id } }, [
      box,
      el('span', {}, [
        el('strong', { text: title }),
        el('br'),
        el('span', { className: 'form-field-hint', text: hint }),
      ]),
    ]);
  };
  const fields = FIELDS.map(([key, , label, max, hint, multiline]) => {
    const id = `info-${key}`;
    const input = multiline
      ? el('textarea', {
          className: 'field-input',
          id,
          attrs: { rows: '5', maxlength: String(max) },
        })
      : el('input', {
          className: 'field-input',
          id,
          attrs: { type: 'text', maxlength: String(max) },
        });
    input.value = form[key];
    input.addEventListener('input', () => (form[key] = input.value));
    return el(
      'div',
      { className: 'form-field' },
      [
        el('label', { className: 'form-field-label', text: label, attrs: { for: id } }),
        input,
        hint ? el('p', { className: 'form-field-hint', text: hint }) : null,
      ].filter(Boolean),
    );
  });
  const save = button('Save info page', 'btn btn-primary btn-lg', 'submit');
  const words = el('form', { attrs: { novalidate: 'novalidate' } }, [
    tick('published', 'Show the info page', 'Anyone with the link can read it.'),
    ...fields,
    tick('show_places', 'Show the places bar', 'How many places are taken. Never names.'),
    save,
    ...saveMsg.nodes,
  ]);
  words.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(save, saveMsg, async () => {
      await saveInfoPage(event.org_id, eventId, form, client);
      saveMsg.say('Saved.', 'success');
    });
  });

  // ---- the rules PDF ----
  const rulesMsg = messages();
  const current = el('p');
  const file = el('input', {
    id: 'info-rules',
    attrs: { type: 'file', accept: 'application/pdf' },
  });
  const remove = button('Remove PDF');
  function drawRules() {
    remove.hidden = !rulesPath;
    if (!rulesPath) return current.replaceChildren(document.createTextNode('No rules PDF yet.'));
    current.replaceChildren(
      el('a', {
        text: rulesName,
        attrs: { href: rulesUrl(client, rulesPath), target: '_blank', rel: 'noopener noreferrer' },
      }),
    );
  }
  drawRules();
  file.addEventListener('change', async () => {
    const chosen = file.files?.[0];
    if (!chosen) return;
    file.disabled = true;
    rulesMsg.say('Uploading…');
    try {
      rulesPath = await uploadRules(event.org_id, eventId, chosen, rulesPath, client);
      rulesName = chosen.name.slice(0, 120);
      drawRules();
      rulesMsg.say('Uploaded.', 'success');
    } catch (err) {
      rulesMsg.fail(err);
    } finally {
      file.disabled = false;
      file.value = '';
    }
  });
  remove.addEventListener('click', () =>
    busy(remove, rulesMsg, async () => {
      await removeRules(event.org_id, eventId, rulesPath, client);
      rulesPath = null;
      drawRules();
      rulesMsg.say('Removed.', 'success');
      file.focus();
    }),
  );

  // ---- updates ----
  const updateMsg = messages();
  const list = el('ul', { className: 'info-updates' });
  const text = el('textarea', {
    className: 'field-input',
    id: 'info-update',
    attrs: { rows: '3', maxlength: '500' },
  });
  const post = button('Post update', 'btn btn-outline', 'submit');
  async function reload() {
    updates = (await loadInfoSetup(eventId, client)).updates;
    drawUpdates();
  }
  function drawUpdates() {
    list.replaceChildren(
      ...updates.map((u) => {
        const drop = button('Delete');
        drop.setAttribute('aria-label', `Delete the update: ${u.body.slice(0, 60)}`);
        drop.addEventListener('click', () =>
          busy(drop, updateMsg, async () => {
            await deleteInfoUpdate(event.org_id, u.id, client);
            await reload();
            updateMsg.say('Deleted.', 'success');
            text.focus();
          }),
        );
        return el('li', {}, [
          el('time', { text: formatWhen(u.posted_at), attrs: { datetime: u.posted_at } }),
          el('p', { className: 'info-text', text: u.body }),
          drop,
        ]);
      }),
    );
  }
  drawUpdates();
  const poster = el('form', { attrs: { novalidate: 'novalidate' } }, [
    el('label', {
      className: 'form-field-label',
      text: 'New update',
      attrs: { for: 'info-update' },
    }),
    text,
    post,
    ...updateMsg.nodes,
  ]);
  poster.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(post, updateMsg, async () => {
      await postInfoUpdate(event.org_id, eventId, text.value, client);
      text.value = '';
      try {
        await reload();
        updateMsg.say('Posted.', 'success');
      } catch {
        // It is posted: saying it failed would invite a second copy.
        updateMsg.say('Posted. Refresh to see it in the list.', 'success');
      }
    });
  });

  const url = eventInfoUrl(orgSlug, eventId);
  const linkMsg = messages();
  const copy = button('Copy page link');
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(url);
      linkMsg.say('Link copied.', 'success');
    } catch {
      linkMsg.say(`Copy this link: ${url}`);
    }
  });

  // is_test must render unmistakably on every screen of a test event (D9).
  const band = renderStatusBand(event);
  page.replaceChildren(
    ...(band ? [band] : []),
    el('h1', { text: 'Info page', attrs: { tabindex: '-1' } }),
    el('p', { text: event.name }),
    el('div', { className: 'reg-linkrow' }, [el('code', { text: url }), copy]),
    ...linkMsg.nodes,
    words,
    el('h2', { text: 'Rules PDF' }),
    current,
    el('label', {
      className: 'form-field-label',
      text: 'Upload a PDF, up to 5 MB',
      attrs: { for: 'info-rules' },
    }),
    file,
    remove,
    ...rulesMsg.nodes,
    el('h2', { text: 'Updates' }),
    poster,
    list,
    el('p', {}, [
      el('a', {
        text: 'Back to registration setup',
        attrs: { href: `#/events/${eventId}/registration/setup` },
      }),
    ]),
  );
  return done;
}
