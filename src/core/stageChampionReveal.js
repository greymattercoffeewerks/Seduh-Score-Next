// The champion's reveal: the label, the name, the score line and the podium line come in one after another, once.
// Call it right after a champion screen is mounted. The screen is only ever mounted for a DECIDED champion (each
// format's screen selector), so this reveals nothing the organiser has not already decided. It is decoration over
// content that is already in the DOM: nothing waits on it. A screen is updated in place on every snapshot, which
// rebuilds its nodes, so the class is dropped as soon as the sequence ends and a republish never replays it. It
// sets no timers (the champion screens are pinned to have none): if no animation runs, the class is simply
// inert, and the content is already visible. Under prefers-reduced-motion the stylesheet applies no animation at all.
// The gold line under the name draws last, so its end is the sequence's end. The arches behind the screen, when the frame
// has them, answer the result with their one sweep of light.
// Format-agnostic: it knows a container, never whose champion it is.
import { sweepArches } from './arches.js';

export const CHAMPION_REVEAL_CLASS = 'stage-champion-reveal';

// Draws the champion's nodes. The same words again leave the screen alone, and new words mid-reveal end it, so what the
// room has already seen never fades in twice.
export function drawChampion(main, nodes) {
  const markup = (list) => [...list].map((node) => node.outerHTML).join('');
  if (markup(main.children) === markup(nodes)) return;
  main.classList.remove(CHAMPION_REVEAL_CLASS);
  main.replaceChildren(...nodes);
}

export function revealChampion(main) {
  main.classList.add(CHAMPION_REVEAL_CLASS);
  const arches = main.parentElement?.querySelector(':scope > .arches');
  if (arches) sweepArches(arches);
  let done = false;
  function end() {
    if (done) return;
    done = true;
    main.classList.remove(CHAMPION_REVEAL_CLASS);
  }
  main.addEventListener('animationend', (event) => {
    if (event.target === (main.querySelector('.win-line') ?? main.lastElementChild)) end();
  });
  return main;
}
