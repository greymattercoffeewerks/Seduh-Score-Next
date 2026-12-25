// The open "send your results" page: no account. Sender details, the event and placings (the same entry screen as the signed-in
// form, with its CSV import), then a bot check and an emailed 6-digit code, then Send. Talks only to the results-submit Edge Function
// through `call`; nothing is public until the owner approves it.
import { el } from '../../../core/dom.js';
import { renderResultsOnlyEntry } from '../entryScreen.js';
import { submitErrorWords } from '../words.js';
import { cleanText } from '../placings.js';

const text = (tag, value, className) => el(tag, { text: value, className });
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

function input(id, label, attrs = {}) {
  const control = el('input', {
    className: 'field-input tap-target',
    attrs: { id, name: id, maxlength: 120, ...attrs },
  });
  const hint = attrs.hint;
  return {
    control,
    element: el('div', { className: 'form-field' }, [
      el('label', { className: 'form-field-label', text: label, attrs: { for: id } }),
      control,
      ...(hint ? [text('small', hint)] : []),
    ]),
  };
}

// call(body) -> { data, error } like invokeEdgeFunction. turnstile: { render(node, options) -> id, reset(id) } (injected in tests).
export function mountResultsSubmit(root, { call, siteKey, turnstile }) {
  if (!siteKey) {
    root.replaceChildren(
      text('p', 'Sending results is unavailable right now. Please try again later.'),
    );
    return;
  }
  const sender = input('sender_name', 'Your name', { required: '', maxlength: 80 });
  const email = input('email', 'Your email', {
    type: 'email',
    required: '',
    maxlength: 254,
    autocomplete: 'email',
    hint: 'We send a code here. We never publish it.',
  });
  const organiser = input('organiser_name', 'Who organised the competition?', {
    required: '',
    hint: 'The group or company named on the results page.',
  });
  const proof = input('proof_url', 'Link to the event (optional)', {
    type: 'url',
    maxlength: 300,
    placeholder: 'https://',
    hint: 'A poster, page or post. It helps us approve faster.',
  });
  const top = el('section', { className: 'ro-section card' }, [
    text('h2', 'About you'),
    sender.element,
    email.element,
    organiser.element,
    proof.element,
  ]);

  // the code step: bot check, then "Email me a code", then the six digits
  const widget = el('div');
  const status = el('p', { className: 'form-field-hint', attrs: { role: 'status' } });
  const sendCode = el('button', {
    className: 'btn btn-outline tap-target',
    text: 'Email me a code',
    attrs: { type: 'button' },
  });
  const code = input('code', 'Six-digit code', {
    inputmode: 'numeric',
    pattern: '[0-9]{6}',
    maxlength: 6,
    autocomplete: 'one-time-code',
  });
  code.control.disabled = true;
  const beforeConsent = el('section', { className: 'ro-section card' }, [
    text('h2', 'Confirm it is you'),
    widget,
    sendCode,
    code.element,
    status,
  ]);

  let token = null;
  let widgetId = null;
  let api = turnstile ?? null;
  let host;
  let busy = false;
  const tick = () => host?.refresh();
  const freshToken = () => {
    token = null;
    api?.reset?.(widgetId);
    tick();
  };
  const emailOk = () => EMAIL.test(email.control.value.trim());
  const syncSendCode = () => {
    sendCode.disabled = busy || !token || !emailOk();
  };
  syncSendCode();
  email.control.addEventListener('input', () => {
    code.control.disabled = true;
    code.control.value = '';
    syncSendCode();
  });

  sendCode.onclick = async () => {
    if (sendCode.disabled) return;
    busy = true;
    syncSendCode();
    status.textContent = 'Sending the code…';
    const { data, error } = await call({
      action: 'code',
      email: email.control.value.trim(),
      token,
    });
    busy = false;
    freshToken();
    if (error || !data?.ok) {
      status.textContent = submitErrorWords(error?.hint ?? error?.payload?.hint, error?.code);
    } else {
      code.control.disabled = false;
      code.control.focus();
      status.textContent = 'Check your email. The code works for 10 minutes.';
    }
    syncSendCode();
  };

  const extra = {
    title: 'Send in your results',
    lede: 'Free, no account. We check every submission by hand before anything is public, and label it Organiser-reported.',
    top,
    beforeConsent,
    credit: () =>
      organiser.control.value.trim() ? 'Organised by ' + cleanText(organiser.control.value) : '',
    ready: () =>
      Boolean(
        sender.control.value.trim() &&
        organiser.control.value.trim() &&
        emailOk() &&
        /^\d{6}$/.test(code.control.value.trim()) &&
        token,
      ),
  };

  host = renderResultsOnlyEntry(root, {
    orgName: '',
    extra,
    now: () => new Date().toISOString(),
    submit: async (event, placings, consent) => {
      const { data, error } = await call({
        action: 'submit',
        email: email.control.value.trim(),
        code: code.control.value.trim(),
        token,
        sender_name: sender.control.value.trim(),
        organiser_name: organiser.control.value.trim(),
        proof_url: proof.control.value.trim() || null,
        consent,
        event: {
          name: event.name,
          event_date: event.event_date || null,
          venue: event.venue || null,
          city: event.city || null,
          competition_name: event.competition_name || null,
        },
        placings,
      });
      freshToken();
      if (error || !data?.ok) {
        const hint = error?.hint ?? error?.payload?.hint;
        return { error: { hint, code: error?.code } };
      }
      return { status: 'submitted', sent: data.sent };
    },
    onSubmitted: (response) => {
      const heading = el('h1', { text: 'Thank you. We will check it.', attrs: { tabindex: '-1' } });
      root.replaceChildren(
        el('div', { className: 'ro-entry ro-stack' }, [
          text('p', 'Seduh Score', 'ro-source'),
          heading,
          text(
            'p',
            'Your results are with us. We review each submission by hand, usually within 2 working days. Nothing is public yet, and we will email you when we decide.' +
              (response.sent === false ? ' The receipt email could not be sent.' : ''),
          ),
          el('a', {
            className: 'btn btn-outline tap-target',
            text: 'Back to results',
            attrs: { href: '/results/' },
          }),
        ]),
      );
      heading.focus();
    },
  });

  // the bot check: injected in tests, the real script otherwise
  (async () => {
    try {
      api = api ?? (await (await import('../../../core/turnstile.js')).loadTurnstileScript());
      widgetId = api.render(widget, {
        sitekey: siteKey,
        size: 'compact',
        callback: (value) => {
          token = value;
          syncSendCode();
          tick();
        },
        'expired-callback': () => {
          token = null;
          syncSendCode();
          tick();
        },
      });
    } catch {
      status.textContent = 'The verification check failed to load. Refresh to try again.';
    }
  })();
  form(root).addEventListener('input', syncSendCode);
}
const form = (root) => root.querySelector('form');
