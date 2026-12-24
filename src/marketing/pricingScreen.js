// Public pricing page (/pricing/). Static: no router, auth or Supabase. The landing
// page's pricing section links here ("Learn more") for the full tier-by-feature
// comparison. All copy and the matrix live in pricingContent.js; this file only
// builds the DOM (textContent only, like every screen here).
import { el } from '../core/dom.js';
import { buildPageHeroRings } from '../core/pageHeroRings.js';
import { buildTableSearch } from '../core/tableSearch.js';
import { buildChipFilter } from '../core/chipFilter.js';
import { buildIndexStats } from '../core/indexStats.js';
import { buildPublicFooter } from './publicFooter.js';
import { buildPublicHeader } from './publicHeader.js';
import { bndAmount, estimateUsd, fetchUsdPerBnd } from './fxEstimate.js';
import { FAQ, FEATURE_GROUPS, STATE_WORDS, TIERS } from './pricingContent.js';

const GLYPHS = { yes: '✓', no: '—', soon: '○' };

function buildHero() {
  return el(
    'section',
    {
      className: 'pricing-hero page-hero page-hero-compact',
      attrs: { 'aria-labelledby': 'pricing-title' },
    },
    [
      el('div', { className: 'page-hero-grid', attrs: { 'aria-hidden': 'true' } }),
      buildPageHeroRings(),
      el('p', { className: 'page-hero-kicker', text: 'Seduh Score / Pricing' }),
      el('h1', { id: 'pricing-title' }, [
        document.createTextNode('Pricing, stated '),
        el('span', { text: 'plainly.' }),
      ]),
      el('p', {
        className: 'page-hero-intro',
        text: 'Three tiers. Start free, pay once for a single competition, or take the year. Every price is in Brunei dollars.',
      }),
      buildIndexStats(
        TIERS.map((tier) => {
          const amount = bndAmount(tier.price);
          return amount === null
            ? { value: tier.price, label: tier.name }
            : {
                value: String(amount),
                label: `BND ${tier.suffix === 'per year' ? 'per year' : 'per event'}`,
              };
        }),
      ),
    ],
  );
}

function stateCell(cell, tier) {
  const td = el('td', {
    className: `pricing-cell pricing-cell-${cell.state}`,
    attrs: { role: 'cell', 'data-label': tier.name },
  });
  if (cell.state === 'text') {
    td.append(el('span', { className: 'pricing-cell-text', text: cell.text }));
    return td;
  }
  td.append(
    el('span', {
      className: 'pricing-glyph',
      text: GLYPHS[cell.state],
      attrs: { 'aria-hidden': 'true' },
    }),
    el('span', {
      className: `pricing-cell-word${cell.state === 'soon' ? ' tag tag-dashed' : ''}`,
      text: STATE_WORDS[cell.state],
    }),
  );
  return td;
}

function featureRow([name, description, cells]) {
  const nameBlock = [el('span', { className: 'pricing-feature-name', text: name })];
  if (description) {
    nameBlock.push(el('span', { className: 'pricing-feature-desc', text: description }));
  }
  return el(
    'tr',
    { className: 'pricing-row panel', attrs: { role: 'row', 'data-search-row': '' } },
    [
      el(
        'th',
        { className: 'pricing-feature', attrs: { scope: 'row', role: 'rowheader' } },
        nameBlock,
      ),
      ...cells.map((cell, i) => stateCell(cell, TIERS[i])),
    ],
  );
}

const slug = (text) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

function groupBody(group) {
  return el(
    'tbody',
    {
      className: 'pricing-group',
      attrs: { role: 'rowgroup', 'data-search-group': '', 'data-chip': slug(group.title) },
    },
    [
      el('tr', { className: 'pricing-group-row', attrs: { role: 'row' } }, [
        el('th', {
          className: 'pricing-group-title',
          text: group.title,
          attrs: { colspan: String(TIERS.length + 1), scope: 'rowgroup', role: 'rowheader' },
        }),
      ]),
      ...group.rows.map(featureRow),
    ],
  );
}

