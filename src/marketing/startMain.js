import { createClient } from '@supabase/supabase-js';
import { sweepArches } from '../core/arches.js';
import { el } from '../core/dom.js';
import { invokeEdgeFunction } from '../core/edgeFunction.js';
import { getTurnstileSiteKey } from '../core/config.js';
import { loadTurnstileScript } from '../core/turnstile.js';
import { buildPageBand } from './pageBand.js';
import { buildPublicFooter } from './publicFooter.js';

const form = el('form', { className: 'claim-card', attrs: { method: 'post' } });
const band = buildPageBand({
  title: 'Request access',
  intro: 'Start on Community. We will reply within 2 working days.',
});
// The organisation's name writes itself onto the band as it is typed. Hidden from assistive tech: the field says it.
const bandName = el('p', { className: 'start-name', attrs: { 'aria-hidden': 'true' } });
function showName(name) {
  bandName.textContent = name.trim() || 'Your organisation';
  bandName.classList.toggle('is-waiting', !name.trim());
}
document
  .querySelector('#app')
  .append(
    el('div', { className: 'site-page' }, [
      band,
      el('main', { className: 'claim-body site-wrap' }, [form]),
      buildPublicFooter({ companionHref: '/pricing/', companionText: 'Compare plans →' }),
    ]),
  );
