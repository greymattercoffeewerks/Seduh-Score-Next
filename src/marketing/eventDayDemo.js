// The landing page's playable event day: a sample knockout bracket that fills in as the clock moves, the three screens
// people see (projector, organiser's tablet, a phone in the crowd), and a switch that cuts the venue wifi. All of it is
// drawn from eventDay.js; nothing here reads or writes real data, and it makes no network request.
//
// The parts are returned separately because the landing page puts its title between them. Everything on the green is
// marked data-surface="field" piece by piece, NOT on the band itself, so the tablet and the phone keep the page's own
// day or night surface while the captions around them read on green.
import { el, svgEl } from '../core/dom.js';
import { buildArches, sweepArches } from '../core/arches.js';
import {
  COMPETITORS,
  DAY_END,
  DAY_START,
  DOORS_UNTIL,
  DROP_FROM,
  EVENT_NAME,
  MATCHES,
  RESTING_MINUTE,
  captionAt,
  clampMinute,
  clockText,
  heldMinute,
  inScriptedDrop,
  roomAt,
} from './eventDay.js';

const WIDE_LAYOUT = '(min-width: 900px)'; // the same width as eventDay.css
const PLAY_RATE = 19; // sample minutes per second
const OPENING_RATE = 38;
const HELD_SLOWDOWN = 0.5; // the day runs slower while the wifi is down, so the moment can be read
const JUMP_SECONDS = 1.6;
const WINNER_ON_SCREEN = 16; // minutes the projector stays on a result
const RETURN_FLASH_MS = 2400;
const LINE_DRAW_MINUTES = 10;
const FIELD = { 'data-surface': 'field' };

const JUMPS = [
  [556, 'Draw'],
  [614, 'First match'],
  [806, 'Wifi drops'],
  [826, 'Wifi returns'],
  [948, 'Final'],
  [DAY_END, 'Published'],
];

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const between = (x, min = 0, max = 1) => Math.min(max, Math.max(min, x));
const text = (tag, content, className) => el(tag, { className, text: content });

function svgWith(tag, attrs, ...children) {
  const node = svgEl(tag, attrs);
  node.append(...children);
  return node;
}

// ---- the bracket ----

// Where the phone view is centred through the day: [minute, centre x, centre y, width]. It rests on the whole
// bracket, then travels in to each match as it is decided.
function cameraPath({ full, shot, champion }) {
  const stops = [
    [540, full],
    [556, full],
  ];
  const hold = (from, to, view) => stops.push([from, view], [to, view]);
  hold(592, 612, shot(MATCHES[0]));
  hold(634, 652, shot(MATCHES[1]));
  hold(674, 692, shot(MATCHES[2]));
  hold(714, 730, shot(MATCHES[3]));
  hold(745, 760, full);
  hold(780, 812, shot(MATCHES[4], 330));
  hold(834, 856, shot(MATCHES[5], 330));
  hold(880, 905, full);
  hold(924, 934, shot(MATCHES[6], 330));
  hold(946, 956, champion);
  hold(972, 981, full);
  return stops;
}