// A tier's column head: its name, price, the CTA. The USD estimate slot is filled in later (showUsdEstimates).
function tierHead(tier) {
  const priceLine = [document.createTextNode(tier.price)];
  if (tier.suffix) {
    priceLine.push(
      document.createTextNode(' '),
      el('span', { className: 'pricing-price-suffix', text: tier.suffix }),
    );
  }
  return el(
    'th',
    {
      className: `pricing-head-tier${tier.featured ? ' pricing-head-tier-featured' : ''}`,
      attrs: { scope: 'col', role: 'columnheader' },
    },
    [
      el('span', { className: 'pricing-tier-name', text: tier.name }),
      el('span', { className: 'pricing-tier-price tabular-nums' }, priceLine),
      ...(bndAmount(tier.price) !== null
        ? [
            el('span', {
              className: 'pricing-tier-usd',
              attrs: { 'data-bnd': String(bndAmount(tier.price)), hidden: '' },
            }),
          ]
        : [
            // No price to convert: an empty line of the same height, shown with the others, so the buttons line up.
            el('span', {
              className: 'pricing-tier-usd pricing-tier-usd-spacer',
              attrs: { hidden: '', 'aria-hidden': 'true' },
            }),
          ]),
      el(
        'a',
        {
          className: 'pricing-cta action action-primary btn-bevel',
          attrs: { href: tier.cta.href },
        },
        [
          document.createTextNode(tier.cta.text),
          el('span', { className: 'sr-only', text: ` — ${tier.name}` }),
        ],
      ),
    ],
  );
}

// A row of prose, one cell per tier ("In a line", the founding rate, the archive rule). Rows with nothing for a tier
// leave its cell empty, never invented.
function proseRow(label, className, pick) {
  return el(
    'tr',
    { className: 'pricing-row panel', attrs: { role: 'row', 'data-search-row': '' } },
    [
      el('th', { className: 'pricing-feature', attrs: { scope: 'row', role: 'rowheader' } }, [
        el('span', { className: 'pricing-feature-name', text: label }),
      ]),
      ...TIERS.map((tier) => {
        const value = pick(tier);
        return el(
          'td',
          {
            className: 'pricing-cell pricing-cell-text',
            attrs: { role: 'cell', 'data-label': tier.name },
          },
          [value ? el('span', { className, text: value }) : null].filter(Boolean),
        );
      }),
    ],
  );
}

function buildMatrix() {
  const head = el('thead', { attrs: { role: 'rowgroup' } }, [
    el('tr', { className: 'pricing-head-row', attrs: { role: 'row' } }, [
      el('th', {
        className: 'pricing-head-feature',
        attrs: { scope: 'col', role: 'columnheader' },
        text: 'Feature',
      }),
      ...TIERS.map(tierHead),
    ]),
  ]);
  const summary = el(
    'tbody',
    { className: 'pricing-group', attrs: { role: 'rowgroup', 'data-search-group': '' } },
    [proseRow('In a line', 'pricing-tier-summary', (tier) => tier.summary)],
  );
  const closing = el(
    'tbody',
    { className: 'pricing-group', attrs: { role: 'rowgroup', 'data-search-group': '' } },
    [
      ...(TIERS.some((tier) => tier.founding)
        ? [proseRow('Founding rate', 'pricing-tier-founding', (tier) => tier.founding)]
        : []),
      proseRow('Results archive', 'pricing-tier-note', (tier) => tier.note),
    ],
  );
  const table = el(
    'table',
    { className: 'pricing-table', attrs: { role: 'table', 'aria-label': 'Features by tier' } },
    [head, summary, ...FEATURE_GROUPS.map(groupBody), closing],
  );
  const filters = buildChipFilter({
    scope: table,
    label: 'Show one group of features',
    chips: FEATURE_GROUPS.map((group) => ({ value: slug(group.title), label: group.title })),
  });
  return el(
    'section',
    { className: 'pricing-compare', attrs: { 'aria-labelledby': 'pricing-compare-title' } },
    [
      el('h2', { id: 'pricing-compare-title', className: 'sr-only', text: 'Compare the tiers' }),
      el('p', {
        className: 'pricing-lede',
        text: 'This is how each tier is set out, and we are switching the limits on step by step. Included means it works in the product today. Coming soon means it is planned and not switched on yet.',
      }),
      el('div', { className: 'pricing-bar' }, [
        buildTableSearch({
          scope: table,
          label: 'Search the features',
          placeholder: 'Search features, e.g. BTC or registration',
          noun: 'features',
        }),
        filters,
      ]),
      el('div', { className: 'pricing-table-wrap' }, [table]),
      el('p', {
        className: 'pricing-footnote',
        text: 'All prices in Brunei dollars · billed through Grey Matter Coffee Werks.',
      }),
      el('p', {
        className: 'pricing-footnote pricing-fx-note',
        attrs: { hidden: '' },
        text: 'USD figures are estimates from a daily exchange rate (rates by open.er-api.com). You are always charged in Brunei dollars.',
      }),
    ],
  );
}

