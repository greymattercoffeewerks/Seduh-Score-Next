// Temporary login screen (2026-08-30) — a plain sign-in form against the
// existing auth.signInWithPassword, nothing more. No sign-up, no tier/role gating (a "Forgot password?"
// link leads to core/forgotPasswordScreen.js, 2026-10-23): real access control (D14 entitlements,
// currently a permissive stub) is future work this screen deliberately
// does not anticipate. Account provisioning stays exactly as already
// decided elsewhere (ROADMAP.md: the single org's organiser is provisioned
// via service_role outside the app) — this only adds the missing piece,
// a way for an already-provisioned person to actually establish a session
// without typing signInWithPassword into devtools.
//
// Why it is built the way it is (live-event finding #2: a team member could not sign in on an
// iPad; the auth logs never record what was typed, so the cause is unconfirmed): the fields are read
// from the form at submit because iOS autofill can fill them without an input event; a password that
// is rejected AND has leading/trailing space (a chat paste) is retried once without it, but is never
// trimmed up front, so a password that really contains those spaces still works; Show/Hide flips the
// field in place, so nothing typed, autofilled or reported is lost by a re-render.
//
// Lives in core/, not a format directory — auth is format-agnostic.
import { getSupabase } from './supabaseClient.js';
import { el, labeledField, passwordToggle, setBusyDisabled, withFocusPreservation } from './dom.js';
import { signInWithPasswordRequest } from './signInRequest.js';
import { CODE_PATTERN, requestLoginCode, verifyLoginCode } from './codeSignIn.js';

export function validateCredentials(draft) {
  if (!draft.email.trim()) return 'Email is required.';
  if (!draft.password) return 'Password is required.';
  return null;
}

export const INVALID_CREDENTIALS_MESSAGE =
  'That email and password do not match. Check the email, and use the Show/Hide button to read the password back: capital letters count.';

// `onTogglePassword(isShown)` lets the caller remember the choice across its own re-renders; the
// toggle itself changes the field in place.
export function renderLoginForm(
  draft,
  { disabled, showPassword = false, onTogglePassword = () => {} },
) {
  const emailInput = el('input', {
    className: 'field-input',
    attrs: {
      type: 'email',
      autocomplete: 'username',
      autocapitalize: 'none',
      autocorrect: 'off',
      spellcheck: 'false',
      'aria-label': 'Email',
      'data-field': 'email',
      required: 'required',
    },
  });
  emailInput.value = draft.email;
  setBusyDisabled(emailInput, disabled);
  emailInput.addEventListener('input', () => {
    draft.email = emailInput.value;
  });
  // Autofill tends to fire `change` rather than `input`.
  emailInput.addEventListener('change', () => {
    draft.email = emailInput.value;
  });

  const passwordInput = el('input', {
    className: 'field-input',
    attrs: {
      type: showPassword ? 'text' : 'password',
      autocomplete: 'current-password',
      autocapitalize: 'none',
      autocorrect: 'off',
      spellcheck: 'false',
      'aria-label': 'Password',
      'data-field': 'password',
      required: 'required',
    },
  });
  passwordInput.value = draft.password;
  setBusyDisabled(passwordInput, disabled);
  passwordInput.addEventListener('input', () => {
    draft.password = passwordInput.value;
  });
  passwordInput.addEventListener('change', () => {
    draft.password = passwordInput.value;
  });

  const [toggleButton, toggleStatus] = passwordToggle([passwordInput], {
    shown: showPassword,
    onToggle: onTogglePassword,
  });

  const submitButton = el('button', {
    className: 'btn btn-primary tap-target',
    text: disabled ? 'Signing in…' : 'Sign in',
    attrs: { type: 'submit', 'data-focus-key': 'submit' },
  });
  setBusyDisabled(submitButton, disabled);

  return el('form', { className: 'login-form' }, [
    labeledField('Email', emailInput),
    labeledField('Password', passwordInput, [toggleButton, toggleStatus]),
    submitButton,
  ]);
}

