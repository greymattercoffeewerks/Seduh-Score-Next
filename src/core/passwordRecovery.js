// Password recovery for the organiser console, with no screen attached (D-PW1; the screens are
// forgotPasswordScreen.js and recoveryScreen.js). Format-agnostic: the client is injected, nothing here
// touches the DOM except takeRecoveryArrival's one look at the address bar, and every request races the
// shared timeout (core/timeout.js).
//
// Three jobs live here:
//
// 1. ASKING for a link (`requestPasswordReset`): the answer must never say whether an address has an account.
// 2. READING a link that arrives (`readRecoveryArrival`, `takeRecoveryArrival`): the email carries a one-time
//    token hash in the URL fragment, and this app routes by the hash too, so the token has to be recognised and
//    taken out of the address bar before the router (or anything else) sees it.
// 3. The state of ONE arrival (`createRecoveryFlow`): verifying the link, the authenticator case, the new
//    password, "done". Held outside the screen because the screen is rebuilt whenever the router resolves
//    again (an auth event, a Retry), and a rebuilt screen must not forget that the password was just saved.
import { raceTimeout, DEFAULT_LOAD_TIMEOUT_MS } from './timeout.js';
import { signOutRequest } from './signOutRequest.js';
import {
  savePasswordAndEndOtherSessions,
  passwordChangeBlockedByAuthenticator,
} from './passwordChange.js';

// ---- asking for a link ----

// The words for every answer the server could give about an address. Identical whether or not the address
// has an account, and for every refusal that could differ with whether it does (see below).
export const RESET_REQUESTED_MESSAGE = 'If that address has an account, we sent a link.';

// The Supabase endpoint answers an address that has no account exactly like one that has, but several of its
// REFUSALS only ever happen for a real account: the once-a-minute limit per address
// (`over_email_send_rate_limit`) is checked against the account's own row, and a mail server that rejects
// the message (GoTrue answers HTTP 500 `unexpected_failure`) is only reached for an address that exists.
// Showing either would let anyone test addresses against the form. So only an outcome that carries no
// information about the ADDRESS is reported as different: no answer at all (nobody learned anything), a
// gateway error that never reached the account lookup, and the limit that counts requests from this
// connection whatever they ask about (`over_request_rate_limit`). Everything else gets the same answer as
// success.
//
// The REAL client erases the code of every HTTP 500 (auth-js turns 500-504 and 520-530 into an
// `AuthRetryableFetchError` that carries only a name and a status, before it reads the body), so a mail
// failure for a real address and any other 500 look the same here. All 500s are therefore treated as
// 'sent': a user told 'if that address has an account, we sent a link' during a database fault waits for mail
// that never comes and can try again, which is the lesser harm than a form that tells addresses apart.
// Accepted limit: a mail relay that HANGS surfaces as a 504 or a client timeout, which is 'unreachable' (and
// not held to the minimum time below) while an unknown address answers at once; the client cannot tell that
// 504 from a real gateway one, and anyone can call the Supabase endpoint directly anyway.
export function classifyResetError(error) {
  if (!error) return 'requested';
  // No verdict from the server: a dropped connection or a gateway (502 to 504), or an answer that was not
  // Auth's at all (a CDN error page), which never reached the account lookup.
  // HTTP 500 is GoTrue's own failure (the mail send of a real account among them), not a gateway: see above.
  if (error.name === 'AuthRetryableFetchError' && error.status === 500) return 'requested';
  if (error.name === 'AuthRetryableFetchError' || error.name === 'AuthUnknownError') {
    return 'unreachable';
  }
  if (error.code === 'over_request_rate_limit') return 'busy';
  return 'requested';
}