const sitekey = getTurnstileSiteKey();
if (!sitekey || !import.meta.env.VITE_SUPABASE_URL || !import.meta.env.VITE_SUPABASE_ANON_KEY) {
  form.textContent = 'Requests are unavailable right now. Please try again later.';
} else {
  const client = createClient(
    import.meta.env.VITE_SUPABASE_URL,
    import.meta.env.VITE_SUPABASE_ANON_KEY,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
  );
  mount(client);
}
function mount(client) {
  const call = (body) => invokeEdgeFunction(client, 'org-signup', body, { timeoutMs: 25000 });
  function field(name, label, attrs = {}, choices) {
    const control = el(
      choices ? 'select' : 'input',
      { className: 'claim-input', attrs: { name, required: '', maxlength: 80, ...attrs } },
      choices?.map((text) => el('option', { text })),
    );
    form.append(el('label', { className: 'claim-field claim-label', text: label }, [control]));
    return control;
  }
  const orgName = field('org_name', 'Organisation name');
  orgName.addEventListener('input', () => showName(orgName.value));
  showName('');
  band.querySelector('.site-band-head').append(bandName);
  field('display_name', 'Name to show publicly');
  const slug = field('slug', 'Wanted web address (slug)', {
    maxlength: 40,
    minlength: 3,
    pattern: '[a-z0-9]+(-[a-z0-9]+)*',
  });
  const availability = el('p', { attrs: { role: 'status' } });
  form.append(
    el('p', {
      className: 'claim-hint',
      text: 'Use lowercase letters, digits and single hyphens. This address can never be changed. It appears in printed and QR links.',
    }),
    availability,
  );
  let timer;
  slug.oninput = () => {
    clearTimeout(timer);
    availability.textContent = '';
    if (!slug.validity.valid) return;
    const value = slug.value;
    timer = setTimeout(async () => {
      const { data } = await call({ action: 'slug', slug: value });
      if (value === slug.value)
        availability.textContent = data?.available
          ? 'Available'
          : data
            ? 'Choose another address.'
            : 'Unable to check right now.';
    }, 400);
  };
  field('contact_name', 'Your name');
  const email = field('email', 'Owner email', { type: 'email', maxlength: 254 });
  field('country', 'Country');
  const formats = el('fieldset', { className: 'start-formats' }, [
    el('legend', { text: 'What do you run?' }),
  ]);
  for (const value of ['Cup Taster', 'BTC', 'Throwdown', 'Liga Seduh', 'Not sure']) {
    formats.append(
      el('label', { className: 'claim-link' }, [
        el('input', { attrs: { type: 'checkbox', name: 'formats', value } }),
        document.createTextNode(value),
      ]),
      el('br'),
    );
  }
  form.append(formats);
  field('events', 'Expected events per year', { type: 'number', min: 0, max: 999999999 });
  field('size', 'Expected size band', { placeholder: 'e.g. 10–20 people' });
  field('plan', 'Plan interest (no purchase)', {}, ['Community', 'Per-event', 'Annual']);
  field('message', 'Message (optional)', { maxlength: 1500 }).required = false;
  form.append(
    el('label', { className: 'start-consent' }, [
      el('input', { attrs: { name: 'consent', type: 'checkbox', required: '' } }),
      document.createTextNode(' I am 18 or older and agree to the '),
      el('a', {
        className: 'claim-link',
        text: 'terms',
        attrs: { href: '/terms/', target: '_blank', rel: 'noopener' },
      }),
    ]),
  );
  const widget = el('div');
  const status = el('p', { attrs: { role: 'status' } });
  const send = el('button', {
    attrs: { type: 'button' },
    className: 'action action-primary',
    text: 'Email me a code',
  });
  send.disabled = true;
  form.append(widget, send);
  const code = field('code', 'Six-digit email code', {
    pattern: '[0-9]{6}',
    inputmode: 'numeric',
    maxlength: 6,
    autocomplete: 'one-time-code',
  });
  code.disabled = true;
  const submit = el('button', { className: 'action action-primary', text: 'Submit request' });
  submit.disabled = true;
  form.append(submit, status);
  let token,
    api,
    id,
    busy = false;
  function updateButtons() {
    send.disabled = busy || !token;
    submit.disabled = send.disabled || code.disabled;
  }
  loadTurnstileScript()
    .then((t) => {
      api = t;
      id = t.render(widget, {
        sitekey,
        size: 'compact',
        callback: (value) => {
          token = value;
          updateButtons();
        },
        'expired-callback': () => {
          token = null;
          updateButtons();
        },
      });
    })
    .catch(() => {
      status.textContent = 'The verification check failed to load. Refresh to try again.';
    });
  email.oninput = () => {
    submit.disabled = code.disabled = true;
    code.value = '';
  };
  send.onclick = () => {
    if (email.reportValidity()) sendRequest(true);
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    if (!code.disabled) sendRequest(false);
  };
  async function sendRequest(sending) {
    if (busy || !token) return;
    const fields = new FormData(form);
    const selected = fields.getAll('formats');
    if (!sending && !selected.length) {
      status.textContent = 'Choose what you run.';
      return;
    }
    const address = email.value;
    busy = send.disabled = submit.disabled = true;
    const { data, error } = await call(
      sending
        ? { action: 'code', email: address, token }
        : {
            ...Object.fromEntries(fields),
            formats: selected,
            consent: fields.has('consent'),
            action: 'submit',
            token,
          },
    );
    busy = false;
    token = null;
    if (sending || error || !data?.ok) api?.reset(id);
    if (error || !data?.ok) {
      status.textContent =
        {
          code_invalid: 'Check the code or ask for another.',
          slug_taken: 'Choose another address.',
          slug_reserved: 'This address is reserved.',
          email_taken: 'This email can’t take a new organisation. Sign in, or use another email.',
          request_exists: 'You already have a pending request.',
          rate_limited: 'Too many attempts. Please wait 10 minutes.',
          turnstile_failed: 'Complete the verification again.',
        }[error?.hint] ?? 'Could not confirm. Check your email before trying again.';
    } else if (sending) {
      if (email.value === address) {
        send.textContent = 'Resend code';
        code.disabled = false;
        code.focus();
        status.textContent = 'Check your email. Your code expires in 10 minutes.';
      }
    } else {
      const done = el('h2', {
        className: 'site-heading',
        text:
          'Request received. We will reply within 2 working days.' +
          (data.sent ? '' : ' Your confirmation email could not be sent.'),
        attrs: { tabindex: -1 },
      });
      form.replaceChildren(done);
      sweepArches(band.querySelector('.arches'));
      done.focus();
    }
    updateButtons();
  }
}
