// Guess the Bean — magic-link auth stub (Phase 2 of
// Handoffs and Specs/guess-the-bean-next-port-SPEC.md). Supabase
// `signInWithOtp({ email })` only — no password field anywhere in this file,
// no sign-up flow, no password reset. This is a DIFFERENT auth surface from
// core/loginScreen.js's temporary `signInWithPassword` organiser console
// login: that one is a placeholder ahead of D14 entitlements for the
// single-org Cup Taster console; this one is Guess the Bean's own locked
// spec decision (many creators, each a Community-tier account, no org
// concept at all — see supabase/migrations/20260914120000_guess_the_bean_tables.sql's
// own comment on why sessions.creator_id anchors directly to auth.users(id)).
//
// Lives in src/community/, not core/ — this auth flow is Guess-the-Bean-
// specific (its own redirect target, its own copy), not format-agnostic
// infrastructure a future format would reuse unedited. See
// src/community/guess-the-bean/CLAUDE.md for why this tool doesn't fit
// src/tools/ (has auth+Supabase) or src/formats/<format>/ (no roster/
// scoring/advancement) either.
import { getSupabase } from '../../core/supabaseClient.js';
import { el, labeledField, setBusyDisabled, withFocusPreservation } from '../../core/dom.js';
import { raceTimeout, DEFAULT_LOAD_TIMEOUT_MS } from '../../core/timeout.js';
import { getTurnstileSiteKey } from '../../core/config.js';
import { loadTurnstileScript } from '../../core/turnstile.js';
import { invokeEdgeFunction } from '../../core/edgeFunction.js';

// Public sign-up is off in Auth, so a link request never creates a login. Auth answers like this when there is none.
function isNoLogin(error) {
  return (
    error?.code === 'otp_disabled' ||
    error?.code === 'signup_disabled' ||
    /signups? not allowed/i.test(error?.message ?? '')
  );
}

export function validateEmail(draft) {
  if (!draft.email.trim()) return 'Email is required.';
  return null;
}

