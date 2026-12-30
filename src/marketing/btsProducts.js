// Behind the Seduh has one page and two products: Seduh Score (the build log) and Seduh Sessions. This puts a tab
// row above the page body so each product reads on its own, and keeps the hero scoreboard in step. The page is
// complete static HTML without it (Score, then Sessions, stacked), so nothing here is needed to read it.
//
// Address: `#sessions` opens Sessions; any other hash (a chapter id) or none opens Score. The reader in bts.js owns
// chapter hashes, so a chapter link inside Score never needs this module.
import { buildTablist } from '../core/tablist.js';

const PRODUCTS = [
  { id: 'score', label: 'Score' },
  { id: 'sessions', label: 'Sessions' },
];

export function mountBtsProducts(root, win = root.ownerDocument.defaultView) {
  const panel = root.querySelector('[data-bts-products-panel]');
  if (!panel) return null;
  const parts = (id) => [...panel.querySelectorAll(`[data-bts-product="${id}"]`)];
  if (!PRODUCTS.every((p) => parts(p.id).length > 0)) return null;
  const boards = {
    score: root.querySelector('.bts-board:not([data-bts-board])'),
    sessions: root.querySelector('[data-bts-board="sessions"]'),
  };

  const hashId = () => (win && win.location ? win.location.hash.slice(1) : '');
  let current = hashId() === 'sessions' ? 'sessions' : 'score';

  function show(id) {
    current = id;
    root.dataset.btsView = id;
    for (const p of PRODUCTS) {
      for (const part of parts(p.id)) part.hidden = p.id !== id;
      if (boards[p.id]) boards[p.id].hidden = p.id !== id;
    }
  }

  const tabs = buildTablist({
    idBase: 'bts-product',
    label: 'Product',
    tabs: PRODUCTS,
    selected: current,
    panel,
    onSelect: (id) => {
      show(id);
      // Keep the address in step so Sessions is a link. Score has no hash of its own (its chapters do), so
      // leaving Sessions only clears the hash.
      if (!win || !win.history) return;
      const want =
        id === 'sessions'
          ? '#sessions'
          : hashId() === 'sessions'
            ? win.location.pathname + win.location.search
            : null;
      if (want === null) return;
      try {
        win.history.replaceState(null, '', want);
      } catch {
        // A sandboxed frame can refuse; the tab still works.
      }
    },
  });
  tabs.list.classList.add('bts-products');
  panel.before(tabs.list);
  show(current);

  // The skip link points into Score; from Sessions it would aim at a hidden heading, so it opens Score first.
  const skip = root.querySelector('.bts-skip');
  if (skip)
    skip.addEventListener('click', () => current !== 'score' && tabs.select('score', false));

  // A #sessions link scrolled to the stacked page before Score was hidden; bring the tab row back into view.
  if (current === 'sessions' && win) {
    win.requestAnimationFrame?.(() => tabs.list.scrollIntoView?.({ block: 'start' }));
  }

  const onHash = () => {
    const id = hashId() === 'sessions' ? 'sessions' : 'score';
    if (id !== current) {
      show(id);
      tabs.select(id, false);
    }
  };
  if (win) win.addEventListener('hashchange', onHash);
  return {
    select: (id) => tabs.select(id, false),
    destroy: () => win && win.removeEventListener('hashchange', onHash),
  };
}
