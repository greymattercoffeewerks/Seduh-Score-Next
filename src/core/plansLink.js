import { el } from './dom.js';
import { describeGatingError } from './errors.js';

// Keep the organiser's draft open while they check pricing. Only a structured
// database refusal can opt in, never the wording of an error.
export function appendPlansLink(node, error) {
  if (!describeGatingError(error)) return;
  node.append(
    ' ',
    el('a', {
      className: 'plans-link',
      text: 'See plans',
      attrs: {
        href: '/pricing/',
        target: '_blank',
        rel: 'noopener',
      },
    }),
  );
}
