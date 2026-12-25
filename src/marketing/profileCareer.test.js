// The career line: which competitions it draws, in what order, and that the control says each one in words.
import { describe, expect, it } from 'vitest';
import { buildCareerLine, careerEntries, yearMarks } from './profileCareer.js';

const entry = (over = {}) => ({
  kind: 'competed',
  title: 'Cup',
  organiser: null,
  team: null,
  date: null,
  year: 2025,
  placing: null,
  provenance: 'seduh_score',
  membership: null,
  ...over,
});

const move = (input, value) => {
  input.value = String(value);
  input.dispatchEvent(new Event('input'));
};

describe('careerEntries', () => {
  it('keeps what the totals count, oldest first: no judging, no unconfirmed team link, nothing undated', () => {
    const titles = careerEntries([
      entry({ title: 'New', date: '2026-11-02', year: 2026 }),
      entry({ title: 'Judged', kind: 'judged' }),
      entry({ title: 'Claimed team', membership: 'self_reported' }),
      entry({ title: 'Confirmed team', membership: 'confirmed', year: 2024 }),
      entry({ title: 'Undated', year: null }),
      entry({ title: 'Old', year: 2023 }),
    ]).map((e) => e.title);
    expect(titles).toEqual(['Old', 'Confirmed team', 'New']);
  });
});

describe('yearMarks', () => {
  it('marks the first competition of each year', () => {
    const points = [2023, 2023, 2024, 2026].map((year) => entry({ year }));
    expect(yearMarks(points)).toEqual([
      { index: 0, year: 2023 },
      { index: 2, year: 2024 },
      { index: 3, year: 2026 },
    ]);
  });

  it('leaves out a year that would run into the one before it on a phone', () => {
    const points = Array.from({ length: 28 }, (_, i) => entry({ year: i < 27 ? 2024 + i : 2060 }));
    const marks = yearMarks(points);
    marks.slice(1).forEach((m, i) => expect(m.index - marks[i].index).toBeGreaterThanOrEqual(4));
  });
});

describe('buildCareerLine', () => {
  it('draws nothing for fewer than two competitions', () => {
    expect(buildCareerLine([])).toBeNull();
    expect(buildCareerLine([entry(), entry({ kind: 'judged' })])).toBeNull();
  });

  it('starts on the best result, and each step says what it is, on screen and to a screen reader', () => {
    const section = buildCareerLine([
      entry({
        title: 'Kiulap Open',
        date: '2026-11-02',
        year: 2026,
        placing: 1,
        organiser: 'Org A',
      }),
      entry({ title: 'Seria', year: 2024, provenance: 'self_reported' }),
      entry({ title: 'Miri', year: 2025, placing: 4 }),
    ]);
    const input = section.querySelector('input[type="range"]');
    expect(input.max).toBe('2');
    expect(input.value).toBe('2');
    expect(section.querySelector('.career-place').textContent).toBe('1st');
    expect(section.querySelector('.career-title').textContent).toBe('Kiulap Open');
    expect(input.getAttribute('aria-valuetext')).toBe('Nov 2026, Org A, Kiulap Open, 1st');

    move(input, 0);
    expect(section.querySelector('.career-title').textContent).toBe('Seria');
    expect(section.querySelector('.career-place').hidden).toBe(true);
    // Someone's own claim never passes as a recorded result.
    expect(section.querySelector('.career-detail').textContent).toBe(
      '2024, Self-reported, not verified by Seduh',
    );
    const dots = [...section.querySelectorAll('.career-point')];
    expect(dots.map((d) => d.classList.contains('is-current'))).toEqual([true, false, false]);
    expect(dots.map((d) => d.classList.contains('is-podium'))).toEqual([false, false, true]);
  });

  it('puts a better finish higher, and an unrecorded one with the lowest', () => {
    const section = buildCareerLine(
      [1, 3, 9, null].map((placing, i) => entry({ placing, year: 2020 + i })),
    );
    const tops = [...section.querySelectorAll('.career-point')].map((d) => parseFloat(d.style.top));
    expect(tops[0]).toBeLessThan(tops[1]);
    expect(tops[1]).toBeLessThan(tops[2]);
    expect(tops[2]).toBe(tops[3]);
  });

  it('reads the point from where the pointer is, clamped to the ends', () => {
    const section = buildCareerLine(
      [1, 2, 3, 4].map((p, i) => entry({ placing: p, year: 2020 + i })),
    );
    const input = section.querySelector('input');
    input.getBoundingClientRect = () => ({ left: 100, width: 400 });
    const press = (type, clientX) =>
      input.dispatchEvent(Object.assign(new Event(type), { clientX, pointerType: 'touch' }));
    press('pointermove', 350); // not pressed: a finger passing over does nothing
    expect(input.value).toBe('0');
    press('pointerdown', 350);
    press('pointermove', 350);
    expect(input.value).toBe('2');
    press('pointerup', 9999);
    expect(input.value).toBe('3');
    press('pointermove', 100);
    expect(input.value).toBe('3');
  });
});