export function renderAuthForm(draft, { disabled, linkSent }) {
  const emailInput = el('input', {
    className: 'gtb-input',
    attrs: {
      type: 'email',
      autocomplete: 'email',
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

  const submitButton = el('button', {
    className: 'gtb-btn gtb-btn-primary tap-target',
    text: disabled ? 'Sending…' : linkSent ? 'Resend link' : 'Send magic link',
    attrs: { type: 'submit', 'data-focus-key': 'submit' },
  });
  setBusyDisabled(submitButton, disabled);

  return el('form', { className: 'gtb-auth-form' }, [
    labeledField('Email', emailInput),
    submitButton,
  ]);
}

export async function mountAuthScreen(
  root,
  {
    client = getSupabase(),
    onSignedIn,
    signal,
    siteKey = getTurnstileSiteKey(),
    loadTurnstile = loadTurnstileScript,
  } = {},
) {
  let draft = { email: '' };
  let sending = false;
  let linkSent = false;
  let pendingError = null;
  let pendingNotice = null;
  // Only a NEW host sees the robot check: set once Auth has said the email has no login.
  let newHost = false;
  let challenge = null;
  // one box for the life of the screen: render() rebuilds the page, and the widget must survive that
  let challengeBox = null;

  // A magic link's own redirect lands back on THIS page with the session
  // already established (Supabase's client parses the URL fragment itself)
  // — onAuthStateChange, not a one-time getSession() poll, is what actually
  // catches that SIGNED_IN transition, since it can fire asynchronously
  // after this function has already returned. Mirrors appShell.js's own
  // reactive subscription shape.
  const {
    data: { subscription },
  } = client.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_IN') onSignedIn?.();
  });

  function setFeedback(feedback, message, tone) {
    feedback.textContent = message ?? '';
    if (tone) feedback.dataset.tone = tone;
    else delete feedback.dataset.tone;
  }

  function sendLink(email) {
    return raceTimeout(
      client.auth.signInWithOtp({
        email,
        // origin + pathname only, never the raw href — a query string or
        // hash present when the form is submitted (a shared link with a
        // tracking param, say) would otherwise round-trip into the email
        // and back for no reason. Not yet a live bug (this page has no
        // router of its own to add one), but Phase 3 plausibly adds
        // client-side routing here, at which point a stray param would
        // become a real one. Found in review (code-reviewer).
        options: {
          shouldCreateUser: false,
          emailRedirectTo: window.location.origin + window.location.pathname,
        },
      }),
      DEFAULT_LOAD_TIMEOUT_MS,
    );
  }

  // Shows the robot check and says what to do next; the answer is the message to put on screen.
  function startNewHost() {
    if (!siteKey) return 'New sign-ups are unavailable right now. Please try again later.';
    newHost = true;
    pendingNotice = 'First time here? Complete the robot check, then press Send again.';
    challengeBox = el('div', { className: 'gtb-challenge' });
    loadTurnstile()
      .then((turnstile) => {
        if (signal?.aborted) return;
        turnstile.render(challengeBox, {
          sitekey: siteKey,
          size: 'compact',
          callback: (value) => {
            challenge = value;
          },
          'error-callback': () => {
            challenge = null;
          },
          'expired-callback': () => {
            challenge = null;
          },
        });
      })
      .catch(() => {
        pendingError = 'The robot check failed to load. Refresh the page to try again.';
        render();
      });
    return null;
  }

  // Returns a message when the login could not be made, else null. A token works once.
  async function makeLogin(email) {
    const { error } = await invokeEdgeFunction(
      client,
      'gtb-host-signin',
      { email, token: challenge },
      { timeoutMs: DEFAULT_LOAD_TIMEOUT_MS },
    );
    // made or not, this check is used up: a later Send starts again from the plain request
    challenge = null;
    challengeBox = null;
    newHost = false;
    if (!error) return null;
    const { hint } = error;
    if (hint === 'rate_limited')
      return 'Too many tries just now. Wait a few minutes and try again.';
    if (hint === 'turnstile_failed')
      return 'The robot check did not pass. Press Send to try again.';
    if (hint === 'bad_email') return 'Enter a valid email address.';
    return 'Could not set up your sign-in. Please try again.';
  }

  async function handleSubmit(event) {
    event.preventDefault();
    const validationError = validateEmail(draft);
    if (validationError) {
      pendingError = validationError;
      render();
      return;
    }
    if (sending) return;
    if (newHost && !challenge) {
      // said in place: rebuilding the page would move the widget and restart the check
      const feedback = root.querySelector('.gtb-feedback');
      feedback.textContent = 'Complete the robot check first.';
      feedback.dataset.tone = 'error';
      feedback.focus();
      return;
    }
    sending = true;
    render();

    const email = draft.email.trim();
    let failure = null;
    // true once this very submit has made the login, so a second "no login" answer is shown, not looped
    const firstVisit = newHost;
    try {
      if (newHost) failure = await makeLogin(email);
      if (!failure) {
        const { error } = await sendLink(email);
        if (error && !firstVisit && isNoLogin(error)) {
          failure = startNewHost();
          if (!failure) {
            sending = false;
            render();
            return;
          }
        } else if (error) {
          failure = error.message;
        }
      }
    } catch (err) {
      // Same "unreliable venue wifi" design target as loginScreen.js — a
      // stalled request must never leave the form disabled forever.
      failure = err.timedOut
        ? 'This is taking longer than expected — check your connection and try again.'
        : 'Could not send the link — check your connection and try again.';
    }

    sending = false;
    if (failure) {
      pendingError = failure;
      render();
      return;
    }

    linkSent = true;
    pendingNotice = `Check ${draft.email.trim()} for a sign-in link.`;
    render();
  }

  function render() {
    // Same router-navigation-race guard as every other screen — see
    // CONVENTIONS.md's "Rebuild-then-refocus, never refocus-then-rebuild."
    if (signal?.aborted) return;
    withFocusPreservation(root, () => {
      root.innerHTML = '';
      const container = el('section', { className: 'gtb-screen gtb-auth-screen' });
      container.appendChild(el('h1', { className: 'page-title', text: 'Sign in' }));
      container.appendChild(
        el('p', {
          className: 'gtb-auth-copy',
          text: 'No password — we’ll email you a link to sign in.',
        }),
      );

      const feedback = el('div', {
        className: 'gtb-feedback',
        attrs: { role: 'status', 'aria-live': 'polite', tabindex: '-1' },
      });
      if (pendingError) {
        setFeedback(feedback, pendingError, 'error');
        pendingError = null;
      } else if (pendingNotice) {
        setFeedback(feedback, pendingNotice, 'success');
        pendingNotice = null;
      }

      const form = renderAuthForm(draft, { disabled: sending, linkSent });
      form.addEventListener('submit', handleSubmit);

      if (challengeBox) form.insertBefore(challengeBox, form.lastChild);
      container.appendChild(el('div', { className: 'gtb-card' }, [form]));
      container.appendChild(feedback);
      root.appendChild(container);

      if (feedback.dataset.tone) {
        feedback.scrollIntoView?.({ block: 'nearest' });
        feedback.focus();
        return true;
      }
    });
  }

  render();

  return {
    unmount() {
      subscription.unsubscribe();
    },
  };
}
