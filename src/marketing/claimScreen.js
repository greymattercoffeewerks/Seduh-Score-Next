// The claim page (T-ID2.B3b): /id/claim/#<token>. A person an organiser has on their roster opens the link, proves an email
// with a 6-digit code, chooses a handle, says they are 18 or over, and claims their Seduh ID.
//
//   welcome -> email -> code -> handle (with the 18+ box and the claim button) -> done
//
// The calls are behind `api` (claimApi.js) so tests drive every step with a fake. The page decides nothing: the database
// refuses or allows, and every refusal arrives as a hint that claimFlow.js turns into words. Text goes in through
// textContent only (el()). The token is held in memory only; claimMain.js has already taken it out of the address bar.
//
// Accessibility: one h1 per step that takes focus when the step appears; errors and the handle check go to PERSISTENT live
// regions (never display:none), so a screen reader hears them without the form being rebuilt; every control is 44px or more.
import { el } from '../core/dom.js';
import { countryOptions, HOME_COUNTRY } from '../core/country.js';
import { getTurnstileSiteKey } from '../core/config.js';
import { loadTurnstileScript } from '../core/turnstile.js';
import { buildPublicFooter } from './publicFooter.js';
import { setBandHead, themedPage } from './idSurface.js';
import { buildBandHead } from './pageBand.js';
import { CONTACT_EMAIL } from './trustContent.js';
import {
  HANDLE_CHECK_TEXT,
  describeClaimHint,
  formatFoundingNumber,
  isEmailHint,
  isHandleShape,
  isTerminalHint,
  normaliseCode,
  normaliseEmail,
  normaliseHandle,
  stepLabel,
} from './claimFlow.js';

const HANDLE_CHECK_DELAY_MS = 400;
const SITE = 'seduhscore.com';

/** The teaser: a count only, said only when there is something to say (never "0 badges"). */
export function badgeIntro(count) {
  if (!Number.isInteger(count) || count < 1) return '';
  return ` You have unlocked ${count} ${count === 1 ? 'badge' : 'badges'}. They show on your page once you claim it.`;
}