export async function mountLoginScreen(root, { client = getSupabase(), onSignedIn, signal } = {}) {
  let draft = { email: '', password: '' };
  let signingIn = false;
  let pendingError = null;
  let showPassword = false;
  // 'password' (the default), 'email' (asking for a code) or 'code' (entering it)
  let mode = 'password';
  let codeEmail = '';
  let busy = false;
  let codeValue = '';
  let focusCode = false;

  function setFeedback(feedback, message, tone) {
    feedback.textContent = message ?? '';
    if (tone) feedback.dataset.tone = tone;
    else delete feedback.dataset.tone;
  }

  // The values as the form shows them right now. `draft` follows input/change events, but iOS
  // autofill can fill a field without reporting it, so what is submitted is what is displayed.
  function syncDraftFromForm(form) {
    draft.email = form.querySelector('[data-field="email"]').value;
    draft.password = form.querySelector('[data-field="password"]').value;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    syncDraftFromForm(event.currentTarget);
    const validationError = validateCredentials(draft);
    if (validationError) {
      pendingError = validationError;
      render();
      return;
    }
    if (signingIn) return;
    signingIn = true;
    render();

    // Captured now: the field stays editable while the request is in flight, and the retry must
    // be of what was submitted, not of whatever has been typed since.
    const email = draft.email.trim();
    const password = draft.password;

    // A password copied from a chat often carries a space at either end: `retryTrimmed` tries it exactly
    // as typed first and only a wrong-password refusal of that earns one more try (signInRequest.js).
    const result = await signInWithPasswordRequest(
      client,
      { email, password },
      { retryTrimmed: true, isCancelled: () => Boolean(signal?.aborted) },
    );

    if (!result.ok) {
      // A transport failure is not an expected auth rejection (signInWithPassword's own contract is to
      // return {error}, not throw, for a refusal): this project's "unreliable venue wifi" design target
      // treats it as a real, expected failure. A request that never settles is reported the same way
      // with its own wording; without a result for it a stalled connection left the form disabled and
      // "Signing in…" forever, with no way to even correct a typo and retry.
      if (result.kind === 'timeout') {
        pendingError = 'This is taking longer than expected. Check your connection and try again.';
      } else if (result.kind === 'transport') {
        pendingError = 'Could not sign in. Check your connection and try again.';
      } else {
        // Supabase Auth's own error messages (e.g. "Invalid login credentials") are already meant to
        // be shown to a user verbatim — unlike core/errors.js's describeError(), which guards against
        // leaking a raw DB error's internals, this is the API's intended user-facing text.
        pendingError =
          result.kind === 'invalid' ? INVALID_CREDENTIALS_MESSAGE : result.error.message;
      }
      signingIn = false;
      render();
      return;
    }

    onSignedIn?.();
  }

  const CODE_PROBLEMS = {
    invalid: 'That code did not work. Check it, or ask for a new one.',
    rate_limit: 'Too many attempts. Please wait a few minutes.',
    timeout: 'This is taking longer than expected. Check your connection and try again.',
    offline: 'Could not reach the server. Check your connection and try again.',
  };
  async function sendCode(address) {
    if (busy) return;
    busy = true;
    render();
    const startedIn = mode;
    const result = await requestLoginCode(client, address);
    busy = false;
    if (mode !== startedIn) return render(); // the person went back to the password form meanwhile
    if (result.ok) {
      codeEmail = address;
      codeValue = '';
      focusCode = true;
      mode = 'code';
    } else pendingError = CODE_PROBLEMS[result.kind];
    render();
  }
  async function checkCode(code) {
    if (busy) return;
    busy = true;
    render();
    const startedIn = mode;
    const result = await verifyLoginCode(client, codeEmail, code);
    busy = false;
    if (mode !== startedIn) return render();
    if (result.ok) {
      onSignedIn?.();
      return;
    }
    pendingError = CODE_PROBLEMS[result.kind];
    render();
  }
  function switchMode(next) {
    mode = next;
    pendingError = null;
    render();
  }
  function codeForm() {
    const asking = mode === 'email';
    const input = el('input', {
      className: 'field-input',
      attrs: asking
        ? {
            type: 'email',
            autocomplete: 'username',
            autocapitalize: 'none',
            spellcheck: 'false',
            'aria-label': 'Email',
            'data-field': 'email',
            required: 'required',
          }
        : {
            type: 'text',
            inputmode: 'numeric',
            autocomplete: 'one-time-code',
            maxlength: '6',
            'aria-label': 'Six-digit code',
            'data-field': 'code',
            required: 'required',
          },
    });
    if (asking) input.value = draft.email;
    else input.value = codeValue;
    const submitButton = el('button', {
      className: 'btn btn-primary tap-target',
      text: busy ? 'Please wait…' : asking ? 'Email me a code' : 'Sign in',
      attrs: { type: 'submit', 'data-focus-key': 'submit' },
    });
    setBusyDisabled(submitButton, busy);
    const form = el('form', { className: 'login-form' }, [
      asking
        ? labeledField('Email', input)
        : el('p', {
            attrs: { role: 'status' },
            text: 'We sent a six-digit code to ' + codeEmail + '. It expires in 10 minutes.',
          }),
      ...(asking ? [] : [labeledField('Code', input)]),
      submitButton,
    ]);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const value = input.value.trim();
      if (asking) {
        draft.email = value;
        if (!value) {
          pendingError = 'Email is required.';
          render();
        } else sendCode(value);
      } else if (!CODE_PATTERN.test(value)) {
        codeValue = value;
        pendingError = 'Enter the six-digit code.';
        render();
      } else {
        codeValue = value;
        checkCode(value);
      }
    });
    if (focusCode && !asking) {
      focusCode = false;
      queueMicrotask(() => input.focus());
    }
    return form;
  }

  function render() {
    // A discarded-but-still-in-flight signIn attempt (the router aborts
    // `signal` the instant a newer navigation starts) must never write to
    // `root` again — same guard shape as every other screen's own render()
    // entry point. See ROADMAP.md's "A real DOM-write race between the
    // router..." entry.
    if (signal?.aborted) return;
    withFocusPreservation(root, () => {
      root.innerHTML = '';
      const container = el('section', { className: 'screen-container login-screen' });
      container.appendChild(el('h1', { text: 'Sign in' }));

      // `aria-live`/`role="status"` kept for consistency with every other
      // screen's feedback region, but the real delivery mechanism on THIS
      // screen is the explicit feedback.focus() below — root.innerHTML=''
      // rebuilds this node fresh every render(), and a live-region
      // announcement isn't reliably triggered by inserting an
      // already-populated new node (only by mutating an existing one).
      const feedback = el('div', {
        className: 'screen-feedback',
        attrs: { role: 'status', 'aria-live': 'polite', tabindex: '-1' },
      });
      if (pendingError) {
        setFeedback(feedback, pendingError, 'error');
        pendingError = null;
      }

      const usingCode = mode !== 'password';
      const form = usingCode
        ? codeForm()
        : renderLoginForm(draft, {
            disabled: signingIn,
            showPassword,
            onTogglePassword: (isShown) => {
              showPassword = isShown;
            },
          });
      if (!usingCode) form.addEventListener('submit', handleSubmit);

      container.appendChild(el('div', { className: 'card' }, [form]));
      container.appendChild(feedback);
      // The other way in: a six-digit code by email, for someone who never set a password or has lost it.
      const switchButton = el('button', {
        className: 'login-secondary-link tap-target',
        text: usingCode ? 'Use a password instead' : 'Email me a code instead',
        attrs: { type: 'button', 'data-focus-key': 'switch-mode' },
      });
      setBusyDisabled(switchButton, busy);
      switchButton.addEventListener('click', () => {
        if (!busy) switchMode(usingCode ? 'password' : 'email');
      });
      container.appendChild(switchButton);
      // The way back in for someone who has lost their password (D-PW1): a link, not a button, because it
      // goes to a screen of its own. Always offered; the request screen answers the same for any address.
      container.appendChild(
        el('a', {
          className: 'login-secondary-link tap-target',
          text: 'Forgot password?',
          attrs: { href: '#/forgot-password' },
        }),
      );
      root.appendChild(container);

      if (feedback.dataset.tone === 'error') {
        feedback.scrollIntoView?.({ block: 'nearest' });
        feedback.focus();
        return true;
      }
    });
  }

  render();

  return {
    unmount() {
      // No live state, no listeners beyond the DOM subtree itself (removed
      // wholesale by the caller), no timers — nothing to tear down.
    },
  };
}
