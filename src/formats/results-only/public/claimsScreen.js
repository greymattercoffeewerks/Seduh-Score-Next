// The sender's links page (/results-claims/#<secret>), reached from the approval email. One link per person in the published
// result; the sender hands each person their own. The secret lives in the URL fragment (a browser never sends it to a server);
// the page derives each person's token in the browser (sha256(secret + ':' + position)) and the database stores only a hash of
// each, so nobody, the database included, can show a token again. Names are plain text; nothing here matches anyone by name.
import { el } from '../../../core/dom.js';

export const secretFromHash = (hash) => {
  const m = /^#([0-9a-f]{64})$/.exec(typeof hash === 'string' ? hash : '');
  return m ? m[1] : null;
};

export async function sha256Hex(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const WORDS = {
  links_invalid: 'This page address is not valid. Open the link from your approval email again.',
  offline: 'We could not load the links. Check your connection and try again.',
};

export function mountClaimsScreen(
  root,
  { hash, call, token = sha256Hex, origin, copy, after = [] },
) {
  const secret = secretFromHash(hash);
  const say = (children) =>
    root.replaceChildren(el('section', { className: 'ro-entry' }, children));
  if (!secret) {
    say([el('h2', { text: 'Links for your results' }), el('p', { text: WORDS.links_invalid })]);
    return { ready: Promise.resolve() };
  }
  say([el('h2', { text: 'Links for your results' }), el('p', { text: 'Loading…' })]);

  const ready = (async () => {
    const answer = await call(secret);
    if (!answer.ok || !answer.data) {
      say([
        el('h2', { text: 'Links for your results' }),
        el('p', {
          className: 'claim-message',
          attrs: { role: 'alert' },
          text: answer.hint === 'links_invalid' ? WORDS.links_invalid : WORDS.offline,
        }),
      ]);
      return;
    }
    const data = answer.data;
    const rows = [];
    for (const p of data.placings ?? []) {
      const link = `${origin}/id/me/#claim-result=${await token(secret + ':' + p.idx)}`;
      const status = p.claimed ? 'Claimed' : p.expired ? 'Expired' : null;
      const li = el('li', { className: 'me-entry' });
      const live = el('span', { attrs: { role: 'status' }, className: 'me-entry-detail' });
      const children = [el('span', { className: 'me-entry-title', text: `${p.place}. ${p.name}` })];
      if (status) children.push(el('span', { className: 'me-entry-meta', text: status }));
      else {
        const btn = el('button', {
          className: 'action action-outline claim-button',
          text: 'Copy link',
          attrs: { type: 'button', 'aria-label': `Copy the link for ${p.name}` },
        });
        btn.addEventListener('click', async () => {
          try {
            await copy(link);
            live.textContent = 'Copied. Send it to this person only.';
          } catch {
            live.textContent = 'Could not copy. Select the link and copy it by hand.';
            box.hidden = false;
          }
        });
        const box = el('input', {
          className: 'claim-input',
          attrs: { type: 'text', readonly: '', value: link, 'aria-label': `Link for ${p.name}` },
        });
        box.hidden = true;
        children.push(btn, box, live);
      }
      li.append(...children);
      rows.push(li);
    }
    say(
      [
        el('h2', { text: 'Links for your results' }),
        el('p', {
          className: 'claim-hint',
          text:
            `${data.event_name} is published on Seduh Score, labelled Organiser-reported. ` +
            'Each person on the list can add their own placing to their Seduh ID with their own link. ' +
            'A link works once, for one person, and only if they already have a Seduh ID. Names are never matched automatically.',
        }),
        el('p', {
          className: 'claim-hint',
          text: 'Keep this page private: anyone with its address can see these links.',
        }),
        el('ul', { className: 'me-entry-list', attrs: { role: 'list' } }, rows),
        ...after,
      ].filter(Boolean),
    );
  })();
  return { ready };
}
