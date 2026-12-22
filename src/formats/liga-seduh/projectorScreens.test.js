// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import {
  selectLigaScreen,
  hasLigaProjectorContent,
  ligaPages,
  ligaBand,
} from './projectorScreens.js';
import { createLigaViewerBody, cutWords } from './viewerBody.js';
import { describeProjectorContract } from '../../core/stageProjector.testkit.js';

const longName = 'Muhammad Abdul-Rahman bin Haji Mohd Yusof al-Brunei the Third';

const row = (position, name, points, extra = {}) => ({
  position,
  name,
  points,
  wins: 0,
  played: 2,
  withdrawn: false,
  level: false,
  ...extra,
});
const matchOf = (number, extra = {}) => ({
  id: `m${number}`,
  round: 1,
  number,
  kind: 'triad',
  decided: true,
  brewers: ['Alya', 'Bima', 'Citra'],
  places: [
    { name: 'Alya', place: 1, points: 3 },
    { name: 'Bima', place: 2, points: 1 },
    { name: 'Citra', place: 3, points: 0 },
  ],
  absent: null,
  ...extra,
});

const live = {
  eventName: 'Liga Test',
  phase: 'live',
  brewers: 4,
  rounds: { current: 2, total: 2 },
  table: [
    row(1, 'Alya', 6),
    row(2, 'Bima', 4),
    row(3, 'Citra', 3, { level: true }),
    row(3, 'Dewi', 3, { level: true }),
  ],
  cut: { contested: ['Citra', 'Dewi'], places: 1, settled: null },
  nowPlaying: [matchOf(1), matchOf(2, { decided: false, places: null })],
  recent: [matchOf(1)],
  final: null,
  champion: null,
};

const textOf = (page) => {
  const div = document.createElement('div');
  div.append(...page.render());
  return div.textContent;
};
const allText = (payload) => ligaPages(payload).map(textOf).join('\n');

describe('Liga projector pages', () => {
  it('before the first match there is one "Starting soon" page', () => {
    const pages = ligaPages({ eventName: 'L', phase: 'setup', brewers: 6, table: [] });
    expect(pages.map((p) => p.kind)).toEqual(['start']);
    expect(textOf(pages[0])).toContain('6 brewers');
  });

  it('loops the table, the round and the latest results once under way', () => {
    expect(ligaPages(live).map((p) => p.kind)).toEqual(['table', 'round', 'latest']);
  });

  it('shows points, never a vote count, and says a match is being decided until it is confirmed', () => {
    const text = allText(live);
    expect(text).toContain('1st Alya');
    expect(text).toContain('3 pts');
    expect(text).toContain('Being decided');
    expect(text).not.toMatch(/vote/i);
  });

  it('says in words that two brewers are level for the last Final place', () => {
    expect(cutWords(live.cut)).toBe('Level for the last Final place: Citra, Dewi.');
    expect(allText(live)).toContain('(level)');
  });

  it('once the tie is settled it says how and who went through', () => {
    const settled = { ...live.cut, settled: { method: 'coin_toss', through: ['Dewi'] } };
    expect(cutWords(settled)).toBe('Level at the cut. Dewi goes through (Coin toss).');
  });

  it('names who did not come, in words', () => {
    const text = allText({
      ...live,
      nowPlaying: [matchOf(1, { kind: 'walkover', absent: 'Bima', brewers: ['Alya', 'Bima'] })],
    });
    expect(text).toContain('Walkover: Bima did not come');
  });

  it('a decided Final goes to the champion screen', () => {
    const done = {
      ...live,
      phase: 'complete',
      champion: { name: 'Bima', runnerUp: 'Alya', thirdPlace: 'Citra' },
    };
    expect(selectLigaScreen(done)).not.toBe(selectLigaScreen(live));
    expect(ligaBand(done).sectionLabel).toBe('Final result');
  });

  it('a long table pages without splitting a level pair', () => {
    const rows = Array.from({ length: 11 }, (_, i) => row(i + 1, `Brewer ${i + 1}`, 20 - i));
    rows[7] = row(8, 'Level A', 5);
    rows[8] = row(8, 'Level B', 5);
    const pages = ligaPages({ ...live, table: rows }).filter((p) => p.kind === 'table');
    expect(pages.length).toBe(2);
    const second = textOf(pages[1]);
    expect(second.includes('Level A') && second.includes('Level B')).toBe(true);
  });
});

describe('Liga phone body', () => {
  const mount = (payload) => {
    const host = document.createElement('div');
    createLigaViewerBody().renderBody(host, payload);
    return host.textContent;
  };

  it('shows the table, the round and the cut note in words, no vote counts', () => {
    const text = mount(live);
    expect(text).toContain('The table');
    expect(text).toContain('Round 2');
    expect(text).toContain('Level for the last Final place');
    expect(text).not.toMatch(/vote/i);
  });

  it('shows the champion with runner-up and 3rd place', () => {
    const text = mount({
      ...live,
      phase: 'complete',
      champion: { name: 'Bima', runnerUp: 'Alya', thirdPlace: 'Citra' },
    });
    expect(text).toContain('Champion');
    expect(text).toContain('Runner-up: Alya');
    expect(text).toContain('3rd place: Citra');
  });
});

describeProjectorContract('Liga projector', {
  selectScreen: selectLigaScreen,
  hasContent: hasLigaProjectorContent,
  samples: {
    setup: { eventName: 'L', phase: 'setup', brewers: 6, table: [] },
    live,
    champion: {
      ...live,
      phase: 'complete',
      champion: { name: 'Bima', runnerUp: 'Alya', thirdPlace: 'Citra' },
    },
  },
  worstCases: [
    {
      label: 'long names',
      payload: {
        ...live,
        table: [row(1, longName, 9), ...live.table.slice(1)],
        nowPlaying: [matchOf(1, { places: [{ name: longName, place: 1, points: 3 }] })],
      },
      mustShow: [longName],
    },
  ],
});
