// The organiser's "Seduh ID claim link" card under an event (spec: EVENT-CLAIM-LINK-SPEC.md). Format-agnostic. Collapsed until
// opened (one database read per OPEN card, never per row). It makes ONE reusable link and QR code for the event's published
// results; the competitor opens it, taps their name and claims. The raw link is shown once, in this screen's memory only.
import { el } from './dom.js';
import { copyText } from './clipboard.js';
import { buildQrBlock } from './qrBlock.js';
import {
  EVENT_CLAIM_WARNING,
  WHATSAPP_NOTE,
  describeEventClaimError,
  eventClaimLinkUrl,
  eventWhatsappShareUrl,
  fetchEventClaimLinkStatus,
  issueEventClaimLink,
  revokeEventClaimLink,
  sendClaimInvites,
} from './seduhClaim.js';

const dateWords = (d) =>
  d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** Pure. One sentence for the card's state. */
export function eventClaimStateText(status) {
  if (!status.canIssue) return 'Available once the results are published.';
  const who = status.listed === 1 ? '1 person' : `${status.listed} people`;
  if (status.state === 'open' && status.expiresAt)
    return `A link is open until ${dateWords(status.expiresAt)}. ${who} can find their name.`;
  if (status.state === 'expired') return 'The last link has expired. Make a new one.';
  return `No link yet. ${who} would be listed.${status.invites > 0 ? ` ${status.invites === 1 ? '1 registrant asked' : `${status.invites} registrants asked`} to be emailed the link.` : ''}`;
}

/** Pure. What happened to the invite emails. */
export function mailedText(mailed) {
  if (mailed.error) return `The link is ready, but the emails were not sent: ${mailed.error}`;
  const sent = mailed.sent === 1 ? '1 email sent' : `${mailed.sent} emails sent`;
  return mailed.failed > 0
    ? `${sent}. ${mailed.failed} could not be sent; make a new link and email again to retry.`
    : `${sent}.`;
}

export function buildEventClaimCard(
  event,
  { origin = globalThis.location?.origin ?? '', api = {} } = {},
) {
  if (!event || event.is_test) return null;
  const fetchStatus = api.fetchStatus ?? fetchEventClaimLinkStatus;
  const issue = api.issue ?? issueEventClaimLink;
  const invite = api.invite ?? sendClaimInvites;
  const revoke = api.revoke ?? revokeEventClaimLink;
  const body = el('div', { className: 'event-claim-body' });
  const details = el('details', { className: 'event-claim' }, [
    el('summary', { className: 'event-claim-summary', text: 'Seduh ID claim link' }),
    body,
  ]);
  let loaded = false;
  let issued = null; // { url } while the raw link is on screen

  const message = (text) => el('p', { className: 'stage-meta', text, attrs: { role: 'status' } });
  const fail = (error) =>
    body.replaceChildren(message(describeEventClaimError(error)), retryButton());
  function retryButton() {
    const b = el('button', {
      className: 'action action-outline',
      text: 'Try again',
      attrs: { type: 'button' },
    });
    b.addEventListener('click', load);
    return b;
  }

  function showIssued() {
    const status = el('p', { className: 'stage-meta', attrs: { role: 'status' } });
    const input = el('input', {
      className: 'event-claim-input',
      attrs: { type: 'text', readonly: '', value: issued.url, 'aria-label': 'Event claim link' },
    });
    const copy = el('button', {
      className: 'action action-primary',
      text: 'Copy link',
      attrs: { type: 'button' },
    });
    copy.addEventListener('click', async () => {
      status.textContent = (await copyText(issued.url))
        ? 'Copied.'
        : 'Could not copy. Select the link and copy it.';
    });
    const wa = el('a', {
      className: 'action action-outline',
      text: 'Share on WhatsApp',
      attrs: {
        href: eventWhatsappShareUrl(issued.url, event.name),
        target: '_blank',
        rel: 'noopener noreferrer',
      },
    });
    const done = el('button', {
      className: 'action action-outline',
      text: 'Done',
      attrs: { type: 'button' },
    });
    done.addEventListener('click', () => {
      issued = null;
      load();
    });
    body.replaceChildren(
      ...[
        issued.mailed ? message(mailedText(issued.mailed)) : null,
        el('p', { className: 'people-claim-warning', text: EVENT_CLAIM_WARNING }),
        input,
        el('div', { className: 'people-actions' }, [copy, wa, done]),
        status,
        el('p', { className: 'stage-meta', text: WHATSAPP_NOTE }),
        buildQrBlock({
          url: issued.url,
          caption: 'Show this code on the projector or at check-in',
          label: 'seduhscore.com/id/claim',
        }),
      ].filter(Boolean),
    );
  }

  async function make(button, withInvites = false) {
    button.disabled = true;
    try {
      const token = await issue(event.id);
      issued = { url: eventClaimLinkUrl(token, origin), mailed: null };
      if (withInvites) {
        try {
          issued.mailed = await invite(event.id, token);
        } catch (error) {
          issued.mailed = { error: describeEventClaimError(error) };
        }
      }
      showIssued();
    } catch (error) {
      fail(error);
    }
  }

  async function load() {
    body.replaceChildren(message('Loading...'));
    try {
      const status = await fetchStatus(event.id);
      const children = [message(eventClaimStateText(status))];
      if (status.canIssue) {
        const again = status.state === 'open' ? 'Make a new link' : 'Make claim link';
        const people = status.invites === 1 ? '1 person' : `${status.invites} people`;
        const makeBtn = el('button', {
          className: 'action action-primary',
          text: status.invites > 0 ? `${again} and email ${people}` : again,
          attrs: { type: 'button' },
        });
        makeBtn.addEventListener('click', () => make(makeBtn, status.invites > 0));
        const row = [makeBtn];
        if (status.invites > 0) {
          const only = el('button', {
            className: 'action action-outline',
            text: `${again} only`,
            attrs: { type: 'button' },
          });
          only.addEventListener('click', () => make(only, false));
          row.push(only);
        }
        if (status.state === 'open') {
          const cancel = el('button', {
            className: 'action action-outline',
            text: 'Cancel link',
            attrs: { type: 'button' },
          });
          cancel.addEventListener('click', async () => {
            cancel.disabled = true;
            try {
              await revoke(event.id);
              load();
            } catch (error) {
              fail(error);
            }
          });
          row.push(cancel);
        }
        children.push(el('div', { className: 'people-actions' }, row));
      }
      body.replaceChildren(...children);
    } catch (error) {
      fail(error);
    }
  }

  details.addEventListener('toggle', () => {
    if (details.open && !loaded) {
      loaded = true;
      load();
    }
  });
  return details;
}