function buildBracket() {
  const svg = svgEl('svg', {
    class: 'day-bracket',
    role: 'img',
    'aria-label': 'A sample eight-person knockout bracket, filling in through the day',
    'data-surface': 'field',
  });
  let layout = null;

  function draw() {
    const width = svg.clientWidth;
    const height = svg.clientHeight;
    if (!width || !height) return;
    const phone = !window.matchMedia(WIDE_LAYOUT).matches;
    const column = phone ? 150 : width / 4;
    const boardHeight = phone ? 416 : height;
    const drop = phone ? 22 : 8;
    const size = phone ? 26 : 18;
    const lift = phone ? 9 : 10;
    const y = (round, i) => ((i + 0.5) * boardHeight) / (8 >> round) + drop;

    let base = '';
    const wins = [];
    const names = COMPETITORS.map((name, i) =>
      svgWith('text', { x: 0, y: y(0, i) - lift, 'font-size': size }, name),
    );
    const advanced = [];
    MATCHES.forEach((match) => {
      const left = match.round * column;
      const right = left + column;
      const top = y(match.round, match.index * 2);
      const bottom = y(match.round, match.index * 2 + 1);
      const out = y(match.round + 1, match.index);
      const from = match.winner === match.a ? top : bottom;
      const final = match.round === 2;
      base += `M${left} ${top}H${right}V${bottom}H${left}`;
      wins.push(
        svgEl('path', {
          class: 'day-win',
          pathLength: 1,
          d: `M${left} ${from}H${right}V${out}H${final ? right + column : right + 2}`,
        }),
      );
      advanced.push(
        svgWith(
          'text',
          {
            class: final ? 'day-champion' : '',
            x: right + (phone ? 8 : 12),
            y: out - lift,
            'font-size': final ? size * 1.35 : size,
          },
          COMPETITORS[match.winner],
        ),
      );
    });
    base += `M${3 * column} ${y(3, 0)}H${4 * column}`;
    svg.replaceChildren(
      svgEl('path', { class: 'day-lines', d: base }),
      ...wins,
      ...names,
      ...advanced,
    );

    const fullWidth = Math.max(4 * column + 74, ((boardHeight + 30) * width) / height);
    layout = {
      width,
      height,
      phone,
      wins,
      names,
      advanced,
      camera: cameraPath({
        full: [fullWidth / 2 - fullWidth * 0.055, boardHeight / 2 + drop - 6, fullWidth],
        shot: (match, across = 306) => [
          match.round * column + across / 2 - 16,
          y(match.round + 1, match.index) - 10,
          across,
        ],
        champion: [3.5 * column - 14, y(3, 0) - 16, 230],
      }),
    };
  }

  function frameView(now) {
    const { width, height, phone, camera } = layout;
    if (!phone) return `0 0 ${width} ${height}`;
    const next = camera.findIndex(([minute]) => minute > now);
    const [fromMinute, from] = camera[next - 1] ?? camera[0];
    const [toMinute, to] = camera[next] ?? camera.at(-1);
    const u = between((now - fromMinute) / (toMinute - fromMinute || 1));
    const eased = u * u * (3 - 2 * u);
    const [x, y, across] = from.map((value, i) => value + (to[i] - value) * eased);
    const down = (across * height) / width;
    return `${x - across / 2} ${y - down / 2} ${across} ${down}`;
  }

  function paint(now, held) {
    if (!layout) return;
    svg.setAttribute('viewBox', frameView(now));
    const drawn = MATCHES.map((match) => between((now - match.at) / LINE_DRAW_MINUTES));
    const isOut = (round, who) =>
      MATCHES.some((match, k) => match.round === round && match.loser === who && drawn[k] > 0);
    layout.wins.forEach((path, k) => {
      path.style.strokeDashoffset = 1 - drawn[k];
      path.style.visibility = drawn[k] ? '' : 'hidden';
      path.classList.toggle('is-waiting', held !== null && MATCHES[k].at > held);
    });
    layout.names.forEach((name, i) => {
      name.classList.toggle('is-hidden', now < DAY_START + 4 + i * 1.3);
      name.classList.toggle('is-out', isOut(0, i));
    });
    layout.advanced.forEach((name, k) => {
      name.classList.toggle('is-waiting', held !== null && MATCHES[k].at > held);
      name.classList.toggle('is-hidden', drawn[k] < 0.75);
      name.classList.toggle('is-out', isOut(MATCHES[k].round + 1, MATCHES[k].winner));
    });
  }

  return { svg, draw, paint, isPhone: () => layout?.phone ?? false };
}

// ---- the three screens ----

// Replaces a screen's content only when what it says has changed, so a screen that is holding stays still.
function screen(className, attrs = {}) {
  const node = el('div', { className, attrs });
  let shown = null;
  return {
    node,
    show(key, build) {
      if (key === shown) return;
      shown = key;
      node.replaceChildren(...build());
    },
  };
}

function projectorView(known, justBack) {
  const { minute, last, next } = known;
  if (minute < DOORS_UNTIL)
    return { round: 'Welcome', lines: [['day-big', 'Doors open']], foot: 'First match at 10:00' };
  if (!next)
    return {
      round: 'Final',
      champion: true,
      lines: [
        ['day-big', COMPETITORS[last.winner]],
        ['day-small', `Beat ${COMPETITORS[last.loser]}, ${last.votes}`],
      ],
      foot: 'Results stay on screen',
    };
  if (last && (justBack || minute - last.at < WINNER_ON_SCREEN))
    return {
      round: last.name,
      lines: [
        ['day-small', 'Winner'],
        ['day-big', COMPETITORS[last.winner]],
        ['day-small', `Beat ${COMPETITORS[last.loser]}, ${last.votes}`],
      ],
      foot: `Up next: ${next.name}`,
    };
  return {
    round: next.name,
    lines: [
      ['day-big', COMPETITORS[next.a]],
      ['day-small', 'against'],
      ['day-big', COMPETITORS[next.b]],
    ],
    foot: 'Being decided',
  };
}