// A reset answer is held back to a minimum time so that the screen does not answer an address that has no
// account visibly faster than one that has (the real mail takes the server a moment to send). This hides
// nothing from someone who calls the Supabase endpoint directly: it only means this form is not the
// quicker oracle.
export const MIN_RESET_ANSWER_MS = 1200;

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Resolves to `{ kind }`: 'requested' (show RESET_REQUESTED_MESSAGE), 'unreachable' (no answer from the
// server: a dropped connection or a timeout, which says nothing about the address) or 'busy' (too many
// requests from this connection). Never rejects.
export async function requestPasswordReset(
  client,
  email,
  {
    redirectTo,
    timeoutMs = DEFAULT_LOAD_TIMEOUT_MS,
    minAnswerMs = MIN_RESET_ANSWER_MS,
    wait = pause,
  } = {},
) {
  const started = Date.now();
  let kind;
  try {
    const { error } = await raceTimeout(
      client.auth.resetPasswordForEmail(email, { redirectTo }),
      timeoutMs,
    );
    kind = classifyResetError(error);
  } catch {
    // A throw is the transport (or raceTimeout's timeout): no verdict from the server at all.
    return { kind: 'unreachable' };
  }
  const remaining = minAnswerMs - (Date.now() - started);
  if (remaining > 0) await wait(remaining);
  return { kind };
}

// Where the email link should land: this console, wherever it is served from (`/app/`), with no hash and no
// query. Supabase refuses a redirect that is not on the project's allow-list, so for production
// `https://www.seduhscore.com/app/` must be on it (a dashboard setting; nothing in this repo sets it).
export function resetRedirectUrl(loc = window.location) {
  return new URL('.', `${loc.origin}${loc.pathname}`).href;
}

// ---- reading a link that arrives ----

// What the address bar's hash says about an arriving email link, or null when it is not one:
//   { kind: 'recovery', tokenHash }  direct email link, unspent until the person confirms
//   { kind: 'token', accessToken, refreshToken }  a recovery link that worked (Supabase has already spent
//                                                  the one-time code; the session is in the hash)
//   { kind: 'link_error' }                          an expired, used or refused link (`#error=access_denied
//                                                  &error_code=otp_expired…`)
// A console route (`#/events`) is never an arrival. Pure: it reads a string and touches nothing.
export function readRecoveryArrival(rawHash) {
  const text = String(rawHash ?? '').replace(/^#/, '');
  if (!text || text.startsWith('/')) return null;
  let params;
  try {
    params = new URLSearchParams(text);
  } catch {
    return null;
  }
  if (params.get('type') === 'recovery') {
    if (params.has('token_hash')) {
      const tokenHash = params.get('token_hash');
      return tokenHash && params.getAll('token_hash').length === 1
        ? { kind: 'recovery', tokenHash }
        : { kind: 'link_error' };
    }
    // Remove this legacy access_token branch once the new email template has been live
    // for one full link lifetime (otp_expiry = 3600 seconds) and old links have expired.
    const accessToken = params.get('access_token');
    if (accessToken) {
      return { kind: 'token', accessToken, refreshToken: params.get('refresh_token') ?? '' };
    }
    return { kind: 'link_error' };
  }
  if (params.has('error') || params.has('error_code') || params.has('error_description')) {
    return { kind: 'link_error' };
  }
  return null;
}

// Reads the arrival and, if there is one, takes it out of the address bar AT ONCE (replaceState, so there
// is no history entry holding it either, and nothing later can leak it in a Referer or a copied link).
// Called before the router starts and before the Supabase client is built: the client would otherwise read
// the same hash itself, and the router would try to route it.
export function takeRecoveryArrival(win = window) {
  const arrival = readRecoveryArrival(win.location.hash);
  if (!arrival) return null;
  win.history.replaceState(win.history.state, '', win.location.pathname + win.location.search);
  return arrival;
}

// ---- one arrival ----

// phase:
//   'confirm'      no Auth request until the person presses the button
//   'busy'         the server asked us to wait before trying again
//   'verifying'    the link's session is being established
//   'ready'        a session exists and the new-password form can be shown
//   'invalid'      the link has expired, was used already, or was refused
//   'mfa'          the login has an authenticator app, which a link alone cannot satisfy (the session is ended)
//   'unreachable'  could not reach the server; `establish()` again retries
//   'done'         the password was saved
//   'closed'       the person has left the flow (the console takes over again)
export function createRecoveryFlow({ client, arrival, timeoutMs = DEFAULT_LOAD_TIMEOUT_MS }) {
  let phase = ['token', 'recovery'].includes(arrival.kind) ? 'confirm' : 'invalid';
  // Held in this closure only: never stored, logged or put back in the address bar.
  let tokens =
    arrival.kind === 'recovery'
      ? { token_hash: arrival.tokenHash, type: 'recovery' }
      : arrival.kind === 'token'
        ? { access_token: arrival.accessToken, refresh_token: arrival.refreshToken }
        : null;
  let othersSignedOut = true;
  let establishing = null;

  // raceTimeout does not cancel verifyOtp. Supabase may still store the session
  // and resolve that exact request after the screen has offered a retry.
  let recoveredToken = null;
  const pending = new Set();

  async function resumeExchange() {
    if (!recoveredToken && pending.size) await raceTimeout(Promise.allSettled(pending), timeoutMs);
    if (phase === 'closed' || !recoveredToken) return null;
    const { data, error } = await raceTimeout(client.auth.getSession(), timeoutMs);
    if (error) throw error;
    // Never adopt a pre-existing login or a session from a different link or tab.
    return data?.session?.access_token === recoveredToken ? data.session : null;
  }

  async function exchange() {
    const result = await client.auth.verifyOtp(tokens);
    if (tokens && !result.error && result.data?.session?.access_token) {
      recoveredToken = result.data.session.access_token;
    }
    return result;
  }

  async function run() {
    let result;
    try {
      if (!tokens.token_hash) {
        result = await raceTimeout(client.auth.setSession(tokens), timeoutMs);
      } else if (!recoveredToken) {
        // Skip resending if the original check finished while Try again was visible.
        const request = exchange();
        pending.add(request);
        const clear = () => pending.delete(request);
        request.then(clear, clear);
        result = await raceTimeout(request, timeoutMs);
      }
    } catch {
      if (phase !== 'closed') phase = 'unreachable';
      return;
    }
    // Left while the link was being checked (signed out in this or another tab): nothing may reopen it.
    if (phase === 'closed') return;
    if (result?.error?.code === 'over_request_rate_limit' || result?.error?.status === 429) {
      phase = 'busy';
      return;
    }
    // A server fault or no connection says nothing about the link: keep it, so Try again can use it. Only
    // a refusal (a spent, expired or malformed code: a 4xx, or no status at all) makes it invalid.
    if (result?.error?.name === 'AuthRetryableFetchError' || result?.error?.status >= 500) {
      phase = 'unreachable';
      return;
    }
    // The retry may have been refused before the original success reached this tab.
    let session = result?.error ? null : result?.data?.session;
    if (!session && (pending.size || recoveredToken)) {
      try {
        session = await resumeExchange();
      } catch {
        if (phase !== 'closed') phase = 'unreachable';
        return;
      }
      if (phase === 'closed') return;
    }
    recoveredToken = null;
    tokens = null;
    if (!session) {
      phase = 'invalid';
      return;
    }
    const blocked = await passwordChangeBlockedByAuthenticator(client);
    if (phase === 'closed') return;
    if (blocked) {
      // The link proved control of the mailbox, not of the second factor: it gets nothing here. Ended
      // locally so the level-1 session is not left behind. If that sign-out fails the message is the same and the
      // session stays stored until it expires or they sign out; the server still refuses a password change and
      // every admin function from it (a level-1 session), so this is hygiene, not the lock.
      phase = 'mfa';
      await signOutRequest(client, { scope: 'local', timeoutMs });
      return;
    }
    phase = 'ready';
  }

  return {
    getState: () => ({ phase, othersSignedOut }),
    isOpen: () => phase !== 'closed',
    // Only a button press starts a check. Remounts can join the pending check.
    establish() {
      if (['confirm', 'busy', 'unreachable'].includes(phase)) phase = 'verifying';
      if (phase !== 'verifying') return Promise.resolve();
      if (!establishing) {
        establishing = run().finally(() => {
          establishing = null;
        });
      }
      return establishing;
    },
    async save(password) {
      const result = await savePasswordAndEndOtherSessions(client, password);
      if (!result.error) {
        phase = 'done';
        othersSignedOut = result.othersSignedOut;
      }
      return result;
    },
    close() {
      phase = 'closed';
      recoveredToken = null;
      tokens = null;
    },
    // The login's session ended (Sign out here, or in another tab) while a form that needs it was on show:
    // the flow is over, because a form with no session behind it can only fail. Returns whether it closed.
    // Not while the link is still being checked: the link's session does not exist yet, so a sign-out
    // then is a stale one (a stored session the client found revoked at start-up, delivered late) and
    // must not cost the person their link. The authenticator and dead-link screens expect no session
    // (the mfa one ended it on purpose).
    sessionEnded() {
      if (!['ready', 'done'].includes(phase)) return false;
      phase = 'closed';
      tokens = null;
      return true;
    },
  };
}
