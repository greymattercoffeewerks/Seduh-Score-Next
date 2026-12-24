// The one renderer for a community tool's compact card, the "More free community tools" strip every tool page carries
// (toolChrome.js). The Community hub itself no longer uses cards: it shows a tool rail and one detail panel
// (communityHub.js), reading the same COMMUNITY_TOOLS list.
import { el } from '../core/dom.js';

/**
 * @param {object} tool  an entry of COMMUNITY_TOOLS (communityTools.js)
 */
export function communityToolStripCard(tool) {
  const { title, eyebrow, body, href, arrowText, external } = tool;
  const attrs = { href, ...(external ? { rel: 'noopener' } : {}) };
  // The shape class sits in the same literal as the card's own class (tokenDrift.test.js reads it from here).
  return el('a', { className: 'ct-tool panel', attrs }, [
    el('span', { className: 'ct-tool-eyebrow', text: eyebrow }),
    el('span', { className: 'ct-tool-title', text: title }),
    el('span', { className: 'ct-tool-body', text: body }),
    el('span', { className: 'ct-tool-open', text: arrowText ?? `Open ${title} →` }),
  ]);
}