export function mountClaimScreen(
  root,
  { api, token, mode = 'claim', checkDelayMs = HANDLE_CHECK_DELAY_MS, turnstile = null } = {},
) {
  // mode 'join' (/id/claim/#join): a person with no roster entry makes their own Seduh ID. Same steps; the email step also
  // runs the robot check, the handle step also asks for a name and a country, and the end calls join_seduh_id.
  const joining = mode === 'join';
  let challenge = null;
  let step = 'welcome';
  let email = '';
  let displayName = null;
  let badgeCount = 0;
  let checkTimer = null;
  let checkSeq = 0;
  let destroyed = false;

  const main = el('main', { attrs: { id: 'claim-main' } });
  const page = themedPage('claim-page', [
    main,
    buildPublicFooter({ companionHref: '/', companionText: 'Back to Seduh Score →' }),
  ]);
  root.replaceChildren(page);

  // ---- pieces ----

  function hero({ title, intro }) {
    const label = stepLabel(step);
    return buildBandHead({
      title,
      titleId: 'claim-title',
      intro,
      kicker: label ? `Seduh ID · ${label}` : 'Seduh ID',
      focusable: true,
    });
  }

  function body(children) {
    return el('section', { className: 'claim-body site-wrap' }, [
      el('div', { className: 'claim-card' }, children),
    ]);
  }

  // One persistent status line: errors are announced as alerts, the rest politely.
  function statusLine(id) {
    return el('p', {
      className: 'claim-feedback',
      attrs: { id, role: 'status' },
    });
  }
  function setStatus(node, message, tone) {
    node.textContent = message ?? '';
    if (tone) node.dataset.tone = tone;
    else delete node.dataset.tone;
  }

  function field({ id, label, input, hint, status }) {
    input.id = id;
    const described = [hint ? `${id}-hint` : null, status ? status.id : null].filter(Boolean);
    if (described.length) input.setAttribute('aria-describedby', described.join(' '));
    return el(
      'div',
      { className: 'claim-field' },
      [
        el('label', { className: 'claim-label', text: label, attrs: { for: id } }),
        hint ? el('p', { className: 'claim-hint', id: `${id}-hint`, text: hint }) : null,
        input,
        status ?? null,
      ].filter(Boolean),
    );
  }

  function button(text, { primary = false, onClick, id, type = 'button' }) {
    const b = el('button', {
      className: `action ${primary ? 'action-primary' : 'action-outline'} claim-button`,
      text,
      attrs: { type, ...(id ? { id } : {}) },
    });
    if (onClick) b.addEventListener('click', onClick);
    return b;
  }

  function busy(buttons, isBusy, text) {
    for (const b of buttons) {
      b.disabled = isBusy;
      if (isBusy) b.setAttribute('aria-busy', 'true');
      else b.removeAttribute('aria-busy');
    }
    if (text && buttons[0]) buttons[0].textContent = text;
  }

  // The first child is the step's heading (hero), which lives in the band; the rest is the page.
  function show([head, ...children], focus = '#claim-title') {
    if (destroyed) return;
    setBandHead(page, head);
    main.replaceChildren(...children);
    page.querySelector(focus)?.focus();
  }

  // ---- states that end the flow ----

  function showEnd({ title, message, hint }) {
    step = 'end';
    cancelCheck();
    show([
      hero({ title }),
      body(
        [
          el('p', {
            className: 'claim-message',
            text: message,
            attrs: { id: 'claim-end-message', role: 'status' },
          }),
          el('p', { className: 'claim-hint' }, [
            el('span', { text: 'If this does not look right, write to ' }),
            el('a', {
              className: 'claim-link',
              text: CONTACT_EMAIL,
              attrs: { href: `mailto:${CONTACT_EMAIL}` },
            }),
            el('span', { text: '.' }),
          ]),
          hint ? el('p', { className: 'claim-hint', text: hint }) : null,
        ].filter(Boolean),
      ),
    ]);
  }

  function showTerminal(hint) {
    showEnd({
      title: joining ? 'Sign-up is not available' : 'This link cannot be used',
      message: describeClaimHint(hint),
    });
  }

  // ---- 1. welcome ----

  function showWelcome() {
    step = 'welcome';
    if (joining) {
      showJoinWelcome();
      return;
    }
    show([
      hero({
        title: 'Claim your Seduh ID',
        intro:
          'An organiser sent you this link so you can claim the Seduh ID that goes with your competition results.',
      }),
      body([
        el('h2', { className: 'claim-h2', text: 'What claiming does' }),
        el('ul', { className: 'claim-list' }, [
          el('li', {
            text: `It gives you a public page at ${SITE}/id/your-handle, with your name, your country and the results already shown on public results pages. Your phone number and email address are never shown.`,
          }),
          el('li', {
            text: 'You choose the handle in that address. It can never be changed, by you or by us.',
          }),
          el('li', { text: 'You need to be 18 or over, and to be able to read an email.' }),
          el('li', {
            text: 'You get a founding number, an order of arrival that is never given to anyone else.',
          }),
        ]),
        el('p', { className: 'claim-hint' }, [
          el('span', {
            text: 'This link works once, for one person. If it is not meant for you, close this page. ',
          }),
          el('a', {
            className: 'claim-link',
            text: 'How we handle your data',
            attrs: { href: '/privacy/' },
          }),
          el('span', { text: '.' }),
        ]),
        el('div', { className: 'claim-actions' }, [
          button('Start', { primary: true, id: 'claim-start', onClick: () => showEmail() }),
        ]),
      ]),
    ]);
  }

  function showJoinWelcome() {
    show([
      hero({
        title: 'Start your Seduh ID',
        intro:
          'Keep your coffee competition record in one place, even if you have never competed on Seduh Score.',
      }),
      body([
        el('h2', { className: 'claim-h2', text: 'What it does' }),
        el('ul', { className: 'claim-list' }, [
          el('li', {
            text: `It gives you a public page at ${SITE}/id/your-handle with your name and country. Your email address is never shown.`,
          }),
          el('li', {
            text: 'Competitions you add yourself are labelled "Self-reported". Results from events run on Seduh Score are verified and can join your page later.',
          }),
          el('li', { text: 'You need to be 18 or over, and to be able to read an email.' }),
          el('li', {
            text: 'You choose the handle in your address. It can never be changed, by you or by us.',
          }),
        ]),
        el('p', { className: 'claim-hint' }, [
          el('a', {
            className: 'claim-link',
            text: 'How we handle your data',
            attrs: { href: '/privacy/' },
          }),
          el('span', { text: '.' }),
        ]),
        el('div', { className: 'claim-actions' }, [
          button('Start', { primary: true, id: 'claim-start', onClick: () => showEmail() }),
        ]),
      ]),
    ]);
  }

  // The robot check (Cloudflare Turnstile), only in join mode. A token works once, so every send needs a fresh one.
  function mountChallenge(box, statusNode, onChange) {
    const siteKey = getTurnstileSiteKey();
    challenge = null;
    if (!siteKey) {
      setStatus(statusNode, 'Sign-up is unavailable right now. Please try again later.', 'error');
      return;
    }
    (turnstile ? Promise.resolve(turnstile) : loadTurnstileScript())
      .then((t) => {
        if (destroyed || step !== 'email') return;
        let failed = false;
        t.render(box, {
          sitekey: siteKey,
          size: 'compact',
          callback: (value) => {
            challenge = value;
            // Cloudflare retries by itself: a later success takes our message back
            if (failed) setStatus(statusNode, '');
            failed = false;
            onChange();
          },
          'error-callback': () => {
            challenge = null;
            failed = true;
            setStatus(
              statusNode,
              'The robot check did not work. Wait a moment, or refresh the page to try again.',
              'error',
            );
            onChange();
          },
          'expired-callback': () => {
            challenge = null;
            onChange();
          },
        });
      })
      .catch(() => {
        setStatus(
          statusNode,
          'The robot check failed to load. Refresh the page to try again.',
          'error',
        );
      });
  }

  // ---- 2. email ----

  function showEmail(message) {
    step = 'email';
    const input = el('input', {
      className: 'claim-input',
      attrs: {
        type: 'email',
        name: 'email',
        autocomplete: 'email',
        inputmode: 'email',
        autocapitalize: 'none',
        spellcheck: 'false',
        maxlength: '254',
        required: '',
      },
    });
    input.value = email;
    const status = statusLine('claim-email-status');
    const submit = button('Send me a code', { primary: true, type: 'submit', id: 'claim-send' });
    const challengeBox = joining
      ? el('div', { className: 'claim-field', attrs: { id: 'claim-challenge' } })
      : null;
    const form = el(
      'form',
      { className: 'claim-form', attrs: { novalidate: '' } },
      [
        field({
          id: 'claim-email',
          label: 'Your email address',
          hint: 'We send a 6-digit code to this address, so you can sign in. We use it only for that, and it is never shown on your page.',
          input,
          status,
        }),
        challengeBox,
        el('div', { className: 'claim-actions' }, [submit]),
      ].filter(Boolean),
    );
    if (joining) {
      submit.disabled = true;
      step = 'email';
      mountChallenge(challengeBox, status, () => {
        submit.disabled = !challenge;
      });
    }
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const typed = normaliseEmail(input.value);
      if (!typed) {
        setStatus(status, describeClaimHint('bad_email'), 'error');
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        return;
      }
      input.removeAttribute('aria-invalid');
      setStatus(status, 'Sending the code…');
      busy([submit], true);
      const result = joining
        ? await api.sendJoinCode(typed, challenge)
        : await api.sendCode(token, typed);
      if (destroyed) return;
      if (result.ok) {
        email = typed;
        displayName = result.displayName ?? displayName;
        badgeCount = result.badgeCount ?? badgeCount;
        showCode();
        return;
      }
      if (isTerminalHint(result.hint)) {
        showTerminal(result.hint);
        return;
      }
      busy([submit], false);
      setStatus(status, describeClaimHint(result.hint), 'error');
      // a robot-check token is spent by every try: the person ticks a fresh one
      if (joining) showEmail(describeClaimHint(result.hint));
      else input.focus();
    });
    show([hero({ title: 'Your email address' }), body([form])], '#claim-title');
    if (message) setStatus(main.querySelector('#claim-email-status'), message, 'error');
  }

  // ---- 3. the code ----

  function showCode() {
    step = 'code';
    const input = el('input', {
      className: 'claim-input claim-input-code',
      attrs: {
        type: 'text',
        name: 'code',
        inputmode: 'numeric',
        autocomplete: 'one-time-code',
        maxlength: '12',
        spellcheck: 'false',
        required: '',
      },
    });
    const status = statusLine('claim-code-status');
    const confirm = button('Confirm the code', {
      primary: true,
      type: 'submit',
      id: 'claim-confirm',
    });
    const again = button('Send a new code', { id: 'claim-resend' });
    const change = button('Use a different email', { id: 'claim-change-email' });
    const form = el('form', { className: 'claim-form', attrs: { novalidate: '' } }, [
      field({
        id: 'claim-code',
        label: '6-digit code',
        hint: `We sent a code to ${email}. It can take a minute to arrive; check your junk folder.`,
        input,
        status,
      }),
      el('div', { className: 'claim-actions' }, [confirm, again, change]),
    ]);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const code = normaliseCode(input.value);
      if (!code) {
        setStatus(status, 'Enter the 6 digits from the email.', 'error');
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        return;
      }
      input.removeAttribute('aria-invalid');
      setStatus(status, 'Checking the code…');
      busy([confirm, again, change], true);
      const result = await api.verifyCode(email, code);
      if (destroyed) return;
      if (result.ok) {
        showHandle();
        return;
      }
      busy([confirm, again, change], false);
      setStatus(status, describeClaimHint(result.hint), 'error');
      input.focus();
    });
    again.addEventListener('click', async () => {
      if (joining) {
        // a new code needs a new robot check
        showEmail();
        return;
      }
      setStatus(status, 'Sending a new code…');
      busy([confirm, again, change], true);
      const result = await api.sendCode(token, email);
      if (destroyed) return;
      if (!result.ok && isTerminalHint(result.hint)) {
        showTerminal(result.hint);
        return;
      }
      busy([confirm, again, change], false);
      if (result.ok) setStatus(status, 'A new code is on its way. Use the newest one.');
      else setStatus(status, describeClaimHint(result.hint), 'error');
      again.focus();
    });
    change.addEventListener('click', () => showEmail());
    show([hero({ title: 'Enter your code' }), body([form])]);
  }

  // ---- 4. handle, 18+, claim ----

  function cancelCheck() {
    clearTimeout(checkTimer);
    checkSeq += 1;
  }

  function showHandle(message) {
    step = 'handle';
    const handleInput = el('input', {
      className: 'claim-input',
      attrs: {
        type: 'text',
        name: 'handle',
        autocomplete: 'off',
        autocapitalize: 'none',
        spellcheck: 'false',
        maxlength: '30',
        required: '',
      },
    });
    const checkStatus = statusLine('claim-handle-check');
    const address = el('p', { className: 'claim-address', attrs: { id: 'claim-address' } });
    const setAddress = (value) => {
      address.textContent = `${SITE}/id/${value || 'your-handle'}`;
    };
    setAddress('');
    const adult = el('input', {
      className: 'claim-checkbox',
      attrs: { type: 'checkbox', name: 'adult', id: 'claim-adult', required: '' },
    });
    const adultLabel = el('label', { className: 'claim-check', attrs: { for: 'claim-adult' } }, [
      adult,
      el('span', { text: 'I am 18 or over.' }),
    ]);
    const formStatus = statusLine('claim-form-status');
    const nameInput = joining
      ? el('input', {
          className: 'claim-input',
          attrs: {
            type: 'text',
            name: 'name',
            autocomplete: 'name',
            maxlength: '120',
            required: '',
          },
        })
      : null;
    // Sign-up asks for a country (Brunei first). A claim from an organiser's link asks too, but it is optional and starts empty: the
    // archive rarely holds a country for a person, and search and the country list need one. It is saved after the claim, best effort.
    const countrySelect = el('select', { className: 'claim-input', attrs: { name: 'country' } }, [
      ...(joining
        ? []
        : [el('option', { text: 'Choose your country (optional)', attrs: { value: '' } })]),
      ...countryOptions().map((c) => el('option', { text: c.name, attrs: { value: c.iso } })),
    ]);
    countrySelect.value = joining ? HOME_COUNTRY : '';
    const submit = button(joining ? 'Create my Seduh ID' : 'Claim my Seduh ID', {
      primary: true,
      type: 'submit',
      id: 'claim-submit',
    });
    const form = el(
      'form',
      { className: 'claim-form', attrs: { novalidate: '' } },
      [
        nameInput
          ? field({
              id: 'claim-name',
              label: 'Your name',
              hint: 'Shown on your public page.',
              input: nameInput,
            })
          : null,
        field({
          id: 'claim-country',
          label: joining ? 'Your country' : 'Your country (optional)',
          hint: joining
            ? null
            : 'Shown on your public page with your name. Search by country uses it. You can change it later in My Seduh ID.',
          input: countrySelect,
        }),
        field({
          id: 'claim-handle',
          label: 'Your handle',
          hint: 'The name in your page address. It can never be changed, so choose one you will be happy with for good. 3 to 30 lowercase letters, numbers or single hyphens.',
          input: handleInput,
          status: checkStatus,
        }),
        address,
        el('div', { className: 'claim-field' }, [adultLabel]),
        formStatus,
        el('div', { className: 'claim-actions' }, [submit]),
      ].filter(Boolean),
    );

    handleInput.addEventListener('input', () => {
      const handle = normaliseHandle(handleInput.value);
      setAddress(handle);
      cancelCheck();
      if (handle === '') {
        setStatus(checkStatus, '');
        return;
      }
      if (!isHandleShape(handle)) {
        // not worth a request: the shape rule is the database's own, restated
        setStatus(checkStatus, HANDLE_CHECK_TEXT.invalid, 'error');
        return;
      }
      setStatus(checkStatus, 'Checking…');
      const mine = checkSeq;
      checkTimer = setTimeout(async () => {
        const answer = await api.handleAvailability(handle);
        // a newer keystroke, or leaving the step, makes this answer stale
        if (destroyed || mine !== checkSeq) return;
        setStatus(
          checkStatus,
          HANDLE_CHECK_TEXT[answer] ?? HANDLE_CHECK_TEXT.failed,
          answer === 'available' || answer === 'failed' ? undefined : 'error',
        );
      }, checkDelayMs);
    });

    // An error about ONE field goes when that field changes. Nothing else is cleared: the "may already have gone
    // through" warning and the in-progress line must stay.
    let errorField = null;
    form.addEventListener('input', (event) => {
      if (event.target !== errorField) return;
      errorField = null;
      event.target.removeAttribute('aria-invalid');
      setStatus(formStatus, '');
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      errorField = null;
      const handle = normaliseHandle(handleInput.value);
      // checked in the order the fields are on the screen
      if (joining && nameInput.value.trim() === '') {
        setStatus(formStatus, describeClaimHint('bad_name'), 'error');
        errorField = nameInput;
        nameInput.focus();
        return;
      }
      if (!isHandleShape(handle)) {
        setStatus(
          formStatus,
          handle === '' ? 'Choose a handle.' : describeClaimHint('handle_invalid'),
          'error',
        );
        errorField = handleInput;
        handleInput.setAttribute('aria-invalid', 'true');
        handleInput.focus();
        return;
      }
      if (!adult.checked) {
        setStatus(formStatus, describeClaimHint('adult_required'), 'error');
        errorField = adult;
        adult.focus();
        return;
      }
      handleInput.removeAttribute('aria-invalid');
      cancelCheck();
      setStatus(formStatus, joining ? 'Creating your Seduh ID…' : 'Claiming your Seduh ID…');
      busy([submit], true);
      const result = joining
        ? await api.join(handle, nameInput.value.trim(), countrySelect.value, true)
        : await api.claim(token, handle, true);
      if (destroyed) return;
      if (result.ok) {
        // still signed in here: a country chosen on a claim is saved now (best effort; My Seduh ID asks again if it did not take)
        if (!joining && countrySelect.value && !result.pending)
          await api.setCountry?.(countrySelect.value);
        await api.leave();
        if (destroyed) return;
        if (result.pending) showPending(result);
        else showDone(result);
        return;
      }
      if (isTerminalHint(result.hint)) {
        showTerminal(result.hint);
        return;
      }
      if (isEmailHint(result.hint)) {
        showEmail(describeClaimHint(result.hint));
        return;
      }
      busy([submit], false);
      let words = describeClaimHint(result.hint);
      if (result.hint === 'timeout' || result.hint === 'offline') {
        words += joining
          ? ' Your Seduh ID may already have been created. Open this page again and sign in with the same email to check.'
          : ' Your claim may already have gone through. If it says the link was used, it did.';
      }
      setStatus(formStatus, words, 'error');
      if (result.hint === 'bad_name' && joining) errorField = nameInput;
      if (result.hint?.startsWith('handle_')) {
        errorField = handleInput;
        handleInput.setAttribute('aria-invalid', 'true');
        handleInput.focus();
      } else {
        submit.focus();
      }
    });

    show([
      hero({
        title: joining ? 'About you' : 'Choose your handle',
        intro: joining
          ? undefined
          : displayName
            ? `You are claiming the Seduh ID of ${displayName}.${badgeIntro(badgeCount)}`
            : undefined,
      }),
      body([form]),
    ]);
    if (message) setStatus(formStatus, message, 'error');
  }

  // ---- 5a. waiting for approval ----

  function showPending({ handle }) {
    step = 'done';
    cancelCheck();
    show([
      hero({ title: 'Your claim is waiting for approval' }),
      body([
        el(
          'p',
          { className: 'claim-message', attrs: { role: 'status', id: 'claim-pending-message' } },
          [
            el('span', {
              text: `We could not match your email address to the one the organiser has on file, so a person at Seduh Score checks the claim before it is final. Your handle ${handle} is held for you meanwhile. `,
            }),
            el('span', {
              text: 'You do not need to do anything. Once it is approved, your page is live at your handle; if you open this link again it will say the link was used, which is right.',
            }),
          ],
        ),
        el('p', { className: 'claim-hint' }, [
          el('span', { text: 'Questions? Write to ' }),
          el('a', {
            className: 'claim-link',
            text: CONTACT_EMAIL,
            attrs: { href: `mailto:${CONTACT_EMAIL}` },
          }),
          el('span', { text: '.' }),
        ]),
      ]),
    ]);
  }

  // ---- 5. done ----

  function showDone({ handle, foundingNumber }) {
    step = 'done';
    cancelCheck();
    const number = formatFoundingNumber(foundingNumber);
    const path = `/id/${handle}/`;
    show([
      hero({ title: number ? `Seduh ID ${number}` : 'Your Seduh ID is claimed' }),
      body([
        el('p', { className: 'claim-message', attrs: { role: 'status' } }, [
          el('span', { text: 'Your page is at ' }),
          el('strong', { text: `${SITE}${path}` }),
          el('span', { text: '. Your handle can never be changed.' }),
        ]),
        el(
          'div',
          { className: 'claim-actions' },
          [
            el('a', {
              className: 'action action-primary claim-button',
              text: joining ? 'Add a past competition' : 'See your page',
              attrs: { href: joining ? '/id/me/' : path, id: 'claim-see-page' },
            }),
            joining
              ? el('a', {
                  className: 'action action-outline claim-button',
                  text: 'See your page',
                  attrs: { href: path, id: 'claim-view-page' },
                })
              : null,
          ].filter(Boolean),
        ),
        el('p', { className: 'claim-hint' }, [
          el('span', {
            text: 'Your page shows your name, your country and the results already shown on public results pages. Settings to hide parts of it arrive soon. Until then, to hide a part or close your Seduh ID, write to ',
          }),
          el('a', {
            className: 'claim-link',
            text: CONTACT_EMAIL,
            attrs: { href: `mailto:${CONTACT_EMAIL}` },
          }),
          el('span', { text: ' and we will do it.' }),
        ]),
      ]),
    ]);
  }

  // ---- start ----

  if (!token && !joining) {
    showEnd({
      title: 'This link is incomplete',
      message:
        'This page needs the claim link an organiser sent you. Open that link again, in full. If you reloaded this page, open the link from your message once more.',
    });
  } else {
    showWelcome();
  }

  return {
    unmount() {
      destroyed = true;
      cancelCheck();
    },
  };
}