function drawProjector(view) {
  return [
    el('div', { className: 'day-projector-row' }, [
      text('strong', EVENT_NAME),
      text('span', view.round),
    ]),
    el('div', { className: 'day-projector-stage' }, [
      ...(view.champion ? [text('span', 'Champion', 'day-champion-label')] : []),
      ...view.lines.map(([className, line]) => text('p', line, className)),
    ]),
    el('div', { className: 'day-projector-row' }, [text('span', view.foot)]),
  ];
}

const pair = (a, b) => el('li', {}, b ? [text('strong', a), text('span', b)] : [text('strong', a)]);

function drawTablet({ tablet, offline, waiting }) {
  const { minute, next, last, published } = tablet;
  const body = [];
  if (!next) {
    body.push(
      text('p', published && !offline ? 'Published' : 'All matches done', 'day-screen-title'),
      el('ol', { className: 'day-list' }, [
        pair(`1st ${COMPETITORS[last.winner]}`),
        pair(`2nd ${COMPETITORS[last.loser]}`),
      ]),
    );
  } else if (minute < DOORS_UNTIL) {
    body.push(
      text('p', 'Ready to draw', 'day-screen-title'),
      text('p', '8 competitors, 3 judges', 'day-note'),
    );
  } else {
    body.push(
      text('p', next.name, 'day-screen-title'),
      el('ul', { className: 'day-list' }, [pair(COMPETITORS[next.a]), pair(COMPETITORS[next.b])]),
    );
  }
  if (waiting > 0)
    body.push(
      text('p', String(waiting), 'day-waiting tabular-nums'),
      text('p', `${waiting > 1 ? 'results' : 'result'} saved here, waiting to send`, 'day-note'),
    );
  else
    body.push(
      text('p', offline ? 'Offline. Every tap is saved here.' : 'All saved and sent', 'day-note'),
    );
  return body;
}

function drawPhone({ minute, done, last, published }) {
  if (!last)
    return [
      text('p', EVENT_NAME, 'day-screen-title'),
      text(
        'p',
        minute < DOORS_UNTIL ? 'The draw appears here.' : 'First up: Aiman and Hana.',
        'day-note',
      ),
    ];
  return [
    text('p', 'Latest results', 'day-screen-title'),
    el(
      'ul',
      { className: 'day-list day-list-stacked' },
      done
        .slice(-3)
        .reverse()
        .map((match) => pair(COMPETITORS[match.winner], `beat ${COMPETITORS[match.loser]}`)),
    ),
    ...(published ? [text('p', 'Results sheet ready', 'day-note')] : []),
  ];
}

// ---- the green behind it all ----

function buildBackdrop() {
  const arches = buildArches();
  const green = el('div', { className: 'day-green', attrs: FIELD }, [arches]);
  // What is left when the wifi goes: the same three arches as broken lines on graphite.
  const ghost = svgWith(
    'svg',
    { class: 'day-ghost', viewBox: '0 0 1272 640' },
    svgEl('path', {
      d:
        'M432 640a204 204 0 0 1 408 0M552 640a84 84 0 0 1 168 0M216 640a420 420 0 0 1 840 0' +
        'M336 640a300 300 0 0 1 600 0M0 640a636 636 0 0 1 1272 0M120 640a516 516 0 0 1 1032 0',
    }),
  );
  const node = el('div', { className: 'day-backdrop', attrs: { 'aria-hidden': 'true' } }, [
    ghost,
    green,
  ]);

  // The colour drains to, or floods from, the middle of what is on screen.
  function wave(offline) {
    if (reducedMotion() || typeof green.animate !== 'function') return;
    const top = node.getBoundingClientRect().top;
    const at = `at 50% ${window.innerHeight * 0.55 - top}px`;
    const reach = Math.hypot(window.innerWidth / 2, window.innerHeight * 0.56);
    const frames = [{ clipPath: `circle(${reach}px ${at})` }, { clipPath: `circle(0px ${at})` }];
    green.getAnimations().forEach((animation) => animation.cancel());
    green.animate(offline ? frames : frames.reverse(), {
      duration: offline ? 750 : 900,
      easing: offline ? 'cubic-bezier(.45,.05,.6,.95)' : 'cubic-bezier(.3,.6,.3,1)',
    });
  }
  return { node, wave, sweep: () => sweepArches(arches) };
}

