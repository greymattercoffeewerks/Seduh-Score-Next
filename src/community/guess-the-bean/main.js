import { mountAuthScreen } from './authScreen.js';
import { mountSetupScreen } from './setupScreen.js';
import { el } from '../../core/dom.js';
import { mountAccountStrip } from '../../core/accountStrip.js';
import { buildCommunityToolChrome } from '../toolChrome.js';

// The organiser page (sign-in, then setup) sits inside the shared community frame: header, breadcrumb, the
// "More free community tools" strip and the footer. Each screen tears its root down on every render, so they
// mount into `host`, never into #app itself. The participant page (/guess-the-bean/play/) and the live display
// (/guess-the-bean/display/) are separate entries with no frame at all: the display is the projector view and the
// play page is what a guest sees at the booth.
//
// The "Signed in as … Sign out" strip sits between the frame's header and the host, outside every screen, so no
// screen (a failed load included) can lose it: someone who signed in with the wrong email can always leave.
const app = document.getElementById('app');
const chrome = buildCommunityToolChrome({
  toolId: 'guess-the-bean',
  toolName: 'Guess the Bean',
  edition: 'Booth game',
});
const accountNode = el('div', { className: 'gtb-account-strip', attrs: { hidden: '' } });
const host = el('div', { className: 'gtb-host' });
app.replaceChildren(chrome.top, accountNode, host, chrome.bottom);

// Same handle-then-unmount discipline as authScreen.js's own onSignedIn
// required (code-reviewer, Phase 2) — this page has no router to tear
// anything down automatically, so each screen transition must unmount the
// previous one itself before replacing #app's contents.
//
// `signingIn` guards against Supabase firing SIGNED_IN more than once (it
// can, e.g. around a token refresh) — without it, a duplicate event would
// call mountSetupScreen a second time with no teardown of the first,
// leaving two live subscriptions/timers/renders fighting over #app.
// `.catch()` on the mountSetupScreen promise matters too: unlike the
// original fire-and-forget call, an initial-load failure inside it (its own
// client.auth.getUser()/loadSessions()) must not disappear as an unhandled
// rejection with the user stranded on the just-unmounted auth screen with
// no error and no recovery path short of a reload. Found in review
// (code-reviewer).
// Wrapped in an async function rather than a top-level `await` — this project's
// vite build target (chrome87/edge88/es2020/firefox78/safari14, set for
// broad compatibility) doesn't support top-level await at the module scope
// esbuild sees during production bundling, even though it runs fine
// unbundled in dev.
let signingIn = false;
let authHandle = null;
let setupHandle = null;
// Aborted on sign-out: a sessions screen still loading then must not draw over the sign-in form.
let setupAbort = null;

function leaveSetup() {
  setupAbort?.abort();
  setupAbort = null;
  setupHandle?.unmount?.();
  setupHandle = null;
}

async function showAuth() {
  signingIn = false;
  leaveSetup();
  try {
    authHandle = await mountAuthScreen(host, {
      onSignedIn: () => {
        if (signingIn) return;
        signingIn = true;
        authHandle?.unmount();
        authHandle = null;
        const abort = new AbortController();
        setupAbort = abort;
        mountSetupScreen(host, { signal: abort.signal })
          .then((handle) => {
            if (abort.signal.aborted) handle?.unmount?.();
            else setupHandle = handle;
          })
          .catch((err) => {
            if (abort.signal.aborted) return;
            host.innerHTML =
              '<section class="gtb-screen"><p class="form-field-error">Something went wrong loading your sessions. Try reloading the page, or sign out above to use a different email.</p></section>';
            console.error(err);
          });
      },
    });
  } catch (err) {
    host.innerHTML =
      '<section class="gtb-screen"><p class="form-field-error">Something went wrong loading the sign-in form. Try reloading the page.</p></section>';
    console.error(err);
  }
}

mountAccountStrip(accountNode, {
  buttonClass: 'gtb-btn gtb-btn-outline tap-target',
  // Back to the sign-in form, whichever screen was showing.
  onSignedOut: () => {
    authHandle?.unmount();
    authHandle = null;
    showAuth();
  },
});
showAuth();