function buildFaq() {
  return el(
    'section',
    { className: 'pricing-faq', attrs: { 'aria-labelledby': 'pricing-faq-title' } },
    [
      el('p', { className: 'pricing-kicker', text: 'Good to know' }),
      el('h2', { id: 'pricing-faq-title', text: 'Questions.' }),
      el(
        'div',
        { className: 'pricing-faq-list' },
        FAQ.map(({ question, answer }) =>
          el('div', { className: 'pricing-faq-item' }, [
            el('h3', { text: question }),
            el('p', { text: answer }),
          ]),
        ),
      ),
    ],
  );
}

function buildClosing() {
  return el(
    'section',
    { className: 'pricing-closing', attrs: { 'aria-labelledby': 'pricing-closing-title' } },
    [
      el('h2', { id: 'pricing-closing-title', text: 'Not sure which tier fits?' }),
      el('p', { text: 'Tell us about your event and we will point you at the right one.' }),
      el('a', {
        className: 'pricing-cta action action-primary btn-bevel',
        attrs: { href: '/start/' },
        text: 'Request access',
      }),
    ],
  );
}

export function mountPricingScreen(root) {
  root.replaceChildren(
    // The header and footer sit beside <main>, not inside it, so they are the page's
    // banner and contentinfo landmarks.
    el('div', { className: 'pricing-page', attrs: { 'data-surface': 'stage' } }, [
      buildPublicHeader({ active: 'pricing' }),
      el('main', { className: 'pricing-main' }, [
        buildHero(),
        buildMatrix(),
        buildFaq(),
        buildClosing(),
      ]),
      buildPublicFooter({
        companionHref: '/community/',
        companionText: 'Community Tools →',
      }),
    ]),
  );
  void showUsdEstimates(root);
}

// Fills in the USD estimates once the rate arrives. No rate, no estimate: the page stays exactly as it was.
export async function showUsdEstimates(root, fetchRate = fetchUsdPerBnd) {
  const rate = await fetchRate();
  if (!rate) return;
  for (const node of root.querySelectorAll('.pricing-tier-usd-spacer')) {
    node.textContent = '\u00a0';
    node.hidden = false;
  }
  for (const node of root.querySelectorAll('.pricing-tier-usd:not(.pricing-tier-usd-spacer)')) {
    const text = estimateUsd(Number(node.dataset.bnd), rate);
    if (!text) continue;
    node.textContent = text;
    node.hidden = false;
  }
  const founding = root.querySelector('.pricing-tier-founding');
  const foundingBnd = bndAmount(founding?.textContent);
  const foundingText = founding && estimateUsd(foundingBnd, rate);
  if (foundingText)
    founding.textContent = founding.textContent.replace(/\.\s*$/, '') + ` (${foundingText}).`;
  const note = root.querySelector('.pricing-fx-note');
  if (note) note.hidden = false;
}
