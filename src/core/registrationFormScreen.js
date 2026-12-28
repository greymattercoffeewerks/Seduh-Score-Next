// The public registration form (#/register/<org slug>/<event id>). Anyone can open it; nobody signs in. What it
// asks for comes from a field list (core/registrationEngine.js shape) the composition root picks per event format,
// so one person and BTC's team of four use this same screen. The engine's checks run here for a quick answer and the
// database checks again (it is the authority). The page cannot register anyone by itself: the registration-submit
// Edge Function checks a Cloudflare Turnstile challenge first, and with no site key the form fails closed.
//
// Seduh Score takes no payment: a fee, if there is one, is the organiser's, and the page says so.
import { el, setFeedback, setBusyDisabled, brandLockup } from './dom.js';
import { buildArches, sweepArches } from './arches.js';
import { applyConsoleSurface, resolvePublicSurface, buildSurfaceSwitch } from './consoleSurface.js';
import { getSupabase } from './supabaseClient.js';
import { getTurnstileSiteKey } from './config.js';
import { loadTurnstileScript } from './turnstile.js';
import { buildPlacesBar } from './placesBar.js';
import { countryOptions, HOME_COUNTRY } from './country.js';
import { parsePhone } from './phone.js';
import { validateRegistration, MIN_AGE } from './registrationEngine.js';
import {
  loadRegistrationForm,
  submitRegistration,
  requestConfirmationAgain,
  describeRegistrationHint,
} from './registrationApi.js';

// Seduh ID nudge (2026-12-19). No link here: the identity does not exist until a result is published and reviewed.
export const CLAIM_INVITE_LABEL =
  'Email me my Seduh ID link when the results are published. Optional. We use this address for that one email only.';

export const SEDUH_ID_THANKS =
  'After the event, you can claim a free Seduh ID: a page for your published results. Your organiser can send you the link once results are published. You must be 18 or over, you choose what is shown, and nothing is shared with third parties.';

const CLOSED_WORDS = {
  not_open: 'Registration is not open yet.',
  closed: 'Registration has closed.',
  full: 'Every place is taken.',
  event_closed: 'This event is closed.',
};

// Pure. The newest birth date that is still 18 or older today, as YYYY-MM-DD (a date input's `max`).
export function latestAdultBirthDate(now = new Date()) {
  const d = new Date(now);
  return `${d.getUTCFullYear() - MIN_AGE}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

// Pure. The body registration-submit wants, from the field list and what was typed: phones in E.164, text trimmed,
// the honeypot and the Turnstile token carried along. Returns null when a phone cannot be read (the checks catch it first).
export function buildSubmission(spec, draft, { orgSlug, eventId, website = '', token = '' }) {
  const contact = {};
  for (const f of spec.contact) {
    const raw = (draft.contact?.[f.key] ?? '').toString().trim();
    if (f.type === 'phone') {
      const p = parsePhone(raw, { country: draft.contact?.country || null });
      if (!p.ok) return null;
      contact[f.key] = p.phone;
    } else if (raw !== '' || f.required) {
      contact[f.key] = raw;
    }
  }
  // the optional tick box: sent only when ticked, and kept out of the organiser's fields by the database
  if (draft.claimInvite === true) contact.claimInvite = true;
  const members = spec.members
    ? (draft.members ?? []).map((m) =>
        Object.fromEntries(
          spec.members.fields.map((f) => [f.key, (m?.[f.key] ?? '').toString().trim()]),
        ),
      )
    : [];
  return {
    org_slug: orgSlug,
    event_id: eventId,
    contact,
    members,
    consent: draft.consent === true,
    website,
    turnstile_token: token,
  };
}

// Brunei time, named, the same as the confirmation email (supabase/functions/_shared/registrationEmail.js): a visitor
// from Hong Kong or Korea must not read "17:00" in their own clock when the organiser meant 17:00 in Brunei.
export function formatWhen(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.toLocaleString('en-GB', {
    timeZone: 'Asia/Brunei',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })} (Brunei time)`;
}

function testStrip(isTest) {
  return isTest
    ? el('p', {
        className: 'feedback-test',
        text: 'Test event: a rehearsal, not a real registration.',
      })
    : null;
}

