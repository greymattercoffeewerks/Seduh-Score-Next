// Behind the Seduh's frame: the site header and the logo's arches in the static page's green band, and the first live
// run drawn as a field narrowing to one champion. bts/index.html reads in full without any of this.
import { buildArches } from '../core/arches.js';
import { svgEl } from '../core/dom.js';
import { askDiscoveryOpen, nightPill } from './pageBand.js';
import { addFindLink, buildPublicHeader } from './publicHeader.js';

export function mountBtsFrame(root, { askDiscovery = askDiscoveryOpen } = {}) {
  const band = root.querySelector('[data-bts-band]');
  const header = buildPublicHeader({ onField: true, active: 'bts', surfaceSwitch: nightPill() });
  // The header takes the exact place of the static way back (its logo goes home), so nothing below it moves.
  band.querySelector('[data-bts-topbar]').replaceWith(header);
  band.prepend(buildArches());
  void askDiscovery().then((open) => {
    if (open) addFindLink(header);
  });
  drawFunnel(root.querySelector('.bts-funnel'));
}

const WIDTH = 1000;
const HEIGHT = 200;

/**
 * One line per competitor, left to right through the rounds: a line stops where that competitor did, and the one that
 * reaches the end is gold. `field` is the head count at each round, read from the figures on the page ([17, 8, 4, 1]).
 * The order of the lines means nothing (it is not a seeding), so the drawing is decoration beside the figures.
 */
export function funnelLines(field) {
  const step = WIDTH / field.length;
  const x = (round) => step * round + 6;
  const y = (place, round) =>
    field[round] === 1 ? HEIGHT / 2 : 8 + ((HEIGHT - 16) * place) / (field[round] - 1);
  // Who goes on: spread evenly through the field, so the lines never cross.
  const next = (place, round) => {
    const survivors = Array.from({ length: field[round + 1] }, (_, i) =>
      Math.floor(((i + 0.5) * field[round]) / field[round + 1]),
    );
    return survivors.indexOf(place);
  };
  return Array.from({ length: field[0] }, (_, start) => {
    let d = `M${x(0)} ${y(start, 0)}`;
    let place = start;
    for (let round = 0; round < field.length; round += 1) {
      const from = x(round);
      const level = y(place, round);
      const to = round + 1 < field.length ? next(place, round) : -1;
      if (to === -1) {
        const last = round === field.length - 1;
        return { d: `${d}H${last ? WIDTH - 6 : from + step * 0.42}`, champion: last };
      }
      const mid = from + step * 0.72;
      d += `H${from + step * 0.44}C${mid} ${level} ${mid} ${y(to, round + 1)} ${x(round + 1)} ${y(to, round + 1)}`;
      place = to;
    }
    return { d, champion: false };
  });
}

function drawFunnel(funnel) {
  const field = [...funnel.querySelectorAll('b')].map((node) => Number(node.textContent));
  if (field.length < 2 || !field.every((n) => n > 0)) return;
  const lines = funnelLines(field).sort((a, b) => Number(a.champion) - Number(b.champion));
  const svg = svgEl('svg', {
    viewBox: `0 0 ${WIDTH} ${HEIGHT}`,
    preserveAspectRatio: 'none',
    class: 'bts-run',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  svg.append(
    ...lines.map(({ d, champion }) =>
      svgEl('path', { d, ...(champion && { class: 'is-champion', pathLength: '1' }) }),
    ),
  );
  funnel.prepend(svg);
}
