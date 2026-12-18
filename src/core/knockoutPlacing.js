import { rank } from './ranking.js';

// Tiers arrive best first. An array of ids shares one place. A scored tier
// { ids, scoreOf } ranks its members by descending numeric score. In either
// case ties leave gaps and the caller supplies disjoint tiers.
//
// Empty tiers take no place. The returned tier index counts non-empty tiers
// only, even when a scored tier spans several places.
export function placeTiers(tiers, { firstPlace = 1 } = {}) {
  const placed = [];
  let above = firstPlace - 1;
  let tierIndex = 0;
  for (const tier of tiers) {
    const ids = Array.isArray(tier) ? tier : tier?.ids;
    if (!Array.isArray(ids) || !ids.length) continue;
    if (Array.isArray(tier)) {
      for (const id of ids) placed.push({ id, place: above + 1, tier: tierIndex });
    } else {
      const ranked = rank(ids, (a, b) => tier.scoreOf(b) - tier.scoreOf(a));
      for (const { item: id, position } of ranked) {
        placed.push({ id, place: above + position, tier: tierIndex });
      }
    }
    above += ids.length;
    tierIndex += 1;
  }
  return placed;
}