// root: the outlet. specFor(format) -> field list or null. `turnstile` and `siteKey` can be injected (tests).
export async function mountRegistrationForm(
  root,
  {
    orgSlug,
    eventId,
    specFor,
    client = getSupabase(),
    signal,
    siteKey = getTurnstileSiteKey(),
    turnstile = null,
  } = {},
) {
  root.replaceChildren();
  // A public page: its own full-height background and the visitor's night or day (their device's choice, else its
  // colour-scheme), so it never flashes light on a dark device. It sits outside the console's shell (main.js). The surface is
  // NOT restored on unmount: the next screen's mount has already set its own (the router mounts before it unmounts).
  applyConsoleSurface(root, resolvePublicSurface());
  // The green band holds what the page is about (event, places, closing time, then the reference number); `main` holds
  // what there is to read or fill in.
  const strip = el('div', { className: 'reg-strip' });
  const bandBody = el('div', { className: 'reg-wrap reg-band-body' });
  const page = el('main', { className: 'reg-wrap reg-form' });
  const arches = buildArches();
  const surfaceSwitch = buildSurfaceSwitch({
    target: root,
    initial: root.getAttribute('data-surface') === 'stage' ? 'night' : 'day',
  });
  root.appendChild(
    el('div', { className: 'reg-page' }, [
      strip,
      el('header', { className: 'field-band reg-band', attrs: { 'data-surface': 'field' } }, [
        arches,
        el('div', { className: 'reg-wrap reg-page-head' }, [
          el('span', { className: 'reg-page-brand' }, [brandLockup()]),
          surfaceSwitch,
        ]),
        bandBody,
      ]),
      page,
    ]),
  );
  let token = '';
  let widgetId = null;
  let alive = true;
  // The Turnstile script or widget could not run: no token will ever come, so refreshing is the only way on.
  let challengeFailed = false;

  const frame = ({ isTest = false, band, body }) => {
    strip.replaceChildren(...[testStrip(isTest)].filter(Boolean));
    bandBody.replaceChildren(...band.filter(Boolean));
    page.replaceChildren(...body.filter(Boolean));
  };
  const heading = (text) => el('h1', { className: 'page-title', text, attrs: { tabindex: '-1' } });
  const kicker = (text) => el('p', { className: 'reg-kicker', text });

  frame({ band: [], body: [el('p', { text: 'Loading the form…', attrs: { role: 'status' } })] });

  let info;
  try {
    info = await loadRegistrationForm(client, orgSlug, eventId);
  } catch {
    frame({
      band: [heading('Registration')],
      body: [
        el('p', {
          className: 'screen-feedback',
          text: 'We could not load this form. Check your connection and refresh.',
          attrs: { role: 'alert' },
        }),
      ],
    });
    return { unmount() {} };
  }
  if (signal?.aborted) return { unmount() {} };
  const spec = info ? specFor?.(info.format) : null;
  if (!info || !spec) {
    frame({
      band: [heading('Registration')],
      body: [
        el('p', {
          text: 'This registration form could not be found. Check the link you were given.',
        }),
      ],
    });
    return { unmount() {} };
  }
  // The organiser's info page, when there is one.
  const infoLink = () =>
    info.info_page
      ? el('p', {}, [
          el('a', {
            className: 'reg-info-link',
            text: 'Venue, times and rules',
            attrs: { href: `#/info/${orgSlug}/${eventId}` },
          }),
        ])
      : null;
  if (info.closed_reason) {
    frame({
      isTest: info.is_test,
      band: [
        kicker(info.org_name),
        heading(info.event_name),
        info.closed_reason === 'full' ? buildPlacesBar(info.place_limit, info.taken) : null,
        infoLink(),
      ],
      body: [
        el('p', { text: CLOSED_WORDS[info.closed_reason] ?? 'Registration is not available.' }),
      ],
    });
    return { unmount() {} };
  }
  if (!siteKey) {
    frame({
      isTest: info.is_test,
      band: [kicker(info.org_name), heading(info.event_name)],
      body: [el('p', { text: 'Registration is not available right now. Please try again later.' })],
    });
    return { unmount() {} };
  }

  // ---- the form ----
  const draft = { contact: { country: HOME_COUNTRY }, members: [], consent: false };
  if (spec.members) draft.members = Array.from({ length: spec.members.count }, () => ({}));
  const errorNodes = new Map(); // path -> <p>
  const countries = countryOptions('en');

  function control(path, field, read, write) {
    const id = `reg-${path.replace(/\./g, '-')}`;
    let input;
    if (field.type === 'country') {
      input = el('select', { className: 'field-input', id });
      input.append(
        ...countries.map((c) => el('option', { text: c.name, attrs: { value: c.iso } })),
      );
      input.value = read() || HOME_COUNTRY;
    } else {
      const attrs = {};
      let type = 'text';
      if (field.type === 'email') {
        type = 'email';
        attrs.autocomplete = 'email';
        attrs.inputmode = 'email';
      } else if (field.type === 'phone') {
        type = 'tel';
        attrs.autocomplete = 'tel';
        attrs.placeholder = '+673 712 3456';
      } else if (field.type === 'dob') {
        type = 'date';
        attrs.max = latestAdultBirthDate();
        attrs.min = '1900-01-01';
        attrs.autocomplete = 'bday';
      } else if (field.key === 'name') attrs.autocomplete = 'name';
      if (field.max) attrs.maxlength = String(field.max);
      input = el('input', { className: 'field-input', id, attrs: { type, ...attrs } });
      input.value = read() ?? '';
    }
    // Not a live region: the first invalid box takes focus and reads this through aria-describedby, and the summary
    // line under the form is the one announcement (a row of alerts at once reads as noise).
    const err = el('p', { className: 'reg-error', id: `${id}-err` });
    errorNodes.set(path, err);
    input.setAttribute('aria-describedby', err.id);
    input.addEventListener('input', () => {
      write(input.value);
      setFeedback(err, '');
      input.removeAttribute('aria-invalid');
    });
    input.addEventListener('change', () => write(input.value));
    const label = el('label', {
      className: 'form-field-label',
      text: field.required ? field.label : `${field.label} (optional)`,
      attrs: { for: id },
    });
    const hint =
      field.type === 'phone'
        ? el('p', {
            className: 'form-field-hint',
            text: 'Start with the country code, for example +673.',
          })
        : field.type === 'dob'
          ? el('p', { className: 'form-field-hint', text: `You must be ${MIN_AGE} or older.` })
          : null;
    return el('div', { className: 'form-field' }, [label, input, hint, err].filter(Boolean));
  }

  const body = [];
  for (const f of spec.contact) {
    body.push(
      control(
        `contact.${f.key}`,
        f,
        () => draft.contact[f.key],
        (v) => (draft.contact[f.key] = v),
      ),
    );
  }
  if (spec.members) {
    draft.members.forEach((m, i) => {
      const group = el('fieldset', { className: 'card reg-member' }, [
        el('legend', { text: `${spec.members.label} ${i + 1}` }),
        ...spec.members.fields.map((f) =>
          control(
            `members.${i}.${f.key}`,
            f,
            () => m[f.key],
            (v) => (m[f.key] = v),
          ),
        ),
      ]);
      body.push(group);
    });
  }

  const consent = el('input', {
    id: 'reg-consent',
    attrs: { type: 'checkbox', 'aria-describedby': 'reg-consent-err' },
  });
  const consentError = el('p', { className: 'reg-error', id: 'reg-consent-err' });
  errorNodes.set('consent', consentError);
  consent.addEventListener('change', () => {
    draft.consent = consent.checked;
    setFeedback(consentError, '');
  });
  const consentText = spec.members
    ? `I confirm all ${spec.members.count} competitors are ${MIN_AGE} or older, and I agree these details go to the organiser for this event only. Seduh Score shares nothing with third parties.`
    : `I am ${MIN_AGE} or older, and I agree my details go to the organiser for this event only. Seduh Score shares nothing with third parties.`;
  body.push(
    el('label', { className: 'reg-consent', attrs: { for: 'reg-consent' } }, [
      consent,
      el('span', { text: consentText }),
    ]),
    consentError,
  );

  // Optional: the Seduh ID link by email once results are published (an organiser sends it with the event's claim link).
  const invite = el('input', { id: 'reg-claim-invite', attrs: { type: 'checkbox' } });
  invite.addEventListener('change', () => {
    draft.claimInvite = invite.checked;
  });
  // Not offered for BTC: its results are not in the Seduh ID record yet, so a team member could never find their name.
  if (info.format !== 'btc')
    body.push(
      el('label', { className: 'reg-consent', attrs: { for: 'reg-claim-invite' } }, [
        invite,
        el('span', { text: CLAIM_INVITE_LABEL }),
      ]),
    );

  // The honeypot: a box people never see. A bot that fills it is refused by the database.
  const honeypot = el('input', {
    className: 'reg-hp',
    attrs: {
      type: 'text',
      name: 'website',
      tabindex: '-1',
      autocomplete: 'off',
      'aria-hidden': 'true',
    },
  });
  const challenge = el('div', { className: 'reg-challenge' });
  // Two persistent regions: progress ("Registering…") is polite, a problem is an alert.
  const feedback = el('p', { className: 'screen-feedback', attrs: { role: 'status' } });
  const problem = el('p', { className: 'screen-feedback', attrs: { role: 'alert' } });
  const say = (message, tone) => {
    setFeedback(tone === 'error' ? feedback : problem, '');
    setFeedback(tone === 'error' ? problem : feedback, message, tone);
  };
  const submit = el('button', {
    className: 'btn btn-primary btn-lg',
    text: spec.members ? 'Register team' : 'Register',
    attrs: { type: 'submit' },
  });
  let busy = false;

  const form = el('form', { attrs: { novalidate: 'novalidate' } }, [
    ...body,
    honeypot,
    challenge,
    feedback,
    problem,
    submit,
  ]);

  const fee = info.fee ?? { mode: 'none' };
  const feeBox =
    fee.mode === 'none'
      ? null
      : el(
          'div',
          { className: 'reg-fee' },
          [
            el('p', {}, [
              el('strong', { text: 'Fee: ' }),
              document.createTextNode(
                fee.mode === 'deadline' && fee.deadline_hours
                  ? `the organiser collects it themselves. Pay within ${fee.deadline_hours} hours of registering, quoting your reference number${fee.auto_release ? ', or your place is released' : ', or your place may be released'}. `
                  : 'the organiser collects it themselves. Quote your reference number when you pay. ',
              ),
              document.createTextNode('Seduh Score takes no payment.'),
            ]),
            fee.note ? el('p', { text: fee.note }) : null,
          ].filter(Boolean),
        );

  // The entry line: the name being typed appears on the band as it will stand on the entry list. An echo of the first
  // box, so it is hidden from assistive tech.
  const entryField = spec.contact[0];
  const entryName = () => (draft.contact[entryField.key] ?? '').trim();
  const entryText = el('span', { className: 'reg-entry-text' });
  const entry = el('p', { className: 'reg-entry', attrs: { 'aria-hidden': 'true' } }, [entryText]);
  const paintEntry = () => {
    const typed = entryName();
    entryText.textContent = typed || `${entryField.label} goes here`;
    entry.classList.toggle('is-waiting', !typed);
  };
  paintEntry();
  form.addEventListener('input', paintEntry);

  frame({
    isTest: info.is_test,
    band: [
      el(
        'div',
        {},
        [
          kicker(info.org_name),
          heading(`Register for ${info.event_name}`),
          buildPlacesBar(info.place_limit, info.taken),
          info.closes_at
            ? el('p', { className: 'reg-closes', text: `Closes ${formatWhen(info.closes_at)}.` })
            : null,
          infoLink(),
        ].filter(Boolean),
      ),
      entry,
    ],
    body: [feeBox, form],
  });

  const CHALLENGE_FAILED =
    'We could not load the check that you are a person. Refresh the page and try again.';
  function failChallenge() {
    token = '';
    challengeFailed = true;
    challenge.textContent = CHALLENGE_FAILED;
    say(CHALLENGE_FAILED, 'error');
  }

  // The Turnstile challenge: injected in tests, the real script otherwise.
  (async () => {
    try {
      const api = turnstile ?? (await loadTurnstileScript());
      if (!alive || !api) return;
      widgetId = api.render(challenge, {
        sitekey: siteKey,
        callback: (t) => (token = t),
        'expired-callback': () => (token = ''),
        // A transient widget error: Cloudflare retries itself, so only drop the token.
        'error-callback': () => (token = ''),
      });
    } catch {
      failChallenge();
    }
  })();

  function removeWidget() {
    if (widgetId === null) return;
    try {
      (turnstile ?? window.turnstile)?.remove?.(widgetId);
    } catch {
      /* the widget is already gone */
    }
    widgetId = null;
  }

  function showErrors(errors) {
    for (const node of errorNodes.values()) setFeedback(node, '');
    for (const e of errors) {
      const node = errorNodes.get(e.path);
      if (node) setFeedback(node, e.message);
      const input = page.querySelector(`#reg-${e.path.replace(/\./g, '-')}`);
      input?.setAttribute('aria-invalid', 'true');
    }
    const first = errors[0] && page.querySelector(`#reg-${errors[0].path.replace(/\./g, '-')}`);
    (first ?? (errors[0]?.path === 'consent' ? consent : null))?.focus();
  }

  function thanks(registration, emailState) {
    const seduhIdLine = el('p', {
      className: 'form-field-hint',
      id: 'reg-seduh-id',
      text: SEDUH_ID_THANKS,
    });
    let emailLine = el('p', {
      text:
        emailState === 'sent'
          ? 'We have emailed your reference number to you. Keep it.'
          : 'We could not send the email yet. Your reference number is at the top of this page; you can ask for it again below.',
    });
    const band = [
      el('div', {}, [
        el('h1', {
          className: 'reg-done-title',
          text: `Thank you for registering for ${registration.event_name}`,
          attrs: { tabindex: '-1' },
        }),
        el('p', { className: 'reg-ref-label', text: 'Your reference number' }),
        el('p', { className: 'reg-ref-code', text: registration.reference }),
      ]),
      entry,
    ];
    const children = [el('h2', { text: 'What happens now' }), emailLine, seduhIdLine];
    const f = registration.fee;
    if (f && f.mode !== 'none') {
      children.push(
        el('p', {
          text:
            f.mode === 'deadline' && f.due_at
              ? `If there is a fee, pay the organiser directly by ${formatWhen(f.due_at)}, quoting this number, or your place may be released.`
              : 'If there is a fee, pay the organiser directly and quote this number.',
        }),
      );
      if (f.note) children.push(el('p', { text: f.note }));
    }
    children.push(
      el('p', {
        className: 'form-field-hint',
        text: 'Seduh Score does not take payments or hold money.',
      }),
    );
    if (emailState !== 'sent') {
      const again = el('button', {
        className: 'btn btn-outline',
        text: 'Send the email again',
        attrs: { type: 'button' },
      });
      const note = el('p', { attrs: { role: 'status' } });
      again.addEventListener('click', async () => {
        if (again.getAttribute('aria-busy') === 'true') return;
        setBusyDisabled(again, true);
        note.textContent = 'Sending…';
        const ok = await requestConfirmationAgain(
          client,
          registration.registration_id,
          registration.reference,
        );
        note.textContent = ok
          ? 'Sent. Check your inbox and spam.'
          : 'Not sent. Wait a minute and try again, or ask the organiser.';
        // aria-disabled, never `disabled`: the button keeps keyboard focus. Sent: it stays off; not sent: try again.
        if (!ok) setBusyDisabled(again, false);
      });
      children.push(again, note);
    }
    // One column of reading, not the form's two.
    frame({
      isTest: registration.is_test,
      band,
      body: [el('div', { className: 'reg-next' }, children)],
    });
    bandBody.querySelector('h1').focus({ preventScroll: true });
    // The whole band, Test strip included, not just the focused heading: they pressed Register far down the page.
    root.scrollIntoView?.();
    sweepArches(arches);
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    const { ok, errors } = validateRegistration(spec, draft);
    if (!ok) {
      showErrors(errors);
      say('Please fix the boxes marked above.', 'error');
      return;
    }
    if (challengeFailed) {
      say(CHALLENGE_FAILED, 'error');
      return;
    }
    if (!token) {
      say('Please complete the check that you are a person, then press Register again.', 'error');
      return;
    }
    const payload = buildSubmission(spec, draft, {
      orgSlug,
      eventId,
      website: honeypot.value,
      token,
    });
    if (!payload) {
      showErrors([{ path: 'contact.phone', message: 'That phone number could not be read.' }]);
      return;
    }
    busy = true;
    submit.setAttribute('aria-disabled', 'true');
    say('Registering…');
    const result = await submitRegistration(client, payload);
    busy = false;
    submit.removeAttribute('aria-disabled');
    if (!alive) return;
    if (result.ok) {
      removeWidget();
      thanks(result.registration, result.email);
      return;
    }
    // a Turnstile token works once: ask for a fresh one after any refusal
    token = '';
    try {
      (turnstile ?? window.turnstile)?.reset?.(widgetId);
    } catch {
      /* the widget is already gone */
    }
    say(result.message ?? describeRegistrationHint(result.hint), 'error');
    if (result.field && errorNodes.has(result.field)) {
      setFeedback(errorNodes.get(result.field), result.message);
    }
  });

  return {
    unmount() {
      alive = false;
      removeWidget();
    },
  };
}
