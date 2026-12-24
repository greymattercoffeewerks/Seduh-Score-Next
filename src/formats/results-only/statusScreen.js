import { el } from '../../core/dom.js';
import { goToHash } from '../../core/navigation.js';
import { buildSheetLink, createCardFeedback } from '../../core/publishCardKit.js';
import { unpublishEventResults } from '../../core/publicResults.js';
import { raceTimeout, DEFAULT_LOAD_TIMEOUT_MS } from '../../core/timeout.js';
import { renderResultsOnlyEntry } from './entryScreen.js';
import { submitResultsOnly } from './entryClient.js';
import { statusWords, LABEL_ORGANISER_REPORTED } from './words.js';

export function mountResultsOnlyEntry(
  root,
  { client, orgName, orgId, signal, eventId = null },
  initial,
  onSaved,
) {
  renderResultsOnlyEntry(root, {
    orgName,
    initial,
    now: () => new Date().toISOString(),
    submit: (event, placings, consent) =>
      submitResultsOnly(client, orgId, eventId, event, placings, consent),
    onSubmitted: (response) => {
      if (signal?.aborted) return;
      if (onSaved) onSaved();
      else goToHash('#/events/' + response.eventId);
    },
  });
}

async function readStatus({ client, orgId, eventId }) {
  const { data: row, error } = await client
    .from('results_only_submissions')
    .select('event_name,event_date,venue,city,competition_name,placings,status,review_note')
    .eq('org_id', orgId)
    .eq('event_id', eventId)
    .single();
  if (error) throw error;
  if (row.status !== 'approved') return { row, published: false };
  const result = await client
    .from('public_results')
    .select('event_id')
    .eq('event_id', eventId)
    .maybeSingle();
  if (result.error) throw result.error;
  return { row, published: !!result.data };
}

function button(text, action) {
  const node = el('button', {
    text,
    className: 'btn btn-outline tap-target',
    attrs: { type: 'button' },
  });
  node.onclick = action;
  return node;
}

export function mountResultsOnlyStatus(root, props) {
  const { event, orgName, eventId, orgId, client, signal } = props;
  const feedback = createCardFeedback();
  const title = el('h1', { text: event.name });
  const card = el('section', { className: 'card ro-section' });
  const screen = el('div', { className: 'ro-entry ro-stack' }, [
    el('a', { text: '← Events', className: 'ro-source tap-target', attrs: { href: '#/events' } }),
    el('header', {}, [
      el('p', { text: orgName, className: 'ro-source' }),
      title,
      el('p', { text: LABEL_ORGANISER_REPORTED }),
    ]),
    feedback.element,
    card,
  ]);
  root.replaceChildren(screen);
  if (event.is_test) {
    card.append(
      el('strong', {
        className: 'is-test-banner',
        text: 'TEST EVENT — results cannot be published.',
      }),
    );
    return;
  }
  async function load(message = '', tone = 'success') {
    feedback.element.classList.remove('sr-only');
    card.replaceChildren();
    feedback.say('Loading submission…');
    try {
      const { row, published } = await raceTimeout(readStatus(props), DEFAULT_LOAD_TIMEOUT_MS);
      if (signal?.aborted) return;
      title.textContent = row.event_name;
      const heading = published
        ? 'Published'
        : row.status === 'approved'
          ? 'Unpublished'
          : statusWords(row.status);
      card.append(el('h2', { text: heading }));
      if (row.status === 'submitted')
        card.append(
          el('p', { text: 'The platform owner reviews a first submission before it goes public.' }),
        );
      if (row.status === 'rejected' && row.review_note)
        card.append(el('p', { text: row.review_note }));
      if (published) {
        card.append(
          buildSheetLink(eventId, 'View public results'),
          button('Unpublish', async () => {
            card.replaceChildren();
            feedback.element.classList.remove('sr-only');
            feedback.say('Unpublishing…');
            try {
              await raceTimeout(
                unpublishEventResults(orgId, eventId, client),
                DEFAULT_LOAD_TIMEOUT_MS,
              );
              if (!signal?.aborted) void load('Results unpublished.');
            } catch {
              if (!signal?.aborted)
                void load('Could not confirm unpublishing. Check the current status.', 'error');
            }
          }),
        );
      } else if (['submitted', 'approved', 'rejected'].includes(row.status)) {
        if (row.status === 'approved')
          card.append(el('p', { text: 'These results are no longer public.' }));
        card.append(
          button('Edit and resubmit', () =>
            mountResultsOnlyEntry(root, props, row, () => {
              root.replaceChildren(screen);
              void load();
            }),
          ),
        );
      }
      feedback.element.classList.toggle('sr-only', !message);
      feedback.say(message || statusWords(row.status), message ? tone : undefined);
    } catch {
      if (signal?.aborted) return;
      feedback.say('Could not load this submission. Please try again.', 'error');
      card.replaceChildren(button('Try again', () => load()));
    }
  }
  void load();
}
