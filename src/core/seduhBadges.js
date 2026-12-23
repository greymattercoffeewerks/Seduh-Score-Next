// The anonymous read behind the badges on a Seduh ID person page: public.public_seduh_badges(p_handle) (migration
// 20270120100000). The database decides who holds which badge (one rule, so the page, the share card and the rarity numbers
// cannot disagree); this file only rebuilds the answer from known keys, type-checked, so a malformed or future-shaped answer
// shows less and never throws. Pure shaping (normaliseBadges) is split from the read (fetchSeduhBadges) so tests need no client.
import { getSupabase } from './supabaseClient.js';

export const EMPTY_BADGES = Object.freeze({
  hasBadges: false,
  earned: [],
  granted: [],
  locked: [],
  progress: {},
  earnedTotal: 0,
});

const KEY = /^[a-z][a-z0-9_]{2,40}$/;
const TIERS = ['bronze', 'silver', 'gold', 'teal'];
const BANDS = [1, 5, 10, 25];

const list = (v) => (Array.isArray(v) ? v : []);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const tier = (v) => (TIERS.includes(v) ? v : 'bronze');
const dateOrNull = (v) =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;
// Rarity is a rounded band (top N percent) or nothing; any other value is dropped.
const band = (v) => (Number.isInteger(v) && BANDS.includes(v) ? v : null);

function badge(raw) {
  if (!isObj(raw) || typeof raw.key !== 'string' || !KEY.test(raw.key)) return null;
  return {
    key: raw.key,
    tier: tier(raw.tier),
    on: dateOrNull(raw.earned_on ?? raw.granted_on),
    band: band(raw.band),
  };
}

/** Shapes the door's answer. Anything that is not an object with has_badges true is "no badges". */
export function normaliseBadges(raw) {
  if (!isObj(raw) || raw.has_badges !== true) return EMPTY_BADGES;
  const earned = list(raw.earned).map(badge).filter(Boolean).slice(0, 40);
  const granted = list(raw.granted).map(badge).filter(Boolean).slice(0, 40);
  const locked = list(raw.locked)
    .map((b) =>
      isObj(b) && typeof b.key === 'string' && KEY.test(b.key)
        ? { key: b.key, tier: tier(b.tier), awardable: b.awardable !== false }
        : null,
    )
    .filter(Boolean)
    .slice(0, 40);
  const progress = {};
  if (isObj(raw.progress)) {
    for (const [k, v] of Object.entries(raw.progress)) {
      if (
        KEY.test(k) &&
        isObj(v) &&
        Number.isInteger(v.have) &&
        Number.isInteger(v.need) &&
        v.need > 0
      ) {
        progress[k] = { have: Math.max(0, Math.min(v.have, v.need)), need: v.need };
      }
    }
  }
  const total = Number.isInteger(raw.earned_total) && raw.earned_total > 0 ? raw.earned_total : 0;
  return { hasBadges: true, earned, granted, locked, progress, earnedTotal: total };
}

export async function fetchSeduhBadges(handle, client = getSupabase()) {
  const { data, error } = await client.rpc('public_seduh_badges', { p_handle: handle });
  if (error) throw error;
  return normaliseBadges(data);
}
