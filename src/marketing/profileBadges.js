// The badges on a Seduh ID person page: words, order and drawing. The database decides who holds which badge
// (public.public_seduh_badges, core/seduhBadges.js); this file only says what each badge is called and how it is earned, and
// draws the shelves. Copy lives here, not in the database. Text goes in through textContent only (el()).
//
// Artwork: each badge is Codex's illustration (public/badges, see badgeImageUrl). The line icon below is what shows until the
// picture has loaded, and stays if it cannot; nothing else knows how a badge is drawn.
import { el, svgEl } from '../core/dom.js';
import { playRareChime, setSoundEnabled, soundEnabled } from './badgeSound.js';

/** Name, the line that says how it is earned, and the icon, per badge key. An unknown key is drawn generically, never dropped. */
export const BADGE_COPY = {
  first_pour: {
    name: 'First Pour',
    how: 'Finish your first competition recorded by Seduh Score.',
    icon: 'drop',
  },
  podium: { name: 'Podium', how: 'Place in the top three.', icon: 'podium' },
  champion: { name: 'Champion', how: 'Win a competition.', icon: 'star' },
  hat_trick: { name: 'Hat-trick', how: 'Reach three podiums.', icon: 'crown' },
  regular: { name: 'Regular', how: 'Compete at five different events.', icon: 'five' },
  all_rounder: {
    name: 'All-Rounder',
    how: 'Compete in three of the four original formats: Cup Taster, BTC, Throwdown and Liga Seduh. New formats will not change this.',
    icon: 'rings',
  },
  launch_season: {
    name: 'Launch Season',
    how: 'Compete at an event scored by Seduh Score in 2026.',
    icon: 'spark',
  },
  judges_chair: {
    name: 'Judge’s Chair',
    how: 'Judge a competition.',
    icon: 'chair',
  },
  behind_the_bar: {
    name: 'Behind the Bar',
    how: 'End a real competition you ran, signed in as yourself.',
    icon: 'cup',
  },
  perfect_palate: {
    name: 'Perfect Palate',
    how: 'Get every cup right in a Cup Taster round.',
    icon: 'check',
  },
  second_life: {
    name: 'Second Life',
    how: 'Be revived in a Throwdown redemption round, then reach the podium.',
    icon: 'loop',
  },
  passport_stamped: {
    name: 'Passport Stamped',
    how: 'Compete in another country.',
    icon: 'globe',
  },
  founder: { name: 'Founder', how: 'Seduh ID #0001. There is only one.', icon: 'one' },
  pioneer: { name: 'Pioneer', how: 'One of the first 25 Seduh IDs.', icon: 'flag' },
  class_of_2026: { name: 'Class of 2026', how: 'Claimed a Seduh ID in 2026.', icon: 'spark' },
  the_architect: { name: 'The Architect', how: 'Built Seduh.', icon: 'arch' },
  first_light: {
    name: 'First Light',
    how: 'Took part in the first event scored on Seduh Score.',
    icon: 'sun',
  },
  cup_zero: {
    name: 'Cup Zero',
    how: 'Took part in the first Cup Taster event on Seduh Score.',
    icon: 'cup',
  },
  home_turf: {
    name: 'Home Turf',
    how: 'Took part in the first Brunei event on Seduh Score.',
    icon: 'house',
  },
};

const ICON_PATHS = {
  drop: 'M12 3c3 4 6 7 6 11a6 6 0 0 1-12 0c0-4 3-7 6-11z',
  podium: 'M3 21h18M4 21v-7h5v7M9 21V8h6v13M15 21v-9h5v9',
  star: 'M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17l-5.4 2.7 1.1-6.1L3.2 9.4l6.1-.8z',
  crown: 'M4 18h16M6 18l-1-9 5 3 2-6 2 6 5-3-1 9',
  five: 'M9 4h7M9 4l-1 7c5-2 9 1 7 6-1 2-4 3-7 2',
  rings:
    'M8 5a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM16 5a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 12a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  spark: 'M12 3v5M12 16v5M3 12h5M16 12h5M6 6l3 3M15 15l3 3M18 6l-3 3M9 15l-3 3',
  chair: 'M6 4v9h12V4M4 13h16M7 13v7M17 13v7',
  cup: 'M5 9h14l-1.5 11h-11zM9 9V5h6v4',
  check: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8 12.5l3 3 5-6',
  loop: 'M20 12a8 8 0 1 1-3-6.2M20 4v5h-5',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  one: 'M9 7l3-2v14M8 19h8',
  flag: 'M6 21V4M6 5h11l-2.5 4 2.5 4H6',
  arch: 'M4 21V11a8 8 0 0 1 16 0v10M9 21v-8a3 3 0 0 1 6 0v8',
  sun: 'M8 14a4 4 0 0 1 8 0M3 20h18M12 4v3M5 9l2 2M19 9l-2 2',
  house: 'M4 11l8-7 8 7M6 10v10h12V10',
};
const GENERIC_ICON = ICON_PATHS.star;

