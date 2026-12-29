// Made-up data for the preview. Nothing here is a real person, roaster or coffee.
import { createSession, joinGuest, submitAnswer } from '../session.js';

export const SAMPLE_BANNER = 'SAMPLE DATA: a rough preview, nothing is saved or sent';

// Cup C has no farm and no process filled in, on purpose: a blank detail simply never shows.
const SAMPLES = [
  {
    id: 'A',
    revealName: 'Brazil Cerrado',
    revealNote: 'Roasted by Kopi Lorong (sample)',
    details: { maker: 'Fazenda Sample', origin: 'Minas Gerais, Brazil', method: 'Honey' },
  },
  {
    id: 'B',
    revealName: 'Ethiopia Guji',
    revealNote: 'Roasted by Kopi Lorong (sample)',
    details: { maker: 'Sample washing station', origin: 'Guji, Ethiopia', method: 'Washed' },
  },
  {
    id: 'C',
    revealName: 'Colombia Huila',
    revealNote: 'Roasted by Kopi Lorong (sample)',
    details: { origin: 'Huila, Colombia' },
  },
  {
    id: 'D',
    revealName: 'Kenya Nyeri',
    revealNote: 'Roasted by Kopi Lorong (sample)',
    details: { maker: 'Sample cooperative', origin: 'Nyeri, Kenya', method: 'Washed' },
  },
];

const NAMES = [
  'Budi',
  'Mei',
  'Jun',
  'Siti',
  'Arif',
  'Lena',
  'Hana',
  'Dewi',
  'Kofi',
  'Tariq',
  'Nina',
  'Omar',
];

// host: { tier, scale, askBuy, sampleCount }
export function freshSession(host) {
  const { state } = createSession({
    name:
      host.tier === 'session' ? 'Kopi Lorong blind cupping night' : 'Kopi Awak training session',
    tier: host.tier,
    scale: host.scale,
    askBuy: host.askBuy,
    pace: host.pace,
    mode: host.mode,
    samples: SAMPLES.slice(0, host.sampleCount),
  });
  let s = state;
  NAMES.forEach((nickname, i) => {
    const r = joinGuest(s, {
      id: `sim${i}`,
      nickname,
      shareContact: i % 2 === 0,
      contact: `${nickname.toLowerCase()}@example.com`,
    });
    s = r.state;
  });
  return s;
}

// Deterministic "other guests" answer the open samples so the host and projector have something to show.
const TASTES = [
  'Berries',
  'Flowers',
  'Citrus',
  'Stone fruit',
  'Chocolate',
  'Nuts',
  'Caramel',
  'Tea',
];
export function simulateOthers(state) {
  let s = state;
  const ids = Object.keys(s.guests).filter((id) => id.startsWith('sim'));
  ids.forEach((id, gi) => {
    s.samples.forEach((sample, si) => {
      if (si > s.current) return;
      const roll = (gi * 7 + si * 3 + sample.id.charCodeAt(0)) % 10;
      const bias = sample.id === 'B' ? 2 : sample.id === 'A' ? -2 : 0;
      const lift = roll + bias;
      const score =
        s.scale === 'reaction'
          ? lift >= 3
            ? 'like'
            : lift >= 1
              ? 'neutral'
              : 'dislike'
          : Math.max(1, Math.min(10, 4 + Math.round(roll / 2) + bias));
      const r = submitAnswer(s, id, sample.id, {
        score,
        tags: [TASTES[(gi + si) % TASTES.length], TASTES[(gi * 2 + si + 3) % TASTES.length]],
        buy: ['yes', 'maybe', 'no'][(gi + si * 2) % 3],
      });
      s = r.state;
    });
  });
  return s;
}
