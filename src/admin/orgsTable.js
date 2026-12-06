// What the Organisations list says about each organisation beyond its counts (spec 7.2): its plan, when it was last active
// and one status word. Pure functions over the three reads the panel already makes (`admin_list_orgs`, `admin_plan_orgs`,
// `admin_org_activity`) and the "window ends within 24 hours" rows of `admin_attention_list`; nothing here touches the page.
import { formatDate } from './format.js';

const HOUR = 3600000;
const DAY = 24 * HOUR;

export const PLAN_FILTERS = Object.freeze([
  { id: 'all', label: 'All' },
  { id: 'annual', label: 'Annual' },
  { id: 'per_event', label: 'Per-event' },
  { id: 'community', label: 'Community' },
]);

// "Now" is for a live organisation; otherwise hours, "Yesterday", days up to two weeks, then the date.
export function lastActiveText(value, now = Date.now()) {
  const t = Date.parse(value);
  if (value === null || value === undefined || Number.isNaN(t)) return 'No events yet';
  const ago = now - t;
  if (ago < 0 || ago < HOUR) return 'Within the hour';
  if (ago < DAY) return `${Math.floor(ago / HOUR)} h ago`;
  const days = Math.floor(ago / DAY);
  if (days === 1) return 'Yesterday';
  if (days <= 14) return `${days} d ago`;
  return formatDate(value);
}

// The first that applies: live, a window ending soon, test only, new, quiet, else active. `state` is a
// `core/vocabulary.js` status state, so the word never rides on colour alone.
export function orgStatus({ createdAt, eventCount, activity, windowEnding }, now = Date.now()) {
  if (activity?.live_now === true) return { state: 'live', label: 'Live now' };
  if (windowEnding === true) return { state: 'attention', label: 'Window ends soon' };
  if (activity?.all_test === true) return { state: 'test', label: 'Test only' };
  const created = Date.parse(createdAt);
  if (!Number.isInteger(eventCount) || eventCount === 0) {
    if (!Number.isNaN(created) && now - created < 7 * DAY) return { state: 'queued', label: 'New' };
  }
  const last = Date.parse(activity?.last_active_at);
  const quiet = Number.isNaN(last) ? created : last;
  if (!Number.isNaN(quiet) && now - quiet >= 30 * DAY) {
    return { state: 'offline', label: `Quiet ${Math.floor((now - quiet) / DAY)} d` };
  }
  return { state: 'done', label: 'Active' };
}

// Rows whose plan matches the filter; an organisation whose plan could not be read shows only under All.
export function filterByPlan(rows, filter, tierOf) {
  if (filter === 'all') return rows;
  return rows.filter((row) => tierOf(row) === filter);
}

export function planCounts(rows, tierOf) {
  const counts = { all: rows.length, annual: 0, per_event: 0, community: 0 };
  for (const row of rows) {
    const tier = tierOf(row);
    if (Object.hasOwn(counts, tier) && tier !== 'all') counts[tier] += 1;
  }
  return counts;
}

// Most recently active first; organisations with no events last, newest created first among them.
export function byLastActive(rows, activityOf) {
  const at = (row) => {
    const t = Date.parse(activityOf(row)?.last_active_at);
    return Number.isNaN(t) ? -Infinity : t;
  };
  return [...rows].sort((a, b) => at(b) - at(a));
}
