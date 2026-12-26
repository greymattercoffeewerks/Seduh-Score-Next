import { describe, it, expect } from 'vitest';
import { placesState, buildPlacesBar, MAX_MARKS } from './placesBar.js';

describe('placesState', () => {
  it('says how many are left, and changes the words when a quarter or fewer remain', () => {
    expect(placesState(16, 10).text).toBe('6 of 16 places left');
    expect(placesState(16, 12)).toMatchObject({ kind: 'low', text: 'Only 4 places left' });
    expect(placesState(16, 15).text).toBe('Only 1 place left');
    expect(placesState(16, 16)).toMatchObject({ kind: 'full', text: 'Every place is taken' });
    expect(placesState(16, 11).kind).toBe('open');
  });
  it('never shows more taken than the limit (a limit lowered after people registered)', () => {
    expect(placesState(8, 11)).toMatchObject({ kind: 'full', taken: 8, left: 0 });
  });
});

describe('buildPlacesBar', () => {
  it('draws one mark per place, the taken ones filled, hidden from assistive tech', () => {
    const node = buildPlacesBar(16, 10);
    expect(node.querySelectorAll('.places-marks i')).toHaveLength(16);
    expect(node.querySelectorAll('.places-marks i.is-taken')).toHaveLength(10);
    expect(node.querySelector('.places-marks').getAttribute('aria-hidden')).toBe('true');
  });
  it('uses one solid bar above the mark limit', () => {
    const node = buildPlacesBar(MAX_MARKS + 80, 30);
    expect(node.querySelector('.places-marks')).toBeNull();
    expect(node.querySelector('.places-solid b').style.width).toBe('25%');
  });
  it('switches to the solid bar just above the mark limit', () => {
    expect(buildPlacesBar(MAX_MARKS, 1).querySelectorAll('.places-marks i')).toHaveLength(40);
    expect(buildPlacesBar(MAX_MARKS + 1, 1).querySelector('.places-marks')).toBeNull();
  });
  it('has no bar without a limit, and nothing at all with nobody or no count', () => {
    expect(buildPlacesBar(null, 38).textContent).toBe('38 registered');
    expect(buildPlacesBar(null, 0)).toBeNull();
    expect(buildPlacesBar(16, null)).toBeNull();
  });
});
