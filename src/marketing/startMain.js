import { createClient } from '@supabase/supabase-js';
import { sweepArches } from '../core/arches.js';
import { el } from '../core/dom.js';
import { invokeEdgeFunction } from '../core/edgeFunction.js';
import { getTurnstileSiteKey } from '../core/config.js';
import { getSupabase } from '../core/supabaseClient.js';
import { finish, nextPath, suggestSlug, MESSAGES } from './startFlow.js';
import { loadTurnstileScript } from '../core/turnstile.js';
import { buildPageBand } from './pageBand.js';
import { buildPublicFooter } from './publicFooter.js';

const form = el('form', { className: 'claim-card', attrs: { method: 'post' } });
const band = buildPageBand({
  title: 'Start hosting',
  intro: 'Free Community plan. Confirm your email and you are in.',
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
  const from = new URLSearchParams(location.search).get('from');
  function field(name, label, attrs = {}) {
    const control = el('input', {
      className: 'claim-input',
      attrs: { name, required: '', maxlength: 80, ...attrs },
    });
    form.append(el('label', { className: 'claim-field claim-label', text: label }, [control]));
    return control;
  }
  const email = field('email', 'Email', { type: 'email', maxlength: 254, autocomplete: 'email' });
  const widget = el('div');
  const status = el('p', { attrs: { role: 'status', tabindex: -1 } });
  const send = el('button', {
    attrs: { type: 'button' },
    className: 'action action-primary',
    text: 'Email me a code',
  });
  send.setAttribute('aria-disabled', 'true');
  form.append(widget, send);
  const code = field('code', 'Six-digit code from your email', {
    pattern: '[0-9]{6}',
    inputmode: 'numeric',
    maxlength: 6,
    autocomplete: 'one-time-code',
  });
  const orgName = field('org_name', 'Name of your organisation');
  orgName.addEventListener('input', () => showName(orgName.value));
  showName('');
  band.querySelector('.site-band-head').append(bandName);
  const slug = field('slug', 'Web address', {
    maxlength: 40,
    minlength: 3,
    pattern: '[a-z0-9]+(-[a-z0-9]+)*',
  });
  const availability = el('p', { attrs: { role: 'status' } });
  form.append(
    el('p', {
      className: 'claim-hint',
      text: 'Suggested from your name. This address can never be changed. It appears in printed and QR links.',
    }),
    availability,
  );
  let slugEdited = false;
  let timer;
  function checkSlug() {
    clearTimeout(timer);
    availability.textContent = '';
    if (!slug.validity.valid || !slug.value) return;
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
  }
  slug.addEventListener('input', () => {
    slugEdited = true;
    checkSlug();
  });
  orgName.addEventListener('input', () => {
    if (slugEdited) return;
    slug.value = suggestSlug(orgName.value);
    checkSlug();
  });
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
  const submit = el('button', {
    className: 'action action-primary',
    text: 'Create my organisation',
  });
  form.append(submit, status);
  let token,
    api,
    id,
    busy = false,
    codeSent = false;
  for (const node of [code, orgName, slug]) node.closest('label').hidden = true;
  form.querySelectorAll('.claim-hint, .start-consent').forEach((node) => (node.hidden = true));
  availability.hidden = true;
  submit.hidden = true;
  function reveal() {
    for (const node of [code, orgName, slug]) node.closest('label').hidden = false;
    form.querySelectorAll('.claim-hint, .start-consent').forEach((node) => (node.hidden = false));
    availability.hidden = false;
    submit.hidden = false;
  }
  // aria-disabled, never native disabled: a native-disabled button that has focus drops focus to the page.
  function updateButtons() {
    send.setAttribute('aria-disabled', String(busy || !token));
    send.toggleAttribute('aria-busy', busy);
    submit.setAttribute('aria-disabled', String(busy || !token || !codeSent));
    submit.toggleAttribute('aria-busy', busy);
  }
  function ready() {
    if (busy) return false;
    if (!token) {
      status.textContent = 'Complete the verification check first.';
      return false;
    }
    return true;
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
    codeSent = false;
    code.value = '';
    updateButtons();
  };
  send.onclick = () => {
    if (ready() && email.reportValidity()) sendRequest(true);
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    if (!codeSent) send.onclick();
    else if (ready()) sendRequest(false);
  };
  async function sendRequest(sending) {
    const fields = new FormData(form);
    const address = email.value;
    busy = true;
    updateButtons();
    const { data, error } = await call(
      sending
        ? { action: 'code', email: address, token }
        : {
            action: 'instant',
            email: address,
            code: fields.get('code'),
            org_name: fields.get('org_name'),
            slug: fields.get('slug'),
            consent: fields.has('consent'),
            token,
          },
    );
    busy = false;
    token = null;
    if (sending || error || !data?.ok) api?.reset(id);
    if (error || !data?.ok) {
      status.textContent =
        MESSAGES[error?.hint] ?? 'Could not confirm. Check your email before trying again.';
    } else if (sending) {
      if (email.value === address) {
        codeSent = true;
        send.textContent = 'Resend code';
        reveal();
        code.focus();
        status.textContent = 'Check your email. Your code expires in 10 minutes.';
      }
    } else {
      const result = await finish(getSupabase(), data, from);
      if (result.kind === 'signedIn') {
        status.textContent = 'You are in. Opening your console…';
        location.assign(result.path);
        return;
      }
      const message =
        result.kind === 'ready'
          ? 'Your organisation is ready. Open the console and choose "Email me a code" to sign in.'
          : 'Thank you. We will review your request and reply within 2 working days.' +
            (result.sent ? '' : ' Your confirmation email could not be sent.');
      const done = el('h2', {
        className: 'site-heading',
        text: message,
        attrs: { tabindex: -1 },
      });
      form.replaceChildren(done);
      if (result.kind === 'ready')
        form.append(
          el('a', {
            className: 'action action-primary',
            text: 'Open the console',
            attrs: { href: nextPath(from) },
          }),
        );
      sweepArches(band.querySelector('.arches'));
      done.focus();
    }
    updateButtons();
  }
}
