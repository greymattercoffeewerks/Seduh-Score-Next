// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { buildDashboardBand, createPhaseFold } from './dashboardBand.js';
import { el } from './dom.js';

describe('buildDashboardBand', () => {
  it('sets the event name as text in the one h1, on the green surface', () => {
    const band = buildDashboardBand({ heading: { id: 'h', text: '<i>Cup</i>' }, meta: 'Today' });
    expect(band.dataset.surface).toBe('field');
    expect(band.querySelector('h1').textContent).toBe('<i>Cup</i>');
    expect(band.querySelector('h1').tabIndex).toBe(-1);
  });
});

describe('createPhaseFold', () => {
  const ready = [{ status: 'ready' }];
  const blocked = [{ status: 'blocked' }];
  const press = (fold) => {
    document.body.replaceChildren(fold);
    fold.querySelector('summary').click();
  };

  it('is folded, but opens by itself when a phase is blocked: the reason is inside', () => {
    expect(createPhaseFold()(el('div'), ready).open).toBe(false);
    expect(createPhaseFold()(el('div'), blocked).open).toBe(true);
  });

  it('keeps what the person chose when the dashboard repaints, either way', () => {
    const fold = createPhaseFold();
    press(fold(el('div'), ready));
    expect(fold(el('div'), ready).open).toBe(true);
    const other = createPhaseFold();
    press(other(el('div'), blocked));
    expect(other(el('div'), blocked).open).toBe(false);
  });
});
