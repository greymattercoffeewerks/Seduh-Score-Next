// "Signed in as <email> · Sign out": the way out of a page that has no app header of its own (Guess the
// Bean's organiser page). A person who signed in with the wrong login must always be able to leave it, from any
// screen, so this is mounted once beside the screens and never inside one. Format-agnostic, like signOut.js.
import { getSupabase } from './supabaseClient.js';
import { el } from './dom.js';
import { signOutWithTimeout } from './signOut.js';

export function mountAccountStrip(
  node,
  { client = getSupabase(), onSignedOut, buttonClass = 'btn btn-outline tap-target' } = {},
) {
  let unmounted = false;
  let signingOut = false;

  // One message and one button for the life of the strip, so a re-render while a sign-out is pending
  // (a token refresh) cannot leave a failure written into an element nobody sees.
  const who = el('span', { className: 'account-strip-who' });
  const message = el('span', { className: 'account-strip-message', attrs: { role: 'alert' } });
  const button = el('button', {
    className: buttonClass,
    text: 'Sign out',
    attrs: { type: 'button' },
  });
  button.addEventListener('click', async () => {
    if (signingOut) return;
    signingOut = true;
    message.textContent = '';
    button.disabled = true;
    const failure = await signOutWithTimeout(client);
    signingOut = false;
    if (unmounted) return;
    if (failure) {
      message.textContent = failure;
      button.disabled = false;
      return;
    }
    render(null);
    onSignedOut?.();
  });
  node.replaceChildren(who, button, message);

  function render(session) {
    if (unmounted) return;
    if (!session) {
      node.hidden = true;
      who.textContent = '';
      message.textContent = '';
      return;
    }
    node.hidden = false;
    who.textContent = session.user?.email ? `Signed in as ${session.user.email}` : 'Signed in';
  }

  const {
    data: { subscription },
  } = client.auth.onAuthStateChange((_event, session) => render(session));
  client.auth
    .getSession()
    .then(({ data }) => render(data?.session ?? null))
    .catch(() => {});

  return {
    unmount() {
      unmounted = true;
      subscription.unsubscribe();
    },
  };
}
