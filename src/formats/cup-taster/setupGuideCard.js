// The draw side of setupGuide.js: the "Get ready" card on the event dashboard and the Back/Next strip that sits under the
// heading of each setup screen, so an organiser is led stage plan, roster, heats without hunting for the next link.
import { el } from '../../core/dom.js';
import { deriveSetupSteps, neighbours } from './setupGuide.js';

// The dashboard card. Once every setup step is done it shrinks to one line, because the organiser has moved on to running
// the event and a four-row list would only push the stages down.
export function buildSetupGuideCard({ eventId, stages, hasHeatsFlags, entryCount }) {
  const { steps, ready, current } = deriveSetupSteps({
    eventId,
    stages,
    hasHeatsFlags,
    entryCount,
  });
  if (ready) {
    return el(
      'section',
      {
        className: 'setup-guide setup-guide--ready',
        attrs: { 'data-tour': 'ct-guide', 'aria-labelledby': 'setup-guide-h' },
      },
      [
        el('h2', { id: 'setup-guide-h', text: 'Setup is complete' }),
        el('p', {
          className: 'stage-meta',
          text: 'Stages planned, competitors added, heats drawn. Open a stage below to run it.',
        }),
      ],
    );
  }
  const items = steps.slice(0, 3).map((step, i) =>
    el(
      'li',
      {
        className: 'setup-guide-step',
        attrs: {
          'data-state': step.done ? 'done' : 'todo',
          ...(step.key === current ? { 'aria-current': 'step' } : {}),
        },
      },
      [
        el('span', { className: 'setup-guide-mark', text: step.done ? 'Done' : `${i + 1}.` }),
        el('a', { text: step.label, attrs: { href: step.href } }),
        el('span', { className: 'stage-meta', text: step.detail }),
      ],
    ),
  );
  return el(
    'section',
    {
      className: 'setup-guide',
      attrs: { 'data-tour': 'ct-guide', 'aria-labelledby': 'setup-guide-h' },
    },
    [
      el('h2', { id: 'setup-guide-h', text: 'Get ready to run' }),
      el('p', {
        className: 'stage-meta',
        text: 'Three steps before the first heat. Each one opens its own page.',
      }),
      el('ol', { className: 'setup-guide-steps' }, items),
    ],
  );
}

// A "Step 2 of 4 · Competitors" strip with Back and Next links. Static (no reads): the next screen shows the real state.
export function buildGuideNav({ eventId, key }) {
  const { steps } = deriveSetupSteps({ eventId });
  const { index, total, back, next } = neighbours(steps, key);
  if (index < 0) return null;
  // The last step is the stage page where heats are drawn and started; from the roster it is reached via the dashboard.
  const hrefFor = (step) =>
    step.key === 'heats' || step.key === 'start' ? `#/events/${eventId}` : step.href;
  const links = [];
  if (back)
    links.push(
      el('a', {
        className: 'btn btn-outline tap-target',
        text: `Back: ${back.label}`,
        attrs: { href: hrefFor(back) },
      }),
    );
  // The last step (starting a heat) happens on the heat itself, so there is no Next out of the heats page.
  if (next && next.key !== 'start')
    links.push(
      el('a', {
        className: 'btn btn-outline tap-target',
        text: `Next: ${next.label}`,
        attrs: { href: hrefFor(next) },
      }),
    );
  return el(
    'nav',
    {
      className: 'setup-guide-nav',
      attrs: { 'aria-label': 'Setup steps', 'data-tour': 'ct-guide-nav' },
    },
    [
      el('p', {
        className: 'stage-meta',
        text: `Step ${index + 1} of ${total} · ${steps[index].label}`,
      }),
      el('div', { className: 'setup-guide-nav-links' }, links),
    ],
  );
}
