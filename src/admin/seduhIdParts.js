// The small pieces the Seduh ID operator screens share: status marks, a panel with its head, a labelled control, the
// "how a person connects" drawing, and the one way a change is sent. Text only (`el()`), never innerHTML.
import { el, setBusyDisabled } from '../core/dom.js';
import { statusMark } from '../core/vocabulary.js';
import { describeAdminError } from './adminErrors.js';
import { isGateRefusal } from './gate.js';
import { ask } from './panelRequest.js';

export const MAYBE_DONE =
  'No answer came back, so it may or may not have gone through. Refresh before trying again.';

// A state is the shared mark (a shape and words, never colour alone): core/vocabulary.js.
const MARKS = { ok: 'done', warn: 'attention', mute: 'queued' };
export const mark = (text, tone = 'mute') => statusMark(MARKS[tone], text, { light: true });

export function panel(title, meta, children, { id }) {
  const heading = el('h2', { text: title, attrs: { id, tabindex: '-1' } });
  const head = el('div', { className: 'adm-card-head' }, [
    heading,
    ...(meta ? [el('span', { className: 'adm-muted', text: meta })] : []),
  ]);
  return el('section', { className: 'adm-card-panel', attrs: { 'aria-labelledby': id } }, [
    head,
    el('div', { className: 'adm-card-body' }, children),
  ]);
}

export function field(labelText, control, id) {
  control.id = id;
  control.classList.add('field-input');
  return el('div', { className: 'form-field' }, [
    el('label', { text: labelText, attrs: { for: id } }),
    control,
  ]);
}

export function select(options, placeholder) {
  return el('select', {}, [
    el('option', { text: placeholder, attrs: { value: '' } }),
    ...options.map(([value, text]) => el('option', { text, attrs: { value } })),
  ]);
}

export function button(text, onPress, { primary = false, name } = {}) {
  const node = el('button', {
    className: `btn ${primary ? 'btn-primary' : 'btn-outline'} tap-target`,
    text,
    attrs: { type: 'button', ...(name ? { 'aria-label': name } : {}) },
  });
  // aria-disabled is advisory (core/dom.js): a press on a busy or switched-off button does nothing
  node.addEventListener('click', () => {
    if (node.getAttribute('aria-disabled') !== 'true') onPress(node);
  });
  return node;
}

export const STILL_WORKING = 'Wait for the change in progress to finish, then try again.';

// One change at a time for a whole screen, the re-read after it included (`after`). Resolves 'ok', 'gate' (the console
// is checking access again), 'busy' or 'failed' (both already said). An error with no hint may have been carried out: it
// is never reported as "nothing changed", and the button stays off until the screen is read again.
export function createWriter(ctx, say) {
  let busy = false;
  return async function write(node, name, args, after) {
    if (busy) {
      say(STILL_WORKING, 'error');
      return 'busy';
    }
    busy = true;
    setBusyDisabled(node, true);
    try {
      const answer = await ask(ctx, name, args);
      if (!answer.error) {
        await after?.();
        return 'ok';
      }
      if (isGateRefusal(answer.error)) return 'gate';
      if (answer.error.hint) setBusyDisabled(node, false);
      say(answer.error.hint ? describeAdminError(answer.error) : MAYBE_DONE, 'error');
      return 'failed';
    } finally {
      busy = false;
    }
  };
}

const SVG = 'http://www.w3.org/2000/svg';
function shape(tag, attrs, text) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
}

// Fixed places for up to six boxes round the middle of a 320 by 220 drawing (no physics).
const PLACES = [
  [60, 40],
  [260, 40],
  [160, 195],
  [160, 25],
  [60, 180],
  [260, 180],
];
const short = (text) => (text.length > 16 ? `${text.slice(0, 15)}…` : text);

// The organisations a person is linked through, as a drawing AND as a list (the drawing is hidden from a screen
// reader; the list says the same). `orgs` is [{ name, detail, pending }].
export function connections(centre, orgs) {
  const boxes =
    orgs.length > PLACES.length
      ? [...orgs.slice(0, 5), { name: `+${orgs.length - 5} more` }]
      : orgs;
  const svg = shape('svg', { viewBox: '0 0 320 220', 'aria-hidden': 'true', class: 'adm-graph' });
  boxes.forEach((box, i) => {
    const [x, y] = PLACES[i];
    svg.append(shape('path', { d: `M160 110 L${x} ${y}`, class: 'adm-graph-line' }));
  });
  svg.append(
    shape('polygon', {
      points: '160,86 184,98 184,122 160,134 136,122 136,98',
      class: 'adm-graph-hex',
    }),
    shape('text', { x: 160, y: 114, class: 'adm-graph-id' }, centre),
  );
  boxes.forEach((box, i) => {
    const [x, y] = PLACES[i];
    svg.append(
      shape('rect', {
        x: x - 52,
        y: y - 15,
        width: 104,
        height: 30,
        class: box.pending ? 'adm-graph-box adm-graph-pending' : 'adm-graph-box',
      }),
      shape('text', { x, y: y + 4 }, short(box.name)),
    );
  });
  const list = el(
    'ul',
    {
      className: 'adm-graph-list',
      attrs: { 'aria-label': 'Organisations this person is linked through' },
    },
    orgs.length === 0
      ? [el('li', { text: 'Not linked through any organisation.' })]
      : orgs.map((org) =>
          el('li', {
            text: [org.name, org.detail, org.pending ? 'would be added' : '']
              .filter(Boolean)
              .join(' · '),
          }),
        ),
  );
  return el('div', { className: 'adm-connections' }, [svg, list]);
}
