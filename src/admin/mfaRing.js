// The ring in the top bar: a 28px ring that empties as the 60-minute second-factor window runs down, and its time.
// Information only (see mfaClock.js). At five minutes it turns to the warning colour and says "Verify again soon"; at
// zero it calls `onExpired` once, which makes the console ask the database (the ordinary gate-refused path).
import { el } from '../core/dom.js';
import { totpStartMs, windowState } from './mfaClock.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const RADIUS = 12;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

function circle(className) {
  const node = document.createElementNS(SVG_NS, 'circle');
  node.setAttribute('class', className);
  node.setAttribute('cx', '14');
  node.setAttribute('cy', '14');
  node.setAttribute('r', String(RADIUS));
  node.setAttribute('fill', 'none');
  return node;
}

// Draws nothing until the session has been read, and nothing at all when the token carries no TOTP time.
export function mountMfaRing({ client, onExpired, now = () => Date.now(), tickMs = 1000 }) {
  const track = circle('adm-ring-track');
  const arc = circle('adm-ring-arc');
  arc.setAttribute('stroke-dasharray', String(CIRCUMFERENCE));
  arc.setAttribute('transform', 'rotate(-90 14 14)');
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 28 28');
  svg.setAttribute('aria-hidden', 'true');
  svg.append(track, arc);
  const text = el('span', { className: 'adm-ring-text', attrs: { 'aria-hidden': 'true' } });
  // role=img with a name that changes once a minute: nothing is announced, and the time is there when it is looked at.
  const node = el('span', { className: 'adm-ring', attrs: { role: 'img' } }, [svg, text]);
  node.hidden = true;

  let timer = null;
  let stopped = false;
  let startMs = null;
  let expiredCalled = false;
  let first = true;
  let lastLabel = '';

  function draw() {
    const state = windowState(startMs, now());
    arc.setAttribute(
      'stroke-dashoffset',
      String(state.over ? 0 : CIRCUMFERENCE * (1 - state.fraction)),
    );
    node.dataset.tone = state.over ? 'over' : state.warn ? 'warn' : 'ok';
    text.textContent = state.over
      ? 'Verify again'
      : state.warn
        ? `Verify again soon · ${state.clock}`
        : `Verified · ${state.clock} left`;
    const label = state.over
      ? 'Second factor expired. Verify again.'
      : state.warn
        ? `Second factor: verify again soon, ${state.minutes} minutes left`
        : `Second factor verified, ${state.minutes} minutes left`;
    if (label !== lastLabel) {
      node.setAttribute('aria-label', label);
      lastLabel = label;
    }
    // A window that is already over when the ring first draws (a clock that is ahead, a token about to be refused)
    // only SAYS so: acting on it would remount the console, whose new ring would act again. Only a window that
    // runs out while the console is open asks the console to check.
    const wasFirst = first;
    first = false;
    if (state.over && !wasFirst && !expiredCalled) {
      expiredCalled = true;
      clearInterval(timer);
      onExpired?.();
    }
  }

  (async () => {
    let token = null;
    try {
      const { data } = await client.auth.getSession();
      token = data?.session?.access_token ?? null;
    } catch {
      token = null;
    }
    if (stopped) return;
    startMs = totpStartMs(token);
    if (startMs === null) return;
    node.hidden = false;
    draw();
    if (!windowState(startMs, now()).over) timer = setInterval(draw, tickMs);
  })();

  return {
    node,
    destroy() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