/** The words for one badge key. An unknown key (a badge added later) falls back to its key, spaced out. */
export function copyFor(key) {
  return (
    BADGE_COPY[key] ?? {
      name: String(key)
        .replace(/_/g, ' ')
        .replace(/^./, (c) => c.toUpperCase()),
      how: '',
      icon: 'star',
    }
  );
}

const TIER_WORDS = { bronze: 'Bronze', silver: 'Silver', gold: 'Gold', teal: 'Granted by Seduh' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "27 Nov 2026" from "2026-11-27", or null. */
export function dateWords(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ''));
  if (!m) return null;
  const month = MONTHS[Number(m[2]) - 1];
  return month ? `${Number(m[3])} ${month} ${m[1]}` : null;
}

/** "2 of 3" for a locked badge that can be partly done, else null. */
export function progressWords(progress, key) {
  const p = progress?.[key];
  return p && p.have < p.need ? `${p.have} of ${p.need}` : null;
}

/** The SVG path (24 x 24 box) of a badge's symbol, for the share card. */
export const badgePath = (key) => ICON_PATHS[copyFor(key).icon] ?? GENERIC_ICON;

const TIER_RANK = { gold: 4, silver: 3, bronze: 2, teal: 2.5 };
/**
 * The badges worth showing off, best first, as {badge, granted}: the rarest band first (a smaller band is rarer; none sorts
 * last), then the higher tier, then granted ones (they are the personal ones), then the newest.
 */
export function topBadges(badges, limit = 5) {
  const all = [
    ...(badges?.earned ?? []).map((badge) => ({ badge, granted: false })),
    ...(badges?.granted ?? []).map((badge) => ({ badge, granted: true })),
  ];
  const rare = (t) => t.badge.band ?? 101;
  return all
    .sort(
      (a, b) =>
        rare(a) - rare(b) ||
        (TIER_RANK[b.badge.tier] ?? 0) - (TIER_RANK[a.badge.tier] ?? 0) ||
        Number(b.granted) - Number(a.granted) ||
        String(b.badge.on ?? '').localeCompare(String(a.badge.on ?? '')),
    )
    .slice(0, limit);
}

/** A badge held by under 10% of competitors is Rare (the band is "top N percent", rounded). */
export const isRare = (b) => Number.isInteger(b?.band) && b.band <= 10;
/** "Top 5%" for a badge with a band, else null. */
export const bandWords = (b) => (Number.isInteger(b?.band) ? `Top ${b.band}%` : null);

/** The newest earned badge (by date; undated last), for the "Latest unlock" card, or null. */
export function latestUnlock(badges) {
  const dated = (badges?.earned ?? []).filter((b) => b.on);
  if (dated.length === 0) return null;
  return [...dated].sort((a, b) => (a.on < b.on ? 1 : a.on > b.on ? -1 : 0))[0];
}

/** What the page shows: the shelves as plain lists, nothing drawn. */
export function shelvesFor(badges) {
  const unlockedPartial = (b) => progressWords(badges.progress, b.key) !== null;
  return {
    earned: badges.earned,
    // awardable ones first, then the ones the feed cannot award yet; partial progress shown first within awardable
    locked: [...badges.locked].sort(
      (a, b) =>
        Number(b.awardable) - Number(a.awardable) ||
        Number(unlockedPartial(b)) - Number(unlockedPartial(a)),
    ),
    granted: badges.granted,
    earnedCount: badges.earned.length,
    earnedTotal: badges.earnedTotal,
  };
}

/** Badges that have no illustration yet: they keep the line icon, and no picture is asked for. (Pioneer: brief for Codex pending.) */
export const BADGES_WITHOUT_ART = new Set([]);

/** The artwork address for a badge: `/badges/<key with dashes>.webp`, and `-locked` for its dimmed version. */
export const badgeImageUrl = (key, locked = false) =>
  `/badges/${String(key).replace(/_/g, '-')}${locked ? '-locked' : ''}.webp`;

const HEX = '24,2 45,14 45,40 24,52 3,40 3,14';
const OCTAGON = '16,2 32,2 46,16 46,38 32,52 16,52 2,38 2,16';