/**
 * Builds the demo. `band` is the element that holds every part (it gets `.is-offline`); call `start()` once the parts
 * are in the document. Returns the parts to place: `backdrop`, `bracket`, `screens`, `clock`.
 */
export function buildEventDay(band) {
  let now = RESTING_MINUTE;
  let cutAt = null;
  let restored = false;
  let wasOffline = false;
  let justBack = false;
  let flashTimer = 0;
  let frame = 0;

  const backdrop = buildBackdrop();
  const bracket = buildBracket();
  const projector = screen('day-projector', { 'data-surface': 'stage' });
  const tablet = screen('day-screen');
  const phone = screen('day-screen');

  const projectorCaption = el('figcaption', { className: 'day-caption', attrs: FIELD });
  const figure = (className, view, caption) =>
    el('figure', { className: `day-figure ${className}` }, [view.node, caption]);
  const caption = (words) =>
    el('figcaption', { className: 'day-caption', text: words, attrs: FIELD });
  const screens = el(
    'section',
    { className: 'day-screens', attrs: { 'aria-label': 'What each screen shows' } },
    [
      figure('day-figure-projector', projector, projectorCaption),
      figure('day-figure-tablet', tablet, caption('The organiser’s tablet')),
      figure('day-figure-phone', phone, caption('A phone in the crowd')),
    ],
  );

  const time = el('span', { className: 'day-time tabular-nums' });
  const play = el('button', {
    className: 'day-play action action-outline',
    text: 'Play',
    attrs: { type: 'button' },
  });
  const wifi = el(
    'button',
    { className: 'day-wifi', attrs: { type: 'button', role: 'switch', 'aria-checked': 'true' } },
    [
      el('span', { className: 'day-wifi-track', attrs: { 'aria-hidden': 'true' } }),
      document.createTextNode('Venue wifi'),
    ],
  );
  const saying = el('p', { className: 'day-saying', attrs: { 'aria-live': 'polite' } });
  const range = el('input', {
    className: 'day-range',
    attrs: {
      type: 'range',
      min: String(DAY_START),
      max: String(DAY_END),
      step: '1',
      'aria-label': 'Time of day in the sample event',
    },
  });
  const jumps = el(
    'div',
    { className: 'day-jumps' },
    JUMPS.map(([minute, label]) => {
      const button = el('button', { text: label, attrs: { type: 'button' } });
      button.addEventListener('click', () => {
        cutAt = null;
        restored = false;
        run(minute, Math.max(60, Math.abs(minute - now) / JUMP_SECONDS));
      });
      return button;
    }),
  );
  const clock = el('div', { className: 'day-clock', attrs: FIELD }, [
    el('div', { className: 'day-clock-inner' }, [
      el('div', { className: 'day-clock-row' }, [time, play, wifi]),
      saying,
      range,
      jumps,
    ]),
  ]);

  const held = () => heldMinute(now, { cutAt, restored });

  function changeConnection(offline, last) {
    wasOffline = offline;
    band.classList.toggle('is-offline', offline);
    backdrop.wave(offline);
    clearTimeout(flashTimer);
    justBack = !offline && Boolean(last);
    if (offline) return;
    backdrop.sweep();
    // The result that was waiting gets its moment on the projector before the next match takes over.
    flashTimer = setTimeout(() => {
      justBack = false;
      render();
    }, RETURN_FLASH_MS);
  }

  function render() {
    const heldAt = held();
    const room = roomAt(now, heldAt);
    if (room.offline !== wasOffline) changeConnection(room.offline, room.tablet.last);

    range.value = String(now);
    range.style.setProperty(
      '--day-progress',
      `${((now - DAY_START) / (DAY_END - DAY_START)) * 100}%`,
    );
    time.textContent = clockText(now);
    wifi.setAttribute('aria-checked', String(!room.offline));
    const words = captionAt(now, heldAt, { restored });
    if (saying.textContent !== words) saying.textContent = words;
    range.setAttribute('aria-valuetext', `${clockText(now)}. ${words}`);
    projectorCaption.textContent = room.offline
      ? 'The projector holds its last screen until the wifi returns'
      : 'The projector';

    bracket.paint(now, heldAt);
    const view = projectorView(room.crowd, justBack);
    projector.show(JSON.stringify(view), () => drawProjector(view));
    const { tablet: t, crowd: c } = room;
    tablet.show(
      [t.done.length, t.minute < DOORS_UNTIL, t.published, room.offline, room.waiting].join(),
      () => drawTablet(room),
    );
    phone.show([c.done.length, c.minute < DOORS_UNTIL, c.published].join(), () => drawPhone(c));
  }

  function setNow(minute) {
    const wasIn = inScriptedDrop(now);
    now = clampMinute(minute);
    // Each time the day runs into its own drop, the drop happens again.
    if (!inScriptedDrop(now) ? now < DROP_FROM : !wasIn && cutAt === null) restored = false;
    render();
  }

  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
    play.textContent = now >= DAY_END ? 'Play again' : 'Play';
    saying.setAttribute('aria-live', 'polite');
  }

  function run(to, rate = PLAY_RATE, { slowWhenHeld = false } = {}) {
    stop();
    if (reducedMotion()) {
      setNow(to);
      stop();
      return;
    }
    let before = performance.now();
    play.textContent = 'Pause';
    saying.setAttribute('aria-live', 'off'); // a sentence every second would bury a screen reader
    const step = (at) => {
      const seconds = Math.min(50, at - before) / 1000;
      before = at;
      const pace = slowWhenHeld && held() !== null ? HELD_SLOWDOWN : 1;
      const move = rate * pace * seconds * Math.sign(to - now || 1);
      if (Math.abs(to - now) <= Math.abs(move)) {
        setNow(to);
        stop();
        return;
      }
      setNow(now + move);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  }

  play.addEventListener('click', () => {
    if (frame) {
      stop();
      return;
    }
    if (now >= DAY_END) {
      cutAt = null;
      setNow(DAY_START);
    }
    run(DAY_END, PLAY_RATE, { slowWhenHeld: true });
  });
  range.addEventListener('input', () => {
    stop();
    setNow(Number(range.value));
  });
  wifi.addEventListener('click', () => {
    if (held() !== null) {
      cutAt = null;
      restored = inScriptedDrop(now);
    } else {
      cutAt = now;
    }
    render();
  });

  // On a phone the bracket itself can be swiped through the day. Up and down still scroll the page (touch-action).
  let swipe = null;
  bracket.svg.addEventListener('pointerdown', (event) => {
    if (!bracket.isPhone()) return;
    swipe = { x: event.clientX, minute: now };
    stop();
  });
  bracket.svg.addEventListener('pointermove', (event) => {
    if (swipe) setNow(swipe.minute + (swipe.x - event.clientX) * 0.45);
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave'])
    bracket.svg.addEventListener(type, () => {
      swipe = null;
    });

  render();

  function layOut() {
    bracket.draw();
    // The arches stand on the bracket's lower edge.
    const top = band.getBoundingClientRect().top;
    const bandWidth = Math.max(1180, band.clientWidth);
    const foot = bracket.svg.getBoundingClientRect().bottom - top;
    backdrop.node.style.setProperty('--day-arch-top', `${foot - (bandWidth * 640) / 1272 + 20}px`);
    render();
  }

  function start() {
    layOut();
    if (typeof ResizeObserver === 'function') new ResizeObserver(layOut).observe(bracket.svg);
    if (reducedMotion()) return;
    setNow(DAY_START);
    const open = () =>
      setTimeout(() => {
        // Not if the visitor has already taken the controls.
        if (!frame && now === DAY_START && cutAt === null) run(RESTING_MINUTE, OPENING_RATE);
      }, 500);
    (document.fonts?.ready ?? Promise.resolve()).then(open);
  }

  return { backdrop: backdrop.node, bracket: bracket.svg, screens, clock, start };
}
