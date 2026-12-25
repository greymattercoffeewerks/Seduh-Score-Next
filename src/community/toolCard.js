// The one renderer for a community tool's compact card, the "More free community tools" strip every tool page carries
// (toolChrome.js). The Community hub itself no longer uses cards: it shows a tool rail and one detail panel
// (communityHub.js), reading the same COMMUNITY_TOOLS list.
import { el } from '../core/dom.js';

/**
 * @param {object} tool  an entry of COMMUNITY_TOOLS (communityTools.js)
 */
export function communityToolStripCard(tool) {
  const { title, body, href, arrowText, external } = tool;
  const attrs = { href, ...(external ? { rel: 'noopener' } : {}) };
  return el('a', { className: 'ct-tool', attrs }, [
    el('span', { className: 'ct-tool-title', text: title }),
    el('span', { className: 'ct-tool-body', text: body }),
    el('span', { className: 'ct-tool-open', text: arrowText ?? `Open ${title} →` }),
  ]);
}