// The badge: a hexagon (earned) or an octagon (granted, so a granted badge never passes as a result) with the symbol inside.
// Drawn as SVG, not CSS, because the design system forbids per-page clip-path polygons.
function vectorGem(key, granted, rare = false) {
  const svg = svgEl('svg', {
    viewBox: '0 0 48 54',
    class: 'ach-gem',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  svg.appendChild(svgEl('polygon', { points: granted ? OCTAGON : HEX, class: 'ach-frame' }));
  const inner = svgEl('svg', {
    x: '12',
    y: '15',
    width: '24',
    height: '24',
    viewBox: '0 0 24 24',
    class: 'ach-glyph',
  });
  inner.appendChild(svgEl('path', { d: ICON_PATHS[copyFor(key).icon] ?? GENERIC_ICON }));
  svg.appendChild(inner);
  // Rare (held by under 10%): a small diamond on the frame's top-right corner, the Xbox idea in our own shape
  if (rare)
    svg.appendChild(svgEl('polygon', { points: '40,1 46,7 40,13 34,7', class: 'ach-diamond' }));
  return svg;
}

/**
 * The badge. The line-icon version above shows at once (and stays if the picture cannot load); when the artwork has loaded
 * it replaces it. The picture is square with its own frame, so a Rare diamond sits on top as a shape.
 */
function gem(key, granted, rare = false, opts = {}) {
  const fallback = vectorGem(key, granted, rare);
  if (typeof Image !== 'function' || BADGES_WITHOUT_ART.has(key)) return fallback;
  const img = new Image();
  img.className = 'ach-art-img';
  img.alt = '';
  img.decoding = 'async';
  img.width = 320;
  img.height = 320;
  img.addEventListener('load', () => {
    const art = el(
      'span',
      {
        className: `ach-gem ach-art${rare ? ' ach-art-rare' : ''}`,
        attrs: { 'aria-hidden': 'true' },
      },
      [img],
    );
    if (rare) {
      // the Rare diamond, as SVG like the line-icon version's (a CSS square would break the design system's corner rule)
      const mark = svgEl('svg', {
        viewBox: '0 0 10 10',
        class: 'ach-art-mark',
        focusable: 'false',
      });
      mark.appendChild(
        svgEl('polygon', { points: '5,0.5 9.5,5 5,9.5 0.5,5', class: 'ach-diamond' }),
      );
      art.appendChild(mark);
    }
    fallback.replaceWith(art);
  });
  img.src = badgeImageUrl(key, Boolean(opts.locked));
  return fallback;
}

function badgeTile(b, state, progress, opts = {}) {
  const c = copyFor(b.key);
  const rare = state === 'earned' && isRare(b);
  const when = state === 'locked' ? progressWords(progress, b.key) : dateWords(b.on);
  // The tier is always written (never colour alone): "Gold · Top 25%", "Silver · 12 Mar 2026", "Bronze · 2 of 3".
  const detail =
    state === 'locked'
      ? b.awardable === false
        ? 'Not awarded yet' // it cannot be earned yet, so a progress count would promise too much
        : when // "2 of 5", or null: then the line is just "Locked"
      : ((state === 'earned' ? bandWords(b) : null) ?? when);
  // Founder and Pioneer carry their owner's Seduh ID number in words (the art is too small on a tile to hold it)
  const number =
    (b.key === 'founder' || b.key === 'pioneer') && state !== 'locked' ? opts.numberLabel : null;
  const sub = [TIER_WORDS[b.tier], rare ? 'Rare' : null, number, detail]
    .filter(Boolean)
    .join(' · ');
  // A locked tile says how to earn it, in plain sight (an aria-label on a list item is not reliably read out).
  const tipBody =
    state === 'locked'
      ? [c.how, ['Locked', detail].filter(Boolean).join(' · ')].filter(Boolean).join(' ')
      : [c.how, sub].filter(Boolean).join(' ');
  return el(
    'li',
    {
      className: `ach-tile ach-${b.tier} ach-${state}${rare ? ' ach-rare' : ''}`,
      attrs: { 'data-tip-title': c.name, 'data-tip-body': tipBody },
    },
    [
      // The badge and its name are one real button: a mouse hovers it, a finger taps it, the keyboard tabs to it, and each
      // shows the short description (see shelf). The tier, date and how-to lines stay in the page for screen readers.
      el('button', { className: 'ach-hit', attrs: { type: 'button' } }, [
        gem(b.key, state === 'granted', rare, { locked: state === 'locked' }),
        el('b', { className: 'ach-name', text: c.name }),
      ]),
      el('small', {
        className: 'ach-sub',
        text: state === 'locked' ? ['Locked', detail].filter(Boolean).join(' · ') : sub,
      }),
      state === 'locked' ? el('small', { className: 'ach-how', text: c.how }) : null,
    ].filter(Boolean),
  );
}

/**
 * One shelf: a heading, and the badges in ONE row that scrolls sideways (a carousel, to keep the page short). Nothing moves by
 * itself. The row is a focusable region, so the arrow keys scroll it; a screen reader reads every badge in order, scrolled or
 * not. The next badge is left peeking at the edge and the edge fades while there is more, which is the cue at 360px; the two
 * round buttons are only a mouse aid (hidden from touch, keyboard and screen readers, who have swipe and the arrow keys).
 */
/**
 * Where the description box sits, in viewport pixels from the top: just under the badge, or just above it when the lines
 * would fall below the window edge and there is more room above than below.
 */
export function tipTop(tile, tipHeight, viewportHeight, gap = 2) {
  const below = tile.bottom + gap;
  if (below + tipHeight <= viewportHeight) return below;
  const above = tile.top - gap - tipHeight;
  return above >= 0 || tile.top > viewportHeight - tile.bottom ? Math.max(above, 0) : below;
}
let tipCount = 0;
function shelf(title, count, tiles) {
  const list = el(
    'ul',
    {
      className: 'ach-grid',
      attrs: { role: 'list', tabindex: '0', 'aria-label': `${title}, scroll sideways for more` },
    },
    tiles,
  );
  const rail = el('div', {
    className: 'ach-rail',
    attrs: { 'data-more-start': 'false', 'data-more-end': 'false' },
  });
  const nav = (dir, label) => {
    const b = el('button', {
      className: `ach-nav ach-nav-${dir}`,
      attrs: { type: 'button', tabindex: '-1', 'aria-hidden': 'true' },
      text: dir === 'prev' ? '\u2039' : '\u203A',
    });
    b.title = label;
    b.addEventListener('click', () => {
      const step = Math.max(list.clientWidth * 0.8, 120) * (dir === 'prev' ? -1 : 1);
      const still =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (typeof list.scrollBy === 'function')
        list.scrollBy({ left: step, behavior: still ? 'auto' : 'smooth' });
    });
    return b;
  };
  const sync = () => {
    const max = list.scrollWidth - list.clientWidth;
    const x = Math.abs(list.scrollLeft);
    rail.setAttribute('data-more-start', String(max > 1 && x > 1));
    rail.setAttribute('data-more-end', String(max > 1 && x < max - 1));
  };
  list.addEventListener('scroll', sync, { passive: true });
  if (typeof ResizeObserver === 'function') new ResizeObserver(sync).observe(list);
  else if (typeof window !== 'undefined') window.addEventListener('resize', sync);
  // One tooltip for the row: what the badge is, shown on hover, focus or tap, and put away by Escape or a tap elsewhere.
  const tip = el('div', {
    className: 'ach-tip',
    attrs: { role: 'tooltip', id: `ach-tip-${++tipCount}`, hidden: '' },
  });
  let tipFor = null;
  const hideTip = () => {
    tip.hidden = true;
    tipFor?.querySelector('.ach-hit')?.removeAttribute('aria-describedby');
    tipFor = null;
  };
  const showTip = (tile) => {
    if (tipFor === tile) return;
    hideTip();
    tipFor = tile;
    tip.replaceChildren(
      el('b', { className: 'ach-tip-title', text: tile.dataset.tipTitle }),
      el('span', { text: tile.dataset.tipBody }),
    );
    tip.hidden = false;
    tile.querySelector('.ach-hit')?.setAttribute('aria-describedby', tip.id);
    placeTip(tile);
  };
  function placeTip(tile) {
    const r = rail.getBoundingClientRect();
    const t = tile.getBoundingClientRect();
    const w = tip.offsetWidth;
    const left = Math.min(
      Math.max(t.left + t.width / 2 - r.left - w / 2, 0),
      Math.max(r.width - w, 0),
    );
    tip.style.insetInlineStart = `${left}px`;
    tip.style.insetBlockStart = `${tipTop(t, tip.offsetHeight, window.innerHeight) - r.top}px`;
  }
  const tileOf = (e) => e.target.closest?.('.ach-tile');
  list.addEventListener('click', (e) => {
    const tile = tileOf(e);
    if (tile) showTip(tile);
  });
  list.addEventListener('mouseover', (e) => {
    const tile = tileOf(e);
    if (tile && window.matchMedia?.('(hover: hover)').matches) showTip(tile);
  });
  list.addEventListener('mouseleave', () => {
    if (window.matchMedia?.('(hover: hover)').matches) hideTip();
  });
  list.addEventListener('focusin', (e) => {
    const tile = tileOf(e);
    if (tile) showTip(tile);
  });
  list.addEventListener('focusout', hideTip);
  // A scroll the user starts puts the description away. But Tab onto a badge that is out of view scrolls the row to it, and
  // that scroll is the focus's own: the badge keeps its description and the box follows it to its new place.
  list.addEventListener(
    'scroll',
    () => {
      if (tipFor?.contains(document.activeElement)) placeTip(tipFor);
      else hideTip();
    },
    { passive: true },
  );
  list.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideTip();
  });
  document.addEventListener('click', (e) => {
    if (tipFor && !rail.contains(e.target)) hideTip();
  });
  rail.append(
    nav('prev', 'Earlier badges'),
    list,
    nav('next', 'More badges'),
    tip,
    el('p', { className: 'ach-swipe', attrs: { 'aria-hidden': 'true' }, text: 'Swipe for more' }),
  );
  return el('div', { className: 'ach-shelf' }, [
    el(
      'div',
      { className: 'ach-shelf-head' },
      [
        el('h3', { className: 'profile-section-title', text: title }),
        count ? el('span', { className: 'ach-count tabular-nums', text: count }) : null,
      ].filter(Boolean),
    ),
    rail,
  ]);
}

