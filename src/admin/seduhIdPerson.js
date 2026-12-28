// One person with an open item (`#/seduh-id/person/<id>`): how they connect, what is recorded about them (never a
// result value, a score or a placing), and unlinking them from one organisation. The database refuses anyone without
// an open item, with the same answer as an unknown id.
import { el } from '../core/dom.js';
import { confirmDialog } from '../core/feedback.js';
import { describeAdminError } from './adminErrors.js';
import { isGateRefusal, SLOW_MESSAGE } from './gate.js';
import { ask } from './panelRequest.js';
import { pageHead } from './pageHead.js';
import { feedbackRegion, setFeedback } from './screenParts.js';
import { button, connections, createWriter, field, panel, select } from './seduhIdParts.js';
import { profileMark } from './seduhIdItems.js';
import {
  REASONS,
  label,
  personName,
  plural,
  readPersonPage,
  seduhNumber,
  shortNumber,
} from './seduhIdData.js';

export const PERSON_READ_FAILED = 'This person could not be read. Try again.';

export function mountSeduhIdPerson(host, ctx, id) {
  let disposed = false;
  const title = el('h1', { text: 'Person', attrs: { tabindex: '-1', 'data-heading': 'true' } });
  const back = el('a', {
    className: 'adm-link-inline adm-back',
    text: 'Back to Seduh ID',
    attrs: { href: '#/seduh-id' },
  });
  const feedback = feedbackRegion();
  const content = el('div', { className: 'adm-panel-body' });
  const again = button('Refresh', () => load());
  host.replaceChildren(back, pageHead('Seduh ID', title, [again]), feedback, content);
  const say = (message, tone) => setFeedback(feedback, message, tone);
  const write = createWriter(ctx, say);

  function readOnlyRow(link) {
    const formats = link.formats.map(([name, n]) => `${name} ${plural(n, 'entry', 'entries')}`);
    return el('li', { className: 'adm-item' }, [
      el('strong', { text: link.orgName }),
      el('span', { className: 'adm-muted', text: formats.join(' · ') || 'No entries yet' }),
    ]);
  }

  function unlinkRow(person, link) {
    const reason = select(REASONS, 'Choose a reason');
    const formats = link.formats.map(([name, n]) => `${name} ${plural(n, 'entry', 'entries')}`);
    const unlink = async (node) => {
      if (!reason.value) return say('Choose why you are unlinking first.', 'error');
      const sure = await confirmDialog({
        title: `Unlink from ${link.orgName}?`,
        body: `That roster entry stops belonging to ${shortNumber(person)} and will not be linked again while its phone number stays the same.`,
        confirmLabel: 'Unlink',
      });
      if (!sure || disposed) return;
      const args = { p_person: link.personId, p_reason: reason.value };
      await write(node, 'admin_identity_unlink', args, async () => {
        if (disposed) return;
        // without its last open item the person can no longer be opened: the list is the place to land
        const outcome = await load();
        if (outcome === 'gone') window.location.hash = '#/seduh-id';
        else if (outcome === 'ok') {
          setFeedback(feedback, 'Unlinked.', 'success', { focus: false });
          title.focus();
        }
      });
    };
    return el('li', { className: 'adm-item' }, [
      el('strong', { text: link.orgName }),
      el('span', { className: 'adm-muted', text: formats.join(' · ') || 'No entries yet' }),
      field('Reason for unlinking', reason, `adm-unlink-${link.personId}`),
      el('div', { className: 'adm-actions-row' }, [
        button('Unlink from this organisation', unlink, {
          name: `Unlink from this organisation, ${link.orgName}`,
        }),
      ]),
    ]);
  }

  function draw(person) {
    title.textContent = personName(person);
    const fact = (term, value) =>
      el('div', { className: 'adm-fact' }, [
        el('dt', { text: term }),
        el('dd', {}, [value instanceof Node ? value : document.createTextNode(value)]),
      ]);
    const orgs = person.links.map((link) => ({
      name: link.orgName,
      detail: link.formats.map(([name]) => name).join(', '),
    }));
    content.replaceChildren(
      panel(
        `How ${shortNumber(person)} connects`,
        'Organisations, not scores',
        [connections(person.number === null ? 'ID' : seduhNumber(person.number), orgs)],
        { id: 'adm-person-connects' },
      ),
      el('dl', { className: 'adm-facts' }, [
        fact('Seduh ID', label(person)),
        fact('Status', person.status ?? ''),
        fact('Profile', profileMark(person)),
        fact('Country', person.country ?? 'Not held'),
        fact('First recorded', person.since ?? 'Unknown'),
        fact('Entries', String(person.entries)),
      ]),
      panel(
        'Linked organisations',
        '',
        [
          person.links.length === 0
            ? el('p', { text: 'Not linked through any organisation.' })
            : el(
                'ul',
                { className: 'adm-items', attrs: { 'aria-label': 'Linked organisations' } },
                person.links.map((link) =>
                  person.openItem ? unlinkRow(person, link) : readOnlyRow(link),
                ),
              ),
          ...(person.openItem
            ? []
            : [
                el('p', {
                  className: 'adm-muted',
                  text: 'Nothing is waiting on this person, so there is nothing to change here.',
                }),
              ]),
        ],
        { id: 'adm-person-links' },
      ),
    );
  }

  // Resolves 'ok', 'gone' (no open item any more), 'gate' or 'failed'.
  async function load() {
    const answer = await ask(ctx, 'admin_identity_person', { p_id: id });
    if (disposed) return null;
    if (answer.error) {
      if (isGateRefusal(answer.error)) return 'gate';
      content.replaceChildren();
      say(answer.error.timedOut ? SLOW_MESSAGE : describeAdminError(answer.error), 'error');
      return answer.error.hint === 'identity_not_found' ? 'gone' : 'failed';
    }
    const person = readPersonPage(answer.data);
    if (!person) {
      content.replaceChildren();
      say(PERSON_READ_FAILED, 'error');
      return 'failed';
    }
    say('');
    draw(person);
    return 'ok';
  }

  load();

  return {
    unmount() {
      disposed = true;
      host.replaceChildren();
    },
  };
}
