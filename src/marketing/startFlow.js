// The logic of the organiser sign-up page (/start/), with no page attached, so it can be tested.

/** A web address suggested from the organisation's name: ASCII letters and digits, single hyphens, 3 to 40 long, else ''. */
export function suggestSlug(name) {
  const slug = String(name ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return slug.length >= 3 ? slug : '';
}

/** Where a new organiser lands. Only a fixed word is accepted from the address bar, never a path. */
export function nextPath(from) {
  return from === 'sessions' ? '/sessions-live/#/host' : '/app/';
}

export const MESSAGES = {
  code_invalid: 'Check the code or ask for another.',
  slug_taken: 'Choose another address.',
  slug_reserved: 'This address is reserved.',
  slug_invalid: 'Use lowercase letters, digits and single hyphens.',
  email_taken: 'This email already has a login. Sign in to the organiser console instead.',
  request_exists: 'You already have a request waiting for review.',
  rate_limited: 'Too many attempts. Please wait 10 minutes.',
  turnstile_failed: 'Complete the verification again.',
};

/**
 * What the page does with the answer to a finished sign-up.
 * 'queued'   the request is waiting for the owner (a name on the watch list, the daily cap, or the switch off)
 * 'signedIn' the person is signed in on this browser; go to `path`
 * 'ready'    the organisation exists, but the page could not sign the person in: send them to sign in by emailed code
 */
export async function finish(client, data, from) {
  if (data?.mode !== 'instant') return { kind: 'queued', sent: data?.sent !== false };
  if (typeof data.tokenHash === 'string' && data.tokenHash) {
    try {
      const { error } = await client.auth.verifyOtp({
        token_hash: data.tokenHash,
        type: 'magiclink',
      });
      if (!error) return { kind: 'signedIn', path: nextPath(from) };
    } catch {
      /* fall through to the emailed code */
    }
  }
  return { kind: 'ready', slug: data.slug };
}
