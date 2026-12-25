import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { deriveSetupSteps, neighbours } from './setupGuide.js';
import { buildSetupGuideCard, buildGuideNav } from './setupGuideCard.js';
import { dashboardTourSteps, setupTourSteps, rosterTourSteps, heatsTourSteps } from './tours.js';

const stage = { id: 's1' };
const done = (steps) => steps.steps.map((s) => s.done);

describe('deriveSetupSteps', () => {
  it('an empty event has nothing done and points at the stage plan first', () => {
    const r = deriveSetupSteps({ eventId: 'e1' });
    expect(done(r)).toEqual([false, false, false, false]);
    expect(r.current).toBe('stages');
    expect(r.ready).toBe(false);
    expect(r.steps[2].href).toBe('#/events/e1/setup');
  });

  it('stages with no roster point at competitors next', () => {
    const r = deriveSetupSteps({ eventId: 'e1', stages: [stage], hasHeatsFlags: [false] });
    expect(r.current).toBe('competitors');
    expect(r.steps[2].href).toBe('#/events/e1/stages/s1/heats');
  });

  it('heats are done only when the FIRST stage has them', () => {
    const r = deriveSetupSteps({
      eventId: 'e1',
      stages: [stage, { id: 's2' }],
      hasHeatsFlags: [false, true],
      entryCount: 4,
    });
    expect(r.steps[2].done).toBe(false);
    expect(r.current).toBe('heats');
  });

  it('is ready once stages, competitors and first-stage heats exist', () => {
    const r = deriveSetupSteps({
      eventId: 'e1',
      stages: [stage],
      hasHeatsFlags: [true],
      entryCount: 1,
    });
    expect(r.ready).toBe(true);
    expect(r.current).toBe('start');
  });

  it('a first-stage heats flag without any stage is not done', () => {
    const r = deriveSetupSteps({ eventId: 'e1', stages: [], hasHeatsFlags: [true], entryCount: 1 });
    expect(r.steps[2].done).toBe(false);
  });

  it('the start step is never done; only the three before it are', () => {
    const r = deriveSetupSteps({
      eventId: 'e1',
      stages: [stage],
      hasHeatsFlags: [true],
      entryCount: 1,
    });
    expect(done(r)).toEqual([true, true, true, false]);
  });

  it('an unknown roster count (failed read) is not "none yet" and is not done', () => {
    const r = deriveSetupSteps({
      eventId: 'e1',
      stages: [stage],
      hasHeatsFlags: [true],
      entryCount: null,
    });
    expect(r.steps[1].done).toBe(false);
    expect(r.steps[1].detail).toBe('could not check the roster');
    expect(r.ready).toBe(false);
  });

  it('neighbours gives no Back at the start and no Next at the end', () => {
    const { steps } = deriveSetupSteps({ eventId: 'e1' });
    expect(neighbours(steps, 'stages').back).toBeNull();
    expect(neighbours(steps, 'start').next).toBeNull();
    expect(neighbours(steps, 'nope').index).toBe(-1);
  });
});

describe('setup guide card and nav', () => {
  it('marks the current step and says Done in words for finished ones', () => {
    const card = buildSetupGuideCard({
      eventId: 'e1',
      stages: [stage],
      hasHeatsFlags: [false],
      entryCount: 0,
    });
    const items = [...card.querySelectorAll('li')];
    expect(items).toHaveLength(3);
    expect(items[0].textContent).toContain('Done');
    expect(items[1].getAttribute('aria-current')).toBe('step');
    expect(items[0].hasAttribute('aria-current')).toBe(false);
  });

  it('shrinks to one line when setup is complete', () => {
    const card = buildSetupGuideCard({
      eventId: 'e1',
      stages: [stage],
      hasHeatsFlags: [true],
      entryCount: 2,
    });
    expect(card.querySelector('li')).toBeNull();
    expect(card.textContent).toContain('Setup is complete');
  });

  it('the roster strip links back to the stage plan and on to the dashboard', () => {
    const nav = buildGuideNav({ eventId: 'e1', key: 'competitors' });
    expect(nav.textContent).toContain('Step 2 of 4');
    const hrefs = [...nav.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['#/events/e1/setup', '#/events/e1']);
  });

  it('the heats strip goes back to the roster and has no Next', () => {
    const nav = buildGuideNav({ eventId: 'e1', key: 'heats' });
    expect([...nav.querySelectorAll('a')].map((a) => a.textContent)).toEqual([
      'Back: Add the competitors',
    ]);
  });

  it('the stage plan strip has no Back', () => {
    const nav = buildGuideNav({ eventId: 'e1', key: 'stages' });
    expect([...nav.querySelectorAll('a')].map((a) => a.textContent)).toEqual([
      'Next: Add the competitors',
    ]);
  });
});

describe('tour anchors', () => {
  const names = (steps) =>
    steps.map((s) => s.target?.match(/data-tour="([^"]+)"/)?.[1]).filter(Boolean);
  const src = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
  // The exact attribute form, so `ct-guide` is not satisfied by `ct-guide-nav`.
  const drawn = (code, a) =>
    new RegExp(`['"]data-tour['"]: ['"]${a}['"]|dataset\\.tour = ['"]${a}['"]`).test(code);
  const all = [
    'eventDashboardScreen',
    'setupGuideCard',
    'setupScreen',
    'rosterScreen',
    'heatsScreen',
  ]
    .map((f) => src(`./${f}.js`))
    .join('\n');

  it('every step target is set by some Cup Taster screen, in its exact form', () => {
    const wanted = [dashboardTourSteps, setupTourSteps, rosterTourSteps, heatsTourSteps].flatMap(
      names,
    );
    expect(wanted.length).toBeGreaterThan(10);
    for (const a of wanted) expect(drawn(all, a), a).toBe(true);
  });

  it('the guide card carries ct-guide in both its states', () => {
    for (const heats of [false, true]) {
      const card = buildSetupGuideCard({
        eventId: 'e1',
        stages: [stage],
        hasHeatsFlags: [heats],
        entryCount: 1,
      });
      expect(card.getAttribute('data-tour')).toBe('ct-guide');
    }
  });
});
