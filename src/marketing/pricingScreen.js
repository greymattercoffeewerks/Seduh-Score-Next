// Public pricing page (/pricing/). Static: no router, auth or Supabase. The landing
// page's pricing section links here ("Learn more") for the full tier-by-feature
// comparison. All copy and the matrix live in pricingContent.js; this file only
// builds the DOM (textContent only, like every screen here).
import { el } from '../core/dom.js';
import { buildTableSearch } from '../core/tableSearch.js';
import { buildChipFilter } from '../core/chipFilter.js';
import { buildPublicFooter } from './publicFooter.js';
import { buildPageBand } from './pageBand.js';
import { bndAmount, estimateUsd, fetchUsdPerBnd } from './fxEstimate.js';
import { FAQ, FEATURE_GROUPS, STATE_WORDS, TIERS } from './pricingContent.js';

const GLYPHS = { yes: '✓', no: '—', soon: '○' };

// "BND $25 one-time": the price and what it covers, built the same way in the band and in the table's column heads.
function priceLine(tier) {
  return [
    document.createTextNode(tier.price),
    ...(tier.suffix
      ? [
          document.createTextNode(' '),
          el('span', { className: 'pricing-price-suffix', text: tier.suffix }),
        ]
      : []),
  ];
}

// The three tiers, on the band: what each one costs, who it is for and the way in. The USD estimate and the founding
// rate's own estimate are filled in later (showUsdEstimates).
function tierColumn(tier) {
  const bnd = bndAmount(tier.price);
  return el('li', { className: 'pricing-tier', attrs: { 'data-tier': tier.id } }, [
    el('h2', { className: 'pricing-tier-name', text: tier.name }),
    el('p', { className: 'pricing-tier-price tabular-nums' }, priceLine(tier)),
    ...(bnd === null
      ? []
      : [
          el('p', {
            className: 'pricing-tier-usd tabular-nums',
            attrs: { 'data-bnd': String(bnd), hidden: '' },
          }),
        ]),
    el('p', { className: 'pricing-tier-summary', text: tier.summary }),
    ...(tier.founding
      ? [el('p', { className: 'pricing-tier-founding', text: tier.founding })]
      : []),
    el(
      'a',
      {
        className: `pricing-cta action btn-bevel ${tier.featured ? 'action-primary' : 'action-outline'}`,
        attrs: { href: tier.cta.href },
      },
      [
        document.createTextNode(tier.cta.text),
        el('span', { className: 'sr-only', text: `, ${tier.name}` }),
      ],
    ),
  ]);
}

function buildBand() {
  return buildPageBand({
    active: 'pricing',
    title: 'Pricing, stated plainly.',
    titleId: 'pricing-title',
    intro:
      'Three tiers. Start free, pay once for a single competition, or take the year. Every price is in Brunei dollars.',
    children: [el('ul', { className: 'pricing-tiers site-wrap' }, TIERS.map(tierColumn))],
  });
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
  return el('tr', { className: 'pricing-row', attrs: { role: 'row', 'data-search-row': '' } }, [
    el(
      'th',
      { className: 'pricing-feature', attrs: { scope: 'row', role: 'rowheader' } },
      nameBlock,
    ),
    ...cells.map((cell, i) => stateCell(cell, TIERS[i])),
  ]);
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

// A tier's column head: only its name and price. The band above carries the rest.
function tierHead(tier) {
  return el(
    'th',
    { className: 'pricing-head-tier', attrs: { scope: 'col', role: 'columnheader' } },
    [
      el('span', { className: 'pricing-head-name', text: tier.name }),
      el('span', { className: 'pricing-head-price tabular-nums' }, priceLine(tier)),
    ],
  );
}

// The archive rule in full, one cell per tier.
function archiveRow() {
  return el('tr', { className: 'pricing-row', attrs: { role: 'row', 'data-search-row': '' } }, [
    el('th', { className: 'pricing-feature', attrs: { scope: 'row', role: 'rowheader' } }, [
      el('span', { className: 'pricing-feature-name', text: 'Results archive' }),
    ]),
    ...TIERS.map((tier) =>
      el(
        'td',
        {
          className: 'pricing-cell pricing-cell-text',
          attrs: { role: 'cell', 'data-label': tier.name },
        },
        [el('span', { className: 'pricing-tier-note', text: tier.note })],
      ),
    ),
  ]);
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
  const closing = el(
    'tbody',
    { className: 'pricing-group', attrs: { role: 'rowgroup', 'data-search-group': '' } },
    [archiveRow()],
  );
  const table = el(
    'table',
    { className: 'pricing-table', attrs: { role: 'table', 'aria-label': 'Features by tier' } },
    [head, ...FEATURE_GROUPS.map(groupBody), closing],
  );
  const filters = buildChipFilter({
    scope: table,
    label: 'Show one group of features',
    chips: FEATURE_GROUPS.map((group) => ({ value: slug(group.title), label: group.title })),
  });
  return el(
    'section',
    {
      className: 'pricing-compare site-section site-wrap',
      attrs: { 'aria-labelledby': 'pricing-compare-title' },
    },
    [
      el('h2', {
        id: 'pricing-compare-title',
        className: 'site-heading',
        text: 'Compare the tiers',
      }),
      el('p', {
        className: 'pricing-lede site-note',
        text: 'This is how each tier is set out, and we are switching the limits on step by step. Included means it works in the product today. Planned means it is not built yet.',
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
    {
      className: 'pricing-faq site-section site-wrap',
      attrs: { 'aria-labelledby': 'pricing-faq-title' },
    },
    [
      el('h2', { id: 'pricing-faq-title', className: 'site-heading', text: 'Good to know' }),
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
    {
      className: 'pricing-closing site-section site-wrap',
      attrs: { 'aria-labelledby': 'pricing-closing-title' },
    },
    [
      el('h2', {
        id: 'pricing-closing-title',
        className: 'site-heading',
        text: 'Not sure which tier fits?',
      }),
      el('p', {
        className: 'site-note',
        text: 'Tell us about your event and we will point you at the right one.',
      }),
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
    // The band and the footer sit beside <main>, not inside it, so the header and footer are the page's banner and
    // contentinfo landmarks.
    el('div', { className: 'pricing-page site-page' }, [
      buildBand(),
      el('main', { className: 'pricing-main' }, [buildMatrix(), buildFaq(), buildClosing()]),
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
  for (const node of root.querySelectorAll('.pricing-tier-usd')) {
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
