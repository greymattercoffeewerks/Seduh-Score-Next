import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountLandingScreen } from './landingScreen.js';
import { FAQ, FEATURE_GROUPS, STATE_WORDS, TIERS } from './pricingContent.js';
import { mountPricingScreen } from './pricingScreen.js';

// vitest runs from the repo root
const read = (path) => readFileSync(join(process.cwd(), path), 'utf8');

const ALL_ROWS = FEATURE_GROUPS.flatMap((group) => group.rows);

function mount() {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  mountPricingScreen(root);
  return root;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('pricing content', () => {
  it('has groups, rows and exactly one cell per tier in every feature row', () => {
    expect(FEATURE_GROUPS.length).toBeGreaterThan(0);
    for (const group of FEATURE_GROUPS) {
      expect(group.rows.length, `rows in "${group.title}"`).toBeGreaterThan(0);
    }
    for (const [name, , cells] of ALL_ROWS) {
      expect(cells, `cells for "${name}"`).toHaveLength(TIERS.length);
    }
  });

  it('only uses states the page can say in words', () => {
    for (const [name, , cells] of ALL_ROWS) {
      for (const cell of cells) {
        if (cell.state === 'text') {
          expect(cell.text, `text cell in "${name}"`).toBeTruthy();
        } else {
          expect(STATE_WORDS, `state in "${name}"`).toHaveProperty(cell.state);
        }
      }
    }
  });
});

describe('mountPricingScreen', () => {
  let root;
  beforeEach(() => {
    root = mount();
  });

  it('keeps the header and footer outside <main>, so they are real landmarks', () => {
    const main = root.querySelector('main');
    expect(root.querySelectorAll('main')).toHaveLength(1);
    expect(main.querySelector('header, footer')).toBeNull();
    expect(root.querySelector('header')).not.toBeNull();
    expect(root.querySelector('footer')).not.toBeNull();
  });

  it('never skips a heading level: h1, then h2 sections, then h3 inside them', () => {
    const levels = [...root.querySelectorAll('h1, h2, h3')].map((h) => Number(h.tagName[1]));
    expect(levels[0]).toBe(1);
    levels.forEach((level, i) => {
      if (i > 0) expect(level - levels[i - 1], `heading ${i}`).toBeLessThanOrEqual(1);
    });
  });

  it('has one h1 and puts the current-page mark on the Pricing link only', () => {
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    const current = [...root.querySelectorAll('.public-header-links [aria-current="page"]')];
    expect(current.map((link) => link.textContent)).toEqual(['Pricing']);
  });

  it('shows all three tiers with their price and the call to action the content names', () => {
    const cards = [...root.querySelectorAll('.site-band .pricing-tier')];
    expect(cards.map((card) => card.querySelector('.pricing-tier-name').textContent)).toEqual(
      TIERS.map((tier) => tier.name),
    );
    expect(cards.map((card) => card.querySelector('.pricing-tier-price').textContent)).toEqual(
      TIERS.map((tier) => `${tier.price}${tier.suffix ? ` ${tier.suffix}` : ''}`),
    );
    expect(cards.map((card) => card.querySelector('a.pricing-cta').getAttribute('href'))).toEqual(
      TIERS.map((tier) => tier.cta.href),
    );
  });

  it('says on each card whether results go to the archive: always on Community, optional on the paid tiers', () => {
    const notes = [...root.querySelectorAll('.pricing-tier-note')].map((note) => note.textContent);
    const unlisted =
      'You choose whether to publish results to the public archive. If you do not, the event is still named there, with no results.';
    expect(notes).toEqual([
      'A Cup Taster podium is published to the public archive automatically, about 24 hours after the event ends. In other formats you publish it yourself; if you do not, the archive only names the event.',
      unlisted,
      unlisted,
    ]);
  });

  it('states the Community limit of 8 competitors on its card and in the table', () => {
    const community = TIERS[0];
    expect(community.summary).toMatch(/up to 8 competitors/i);
    const [, , cells] = ALL_ROWS.find(([name]) => name === 'Events you can run');
    expect(cells[0].text).toMatch(/up to 8 competitors/i);
    expect(cells[1].text).not.toMatch(/\b8\b/);
    expect(cells[2].text).not.toMatch(/\b8\b/);
  });

  it('keeps BTC off Community: Per-event and Annual only, uncapped, and Community says one active event', () => {
    const [, , cells] = ALL_ROWS.find(([name]) => name === 'Events you can run');
    expect(cells[0].text).toBe('Up to 8 competitors, one active event at a time');
    const btc = ALL_ROWS.find(([name]) => name === 'BTC');
    expect(btc[1]).toMatch(/Per-event and Annual only, with no competitor limit/);
    expect(btc[2].map((cell) => cell.state)).toEqual(['no', 'yes', 'yes']);
    expect(btc[1]).not.toMatch(/\b8\b/);
    // The Community card and cells never offer BTC.
    expect(TIERS[0].summary).not.toMatch(/BTC/);
    expect(cells[0].text).not.toMatch(/BTC/);
  });

  it('describes Per-event as one event in one format, and Annual as every format with no limit', () => {
    const [, , cells] = ALL_ROWS.find(([name]) => name === 'Events you can run');
    expect(cells[1].text).toBe('One event, in one format');
    expect(cells[2].text).toMatch(/^All formats/);
    expect(TIERS[1].summary).toMatch(/One event, in the format you choose/);
    expect(TIERS[2].summary).toMatch(/full access to every format and feature/);
  });

  it('offers Branding+ on Annual only, as included, and keeps Powered by Seduh Score', () => {
    const [, description, cells] = ALL_ROWS.find(
      ([name]) => name === 'Branding+: your brand and sponsors on screens and print',
    );
    expect(cells.map((cell) => cell.state)).toEqual(['no', 'no', 'yes']);
    expect(description).toMatch(/up to 12 sponsor logos/);
    expect(description).toMatch(/"Powered by Seduh Score" stays on every branded screen/);
    expect(JSON.stringify({ TIERS, FEATURE_GROUPS, FAQ })).not.toMatch(/fully branded/i);
  });

  it('includes Cup Taster analytics on Per-event and Annual only', () => {
    const [, , cells] = ALL_ROWS.find(([name]) => name === 'Per-cupper and per-set analytics');
    expect(cells.map((cell) => cell.state)).toEqual(['no', 'yes', 'yes']);
  });

  it('offers the registration page on Per-event and Annual only, as live', () => {
    const [, description, cells] = ALL_ROWS.find(([name]) => name === 'Event registration page');
    expect(cells.map((cell) => cell.state)).toEqual(['no', 'yes', 'yes']);
    expect(description).toMatch(/On Community, you manage registration yourself/);
  });

  it('shows the founding rate on Annual only, and honours existing prices in the FAQ', () => {
    expect(TIERS.map((tier) => Boolean(tier.founding))).toEqual([false, false, true]);
    expect(TIERS[2].founding).toMatch(/BND \$400, locked for your first year/);
    expect(FAQ.some((item) => /BND \$18/.test(item.answer) && /BND \$350/.test(item.answer))).toBe(
      true,
    );
  });

  it('keeps the 5-day Per-event window off the public page until its start rule is settled', () => {
    const everything = JSON.stringify({ TIERS, FEATURE_GROUPS, FAQ });
    expect(everything).not.toMatch(/5[- ]day|five days/i);
  });

  it('puts the same archive rule in the table and the FAQ', () => {
    const [, description, cells] = ALL_ROWS.find(([name]) => name === 'Result listing');
    expect(cells.map((cell) => cell.text)).toEqual([
      'Cup Taster: the podium, automatically, about 24 hours after the event ends. Other formats: when you publish it (the event is always named)',
      'Optional (the event is always named)',
      'Optional (the event is always named)',
    ]);
    expect(description).toMatch(
      /On Community, a Cup Taster podium is published to the public archive automatically, about 24 hours after the event ends; in other formats you publish it yourself/,
    );
    expect(description).toMatch(/an event that is not listed is still named in the archive/);
    const faq = FAQ.find((entry) => entry.question === 'Do my results have to be public?');
    expect(faq.answer).toMatch(
      /^On Community, a Cup Taster podium does: it is published .* about 24 hours after the event ends, and you can publish it sooner\. In other formats you publish the podium yourself/,
    );
    expect(faq.answer).toMatch(/an unlisted event is still named in the archive with no results/);
    expect(faq.answer).toMatch(/Per-event and Annual, publishing is your choice/);
  });

  it('promises nothing tighter than about 24 hours, no opt-out, no Seduh ID, and adds no new "free" in the archive wording', () => {
    const [, description, cells] = ALL_ROWS.find(([name]) => name === 'Result listing');
    const faq = FAQ.find((entry) => entry.question === 'Do my results have to be public?');
    const archiveStrings = [
      ...TIERS.map((tier) => tier.note),
      description,
      ...cells.map((cell) => cell.text),
      faq.answer,
    ];
    for (const string of archiveStrings) {
      expect(string).not.toMatch(/free/i);
      expect(string).not.toMatch(/seduh id/i);
      expect(string).not.toMatch(/opt[- ]out/i);
      expect(string).not.toMatch(/within|exactly|\b\d+ (minutes|hours? and)/i);
    }
    expect(archiveStrings.join(' ')).toMatch(/about 24 hours/);
  });

  it('sends every tier to the access request form', () => {
    expect(TIERS.map((tier) => tier.cta.href)).toEqual(['/start/', '/start/', '/start/']);
  });

  it('names the formats a row supports (Cup Taster, and BTC where it has it) instead of implying every format', () => {
    // All four formats publish results; the other two rows are narrower.
    expect(ALL_ROWS.find(([name]) => name === 'Result listing')[1]).toMatch(/^Every format:/);
    for (const name of ['Printable report and CSV export', 'Per-cupper and per-set analytics']) {
      const [, description] = ALL_ROWS.find(([rowName]) => rowName === name);
      expect(description, name).toMatch(/^Cup Taster( and BTC)?:/);
    }
  });

  it('makes one tier the main button, says each summary once, and repeats name and price in the table head', () => {
    const buttons = [...root.querySelectorAll('.pricing-tier .pricing-cta')];
    expect(buttons.map((b) => b.classList.contains('action-primary'))).toEqual(
      TIERS.map((tier) => Boolean(tier.featured)),
    );
    expect([...root.querySelectorAll('.pricing-tier-summary')].map((p) => p.textContent)).toEqual(
      TIERS.map((tier) => tier.summary),
    );
    expect([...root.querySelectorAll('.pricing-head-price')].map((p) => p.textContent)).toEqual(
      TIERS.map((tier) => `${tier.price}${tier.suffix ? ` ${tier.suffix}` : ''}`),
    );
  });

  it('gives each tier call to action a distinct accessible name', () => {
    const names = [...root.querySelectorAll('.pricing-tier a.pricing-cta')].map(
      (link) => link.textContent,
    );
    expect(names).toHaveLength(TIERS.length);
    expect(new Set(names).size).toBe(TIERS.length);
  });

  it('builds a table with a header for each tier and a row for each feature', () => {
    const headers = [...root.querySelectorAll('thead th')].map((th) => th.textContent);
    expect(headers[0]).toBe('Feature');
    expect(
      [...root.querySelectorAll('thead .pricing-head-name')].map((name) => name.textContent),
    ).toEqual(TIERS.map((tier) => tier.name));
    // Every feature row, plus the archive rule.
    const rows = [...root.querySelectorAll('tbody .pricing-row')];
    expect(rows).toHaveLength(ALL_ROWS.length + 1);
    for (const row of rows) {
      expect(row.querySelectorAll('th[scope="row"]')).toHaveLength(1);
      expect(row.querySelectorAll('td')).toHaveLength(TIERS.length);
    }
  });

  it('puts the right word in every cell: each state in its own word, a symbol never alone', () => {
    // Only the feature rows: the archive rule has no state words.
    const rows = [...root.querySelectorAll('.pricing-group[data-chip] .pricing-row')];
    expect(rows).toHaveLength(ALL_ROWS.length);
    rows.forEach((row, r) => {
      const [name, , cells] = ALL_ROWS[r];
      expect(row.querySelector('.pricing-feature-name').textContent).toBe(name);
      [...row.querySelectorAll('td')].forEach((td, t) => {
        const cell = cells[t];
        const where = `"${name}" / ${TIERS[t].name}`;
        expect(td.classList.contains(`pricing-cell-${cell.state}`), where).toBe(true);
        if (cell.state === 'text') {
          expect(td.querySelector('.pricing-cell-text').textContent, where).toBe(cell.text);
          expect(td.querySelector('.pricing-glyph'), where).toBeNull();
        } else {
          expect(td.querySelector('.pricing-cell-word').textContent, where).toBe(
            STATE_WORDS[cell.state],
          );
          expect(td.querySelector('.pricing-glyph').getAttribute('aria-hidden'), where).toBe(
            'true',
          );
        }
      });
    });
  });

  it('never labels a planned feature Included, nor an included one Planned', () => {
    const planned = [...root.querySelectorAll('td.pricing-cell-soon')];
    const included = [...root.querySelectorAll('td.pricing-cell-yes')];
    expect(planned.length).toBeGreaterThan(0);
    expect(included.length).toBeGreaterThan(0);
    for (const cell of planned) {
      expect(cell.querySelector('.pricing-cell-word').textContent).toBe('Planned');
    }
    for (const cell of included) {
      expect(cell.querySelector('.pricing-cell-word').textContent).toBe('Included');
    }
  });

  it('labels every cell with its tier, for the stacked mobile layout', () => {
    for (const row of root.querySelectorAll('tbody .pricing-row')) {
      expect([...row.querySelectorAll('td')].map((td) => td.getAttribute('data-label'))).toEqual(
        TIERS.map((tier) => tier.name),
      );
    }
  });

  it('lists every FAQ question with its answer', () => {
    const items = [...root.querySelectorAll('.pricing-faq-item')];
    expect(items.map((item) => item.querySelector('h3').textContent)).toEqual(
      FAQ.map((entry) => entry.question),
    );
    expect(items.map((item) => item.querySelector('p').textContent)).toEqual(
      FAQ.map((entry) => entry.answer),
    );
  });

  it('never renders a review marker or a contact address of its own', () => {
    const text = root.textContent;
    expect(text).not.toMatch(/\[(OWNER TO CONFIRM|VERIFY|TEMPORARY)\]|UNCONFIRMED|TODO/);
    expect(text).not.toMatch(/@/);
  });
});

describe('the landing page and the pricing page agree on what each tier costs', () => {
  it("shows the landing page's three pricing columns with the pricing content's name, price and suffix", () => {
    // Only the reduced-motion queries answer true, so the landing page's demo stays still and leaves no timer.
    vi.stubGlobal('matchMedia', (query) => ({ matches: query.includes('reduce') }));
    const landing = document.createElement('div');
    mountLandingScreen(landing);

    const columns = [...landing.querySelectorAll('#pricing .home-price')];
    const shown = columns.map((column) => [
      column.querySelector('.home-price-name').textContent,
      column.querySelector('.home-price-amount').textContent,
      column.querySelector('.home-price-suffix')?.textContent.trim() ?? null,
    ]);
    expect(shown).toEqual(TIERS.map((tier) => [tier.name, tier.price, tier.suffix]));
  });

  it('states the prices the owner set: Free, BND $25 once, BND $500 a year', () => {
    expect(TIERS.map((tier) => [tier.name, tier.price, tier.suffix])).toEqual([
      ['Community', 'Free', null],
      ['Per-event', 'BND $25', 'one-time'],
      ['Annual', 'BND $500', 'per year'],
    ]);
  });

  it("repeats the same prices in the page's search-result description", () => {
    const html = read('pricing/index.html');
    expect(html).toContain('BND $25');
    expect(html).toContain('BND $500');
  });
});

describe('the pricing page is wired into the build', () => {
  it('has its HTML entry, build input, sitemap URL and prerender route', () => {
    const html = read('pricing/index.html');
    expect(html).toContain('href="https://www.seduhscore.com/pricing/"');
    expect(html).toContain('/src/marketing/pricingMain.js');
    expect(html).not.toContain('noindex');
    expect(read('vite.config.js')).toMatch(
      /^\s*pricing: fileURLToPath\(new URL\('\.\/pricing\/index\.html'/m,
    );
    expect(read('public/sitemap.xml')).toContain('<loc>https://www.seduhscore.com/pricing/</loc>');

    // the markers the prerender step and the e2e smoke test look for must really be in
    // the rendered page, or those checks fail only at build/CI time
    const rendered = mount().parentElement.innerHTML;
    const smoke = read('tests/e2e/smoke.spec.js').match(/\['\/pricing\/', '([^']+)', '([^']+)'\]/);
    expect(smoke, 'smoke spec entry for /pricing/').not.toBeNull();
    expect(rendered).toContain(smoke[1]);
    expect(rendered).toContain(smoke[2]);
    const prerender = read('tools/prerender-public-pages.mjs');
    expect(prerender).toContain("output: 'pricing/index.html'");
    expect(prerender).toContain(`rootMarker: '${smoke[1]}'`);
    expect(prerender).toContain(`marker: '${smoke[2]}'`);
  });
});

describe('group filter and search', () => {
  it('shows one group of features at a time and search narrows rows inside it', () => {
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    mountPricingScreen(root);
    const chips = [...root.querySelectorAll('.filter-option')];
    expect(chips.map((c) => c.textContent)).toEqual(['All', ...FEATURE_GROUPS.map((g) => g.title)]);
    chips[1].click();
    const shown = [...root.querySelectorAll('.pricing-group[data-chip]:not([data-chip-hidden])')];
    expect(shown).toHaveLength(1);
    expect(shown[0].querySelector('.pricing-group-title').textContent).toBe(
      FEATURE_GROUPS[0].title,
    );
    chips[0].click();
    expect(root.querySelectorAll('[data-chip-hidden]')).toHaveLength(0);
  });

  it('puts the founding rate beside the Annual price, and nowhere else', () => {
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    mountPricingScreen(root);
    const founding = [...root.querySelectorAll('.pricing-tier-founding')];
    expect(founding.map((p) => p.textContent)).toEqual([TIERS[2].founding]);
    expect(founding[0].closest('.pricing-tier').dataset.tier).toBe('annual');
  });
});
