// The event claim page (spec: EVENT-CLAIM-LINK-SPEC.md): /id/claim/#event/<token>. The organiser shared ONE link for the whole
// event. The person finds their name in the list and taps it; the page turns that tap into an ordinary personal claim link
// (`api.mintFromEvent`) and hands it on (`onMinted`), and the usual claim steps (email, code, handle) take over. Nothing on this
// page grants an ID: the database still decides, and a claim nothing independent backs waits for approval.
//
// The list shows names only (the event's published results already show them). Claimed and waiting names are listed but
// not tappable. Text goes in through textContent only (el()). One h1 takes focus when the page appears.
import { el } from '../core/dom.js';
import { buildPublicFooter } from './publicFooter.js';
import { setBandHead, themedPage } from './idSurface.js';
import { buildBandHead } from './pageBand.js';
import { CONTACT_EMAIL } from './trustContent.js';
import { describeClaimHint } from './claimFlow.js';

const FILTER_FROM = 12; // a search box appears once the list is long enough to need one
const STATE_TEXT = { claimed: 'Claimed', waiting: 'Waiting for approval' };

/** Pure. The people whose name contains the typed text (case-insensitive); an empty box shows everyone. */
export function filterPeople(people, typed) {
  const q = String(typed ?? '')
    .trim()
    .toLowerCase();
  return q ? people.filter((p) => p.name.toLowerCase().includes(q)) : people;
}

export function mountClaimEventScreen(root, { api, eventToken, onMinted } = {}) {
  let destroyed = false;
  let busy = false;
  let people = [];

  const main = el('main', { attrs: { id: 'claim-main' } });
  const page = themedPage('claim-page', [
    main,
    buildPublicFooter({ companionHref: '/', companionText: 'Back to Seduh Score →' }),
  ]);
  root.replaceChildren(page);

  function show(head, children) {
    if (destroyed) return;
    setBandHead(page, head);
    main.replaceChildren(
      el('section', { className: 'claim-body site-wrap' }, [
        el('div', { className: 'claim-card' }, children),
      ]),
    );
    page.querySelector('#claim-title')?.focus();
  }
  const hero = (title, intro) =>
    buildBandHead({ title, titleId: 'claim-title', intro, kicker: 'Seduh ID', focusable: true });

  function showEnd(title, message) {
    show(hero(title), [
      el('p', { className: 'claim-message', text: message, attrs: { role: 'status' } }),
      el('p', { className: 'claim-hint' }, [
        el('span', { text: 'If this does not look right, write to ' }),
        el('a', {
          className: 'claim-link',
          text: CONTACT_EMAIL,
          attrs: { href: `mailto:${CONTACT_EMAIL}` },
        }),
        el('span', { text: '.' }),
      ]),
    ]);
  }

  async function pick(person, feedback, buttons) {
    if (busy || destroyed) return;
    busy = true;
    for (const b of buttons) b.disabled = true;
    feedback.textContent = 'One moment...';
    const result = await api.mintFromEvent(eventToken, person.key);
    if (destroyed) return;
    busy = false;
    if (result.ok) {
      onMinted?.(result.token);
      return;
    }
    feedback.textContent = describeClaimHint(result.hint);
    for (const b of buttons) b.disabled = b.dataset.state !== 'open';
  }

  function showList(roster) {
    people = roster.people;
    const feedback = el('p', {
      className: 'claim-feedback',
      attrs: { id: 'claim-event-feedback', role: 'status' },
    });
    const list = el('ul', {
      className: 'claim-names',
      attrs: { 'aria-label': 'Names from this event' },
    });
    const buttons = [];
    const draw = (typed) => {
      buttons.length = 0;
      const rows = filterPeople(people, typed);
      list.replaceChildren(
        ...(rows.length
          ? rows.map((p) => {
              const b = el('button', {
                className: 'claim-name',
                attrs: { type: 'button' },
                text: p.name,
              });
              b.dataset.state = p.state;
              if (p.state !== 'open') {
                b.disabled = true;
                b.append(el('span', { className: 'claim-name-note', text: STATE_TEXT[p.state] }));
              } else {
                b.addEventListener('click', () => pick(p, feedback, buttons));
              }
              buttons.push(b);
              return el('li', {}, [b]);
            })
          : [el('li', { className: 'claim-hint', text: 'No name matches. Check the spelling.' })]),
      );
    };
    draw('');
    const children = [];
    if (people.length >= FILTER_FROM) {
      const input = el('input', {
        className: 'claim-input',
        attrs: { type: 'search', id: 'claim-event-filter', autocomplete: 'off' },
      });
      input.addEventListener('input', () => draw(input.value));
      children.push(
        el('label', {
          className: 'claim-label',
          text: 'Search for your name',
          attrs: { for: 'claim-event-filter' },
        }),
        input,
      );
    }
    children.push(
      list,
      feedback,
      el('p', {
        className: 'claim-hint',
        text: 'Not on the list yet? If this is your first time on Seduh, your name appears once the results have been checked, usually within a day: open this same link again, it works for 30 days. Only people named in the published results are listed, so if you are not in them, ask the organiser. Choosing a name starts a claim: we email a code to the address you give, and every claim is checked before it is approved.',
      }),
    );
    const when = roster.eventDate ? ` (${roster.eventDate})` : '';
    show(
      hero(
        'Claim your Seduh ID',
        `${roster.eventName ?? 'This event'}${when}${roster.organiserName ? `, run by ${roster.organiserName}` : ''}. Tap your name.`,
      ),
      children,
    );
  }

  (async () => {
    show(hero('Claim your Seduh ID'), [
      el('p', {
        className: 'claim-message',
        text: 'Loading the list...',
        attrs: { role: 'status' },
      }),
    ]);
    const roster = await api.eventRoster(eventToken);
    if (destroyed) return;
    if (!roster.ok) {
      showEnd(
        'This link cannot be used',
        describeClaimHint(
          roster.hint === 'link_invalid' || roster.hint === 'link_expired'
            ? roster.hint
            : 'offline',
        ),
      );
      return;
    }
    if (roster.people.length === 0) {
      showEnd(
        'Nobody to claim yet',
        'No names are listed yet. Results are checked first, usually within a day: open this same link again later. It works for 30 days.',
      );
      return;
    }
    showList(roster);
  })();

  return {
    unmount() {
      destroyed = true;
      root.replaceChildren();
    },
  };
}