function latestCard(b) {
  const c = copyFor(b.key);
  const rare = isRare(b);
  const body = [
    gem(b.key, false, rare),
    el('div', {}, [
      el('span', { className: 'ach-latest-kicker', text: `Latest unlock · ${dateWords(b.on)}` }),
      el('b', { className: 'ach-latest-name', text: c.name }),
      el('span', {
        className: 'ach-latest-how',
        text: rare
          ? `${c.how} Held by ${bandWords(b).toLowerCase()} of competitors. Tap to play the unlock moment.`
          : c.how,
      }),
    ]),
  ];
  if (!rare)
    return el(
      'div',
      { className: `ach-latest ach-${b.tier}`, attrs: { 'data-surface': 'stage' } },
      body,
    ); // a dark card in day too: its gold-on-dark look is the badge's own
  // A Rare unlock is a button: the person taps it to see the shimmer and hear the chime. Nothing plays on its own.
  const card = el(
    'button',
    {
      className: `ach-latest ach-latest-rare ach-${b.tier}`,
      attrs: { type: 'button', 'data-surface': 'stage' },
    },
    body,
  );
  card.addEventListener('click', () => {
    card.classList.remove('ach-shimmer');
    void card.offsetWidth; // restart the animation
    card.classList.add('ach-shimmer', 'ach-played'); // ach-played stays: the tap shows even when motion and sound are off
    playRareChime();
  });
  return card;
}

