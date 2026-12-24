// An idle loop for a venue display's frame (core/stageDisplay.js): a list of pages shown one after another,
// each held for `dwellMs`, with the page's label in the footer and a ring counting down to the change.
// Extracted from Cup Taster's idle screen when BTC needed the same loop (the second-use rule). Format-agnostic:
// a page is { render() -> nodes, label }; the format decides what the pages say and when to rebuild them.
//
// `show(pages, { footerFor, onPage })` (re)starts the loop on the new pages, from the first. `onPage(page,
// index)` runs just before a page is painted, for a format's own per-page layout class; `footerFor(page,
// index)` is the footer's start text (default: the page's label). One page does not rotate and has no ring.
import { createPageRotator } from './pageRotator.js';
import { createProgressRing } from './progressRing.js';
import { mountFooterRing } from './stageDisplay.js';
import { withRankMotion } from './rankMotion.js';
import { el } from './dom.js';
import { stageKicker } from './stageVocabulary.js';

// The organiser's event banner as one more page of the loop (BRANDING-SPEC 3.2, D-BR3). `banner` is the display's
// banner source ({ current() -> { url, alt } | null, subscribe(callback) -> unsubscribe }, core/stageDisplay.js): when
// it has a banner the loop gets a last page showing it, and when the banner arrives or changes the loop restarts on the
// new set of pages. A loop only exists while the display is idle (between heats or matches), so a banner never covers a
// live heat; with no banner, or no pages, nothing is added and the loop is exactly what it was.
export function renderBannerPage(banner, onFailed = () => {}) {
  const image = el('img', {
    className: 'stage-banner-image',
    attrs: {
      src: banner.url,
      alt: banner.alt || '',
      decoding: 'async',
      referrerpolicy: 'no-referrer',
    },
  });
  // A picture that will not load must not leave a blank page in the rotation: the loop is told, forgets that banner
  // and starts again without it (the page stays hidden meanwhile).
  image.addEventListener('error', () => {
    image.hidden = true;
    onFailed();
  });
  return el('div', { className: 'stage-banner-page' }, [image]);
}

// The event's sponsors as one more page (Branding+): every listed sponsor's logo on a light plate (a logo is drawn for a
// light ground), the name as its description. A logo that will not load is replaced by the sponsor's name as text, so a
// sponsor is never missing from the page. `sponsors` is the cleaned list of { name, logoUrl } (core/brandSlot.js).
export function renderSponsorsPage(sponsors) {
  const tiles = sponsors.map((sponsor) => {
    const image = el('img', {
      className: 'stage-sponsor-logo',
      attrs: {
        src: sponsor.logoUrl,
        alt: sponsor.name,
        decoding: 'async',
        referrerpolicy: 'no-referrer',
      },
    });
    const tile = el('li', { className: 'stage-sponsor' }, [image]);
    image.addEventListener('error', () => {
      tile.replaceChildren(el('span', { className: 'stage-sponsor-name', text: sponsor.name }));
    });
    return tile;
  });
  return el('div', { className: 'stage-sponsors-page' }, [
    stageKicker('Our sponsors'),
    el('ul', { className: 'stage-sponsors' }, tiles),
  ]);
}

export function createStagePageLoop(frame, { dwellMs, banner = null, rankMemory = null }) {
  const ring = createProgressRing();
  let rotator = null;
  const failedUrls = new Set(); // banners that would not load: never offered again by this loop
  let last = null; // what was last shown: { pages, options }, to start again when the banner changes
  let unsubscribe = null;

  function clear() {
    ring.stop();
    frame.main.replaceChildren();
    frame.footerStart.textContent = '';
    frame.footerEnd.replaceChildren();
  }

  const loop = {
    // No pages empties the frame (and stops the ring), so an old page is never left on screen.
    show(inputPages, options = {}) {
      const { footerFor = (page) => page.label, onPage } = options;
      last = { pages: inputPages, options };
      const offered = inputPages.length > 0 ? (banner?.current?.() ?? null) : null;
      const shownBanner = offered && !failedUrls.has(offered.url) ? offered : null;
      const sponsors = inputPages.length > 0 ? (banner?.sponsors?.() ?? []) : [];
      const pages = [
        ...inputPages,
        ...(shownBanner
          ? [
              {
                kind: 'banner',
                label: '',
                render: () => [
                  renderBannerPage(shownBanner, () => {
                    failedUrls.add(shownBanner.url);
                    if (last) loop.show(last.pages, last.options);
                  }),
                ],
              },
            ]
          : []),
        ...(sponsors.length
          ? [{ kind: 'sponsors', label: 'Sponsors', render: () => [renderSponsorsPage(sponsors)] }]
          : []),
      ];
      rotator?.stop();
      if (pages.length === 0) {
        rotator = null;
        clear();
        return;
      }
      rotator = createPageRotator({
        pageCount: pages.length,
        dwellMs,
        onPage(index, { dwellMs: heldMs, startedAt }) {
          const page = pages[index];
          onPage?.(page, index);
          withRankMotion(frame.main, () => frame.main.replaceChildren(...page.render()), {
            memory: rankMemory,
          });
          frame.footerStart.textContent =
            page.kind === 'banner'
              ? ''
              : page.kind === 'sponsors'
                ? page.label
                : footerFor(page, index);
          if (pages.length > 1) {
            mountFooterRing(frame, heldMs, { ring, startedAt });
          } else {
            ring.stop();
            frame.footerEnd.replaceChildren();
          }
        },
      });
      rotator.start();
    },
    destroy() {
      unsubscribe?.();
      unsubscribe = null;
      rotator?.stop();
      ring.destroy();
    },
  };
  // A banner that arrives or changes while the loop runs: start again on the same pages, with or without it.
  unsubscribe =
    banner?.subscribe?.(() => {
      if (last) loop.show(last.pages, last.options);
    }) ?? null;
  return loop;
}