function soundToggle() {
  const button = el('button', {
    className: 'ach-sound',
    attrs: { type: 'button', 'aria-label': 'Unlock sound' },
  });
  const paint = () => {
    const on = soundEnabled();
    button.textContent = on ? 'Unlock sound: on' : 'Unlock sound: off';
    button.setAttribute('aria-pressed', String(on));
  };
  button.addEventListener('click', () => {
    setSoundEnabled(!soundEnabled());
    paint();
  });
  paint();
  return button;
}

/** The whole badges section, or null when there is nothing to show (no badges, or nothing earned and nothing granted). */
export function buildBadgesSection(badges, opts = {}) {
  if (!badges?.hasBadges) return null;
  const s = shelvesFor(badges);
  if (s.earned.length === 0 && s.granted.length === 0) return null;
  const latest = latestUnlock(badges);
  return el(
    'section',
    { className: 'profile-body profile-badges site-wrap', attrs: { 'aria-label': 'Badges' } },
    [
      el(
        'div',
        { className: 'panel profile-badges-panel', attrs: { 'data-surface': 'stage' } },
        [
          latest ? latestCard(latest) : null,
          latest && isRare(latest) ? soundToggle() : null,
          // ONE row for everything: earned first, then the ones Seduh granted, then the locked ones.
          shelf(
            'Badges',
            s.earnedTotal
              ? `${s.earnedCount} of ${s.earnedTotal} earned`
              : `${s.earnedCount} earned`,
            [
              ...s.earned.map((b) => badgeTile(b, 'earned', badges.progress, opts)),
              ...s.granted.map((b) => badgeTile(b, 'granted', badges.progress, opts)),
              ...s.locked.map((b) => badgeTile(b, 'locked', badges.progress, opts)),
            ],
          ),
          el('p', {
            className: 'profile-stats-note',
            text: 'Badges come only from results recorded by Seduh Score. Granted badges are given by Seduh, not earned in a result.',
          }),
        ].filter(Boolean),
      ),
    ],
  );
}
