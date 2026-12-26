// Which sections an event has, per format, and which one the current route is: the data core/eventBar.js draws.
// A composition file beside main.js and liveSurfaces.js, because it is the one place that knows both the route
// table and the formats; core never names either (module boundary). A route that is not one of an event's
// sections (a heat's timing, a match's scoring) still gets the trail, with its own leaf label and no section
// marked current.

const HOME = { key: 'home', label: 'Event home' };
const REGISTRATION = { key: 'registration', label: 'Registration', path: '/registration' };
// Every event can have its own banners (organiser branding, BR-F1 part 2); the screen is the same for every format.
const BANNERS = { key: 'banners', label: 'Banners', path: '/banners' };
const BANNERS_PATTERNS = { '/events/:eventId/banners': 'banners' };
// ...and its own sponsors (Branding+, BR-F2): the same screen for every format.
const SPONSORS = { key: 'sponsors', label: 'Sponsors', path: '/sponsors' };
const SPONSORS_PATTERNS = { '/events/:eventId/sponsors': 'sponsors' };
// The registration list is a section, and its setup is a leaf under it (competitor registration, 2026-12).
const REGISTRATION_PATTERNS = { '/events/:eventId/registration': 'registration' };
const REGISTRATION_LEAVES = {
  '/events/:eventId/registration/setup': 'Registration setup',
  '/events/:eventId/registration/page': 'Info page',
};

// One entry per format: its sections (path is relative to /events/:eventId) and the leaf screens that are not
// sections, keyed by the route pattern. `patterns` maps a route pattern to a section key.
const FORMATS = {
  cup_taster: {
    sections: [
      HOME,
      { key: 'setup', label: 'Setup', path: '/setup' },
      { key: 'roster', label: 'Roster', path: '/roster' },
      { key: 'report', label: 'Report', path: '/report' },
      REGISTRATION,
      BANNERS,
      SPONSORS,
    ],
    patterns: {
      '/events/:eventId': 'home',
      '/events/:eventId/setup': 'setup',
      '/events/:eventId/roster': 'roster',
      '/events/:eventId/report': 'report',
      ...REGISTRATION_PATTERNS,
      ...BANNERS_PATTERNS,
      ...SPONSORS_PATTERNS,
    },
    leaves: {
      '/events/:eventId/stages/:stageId/heats': 'Heats',
      '/events/:eventId/stages/:stageId/standings': 'Standings',
      '/events/:eventId/heats/:heatId/timing': 'Timing',
      '/events/:eventId/heats/:heatId/scoring': 'Scoring',
      ...REGISTRATION_LEAVES,
    },
  },
  btc: {
    sections: [
      HOME,
      { key: 'setup', label: 'Setup', path: '/btc/setup' },
      { key: 'matches', label: 'Matches', path: '/btc/matches' },
      { key: 'standings', label: 'Standings', path: '/btc/standings' },
      { key: 'bracket', label: 'Bracket', path: '/btc/bracket' },
      { key: 'sign-off', label: 'Sign-off', path: '/btc/sign-off' },
      REGISTRATION,
      BANNERS,
      SPONSORS,
    ],
    patterns: {
      '/events/:eventId': 'home',
      '/events/:eventId/btc/setup': 'setup',
      '/events/:eventId/btc/matches': 'matches',
      '/events/:eventId/btc/standings': 'standings',
      '/events/:eventId/btc/bracket': 'bracket',
      '/events/:eventId/btc/sign-off': 'sign-off',
      ...REGISTRATION_PATTERNS,
      ...BANNERS_PATTERNS,
      ...SPONSORS_PATTERNS,
    },
    leaves: {
      '/events/:eventId/btc/matches/:matchId/scoring': 'Score match',
      ...REGISTRATION_LEAVES,
    },
  },
  throwdown: {
    sections: [
      HOME,
      { key: 'matches', label: 'Matches', path: '/throwdown/matches' },
      { key: 'results', label: 'Results', path: '/throwdown/results' },
      REGISTRATION,
      BANNERS,
      SPONSORS,
    ],
    patterns: {
      '/events/:eventId': 'home',
      '/events/:eventId/throwdown/matches': 'matches',
      '/events/:eventId/throwdown/results': 'results',
      ...REGISTRATION_PATTERNS,
      ...BANNERS_PATTERNS,
      ...SPONSORS_PATTERNS,
    },
    // The Redemption page opens from the matches page only when a redemption round exists; it is no tab of its own, so an
    // event without the module shows no trace of it in the bar.
    leaves: { '/events/:eventId/throwdown/redemption': 'Redemption round', ...REGISTRATION_LEAVES },
  },
  // Liga Seduh: the run-sheet dashboard and the console it links to. No registration,
  // banners or sponsors tabs until the owner decides Liga offers them.
  liga_seduh: {
    sections: [HOME, { key: 'console', label: 'Console', path: '/liga/matches' }],
    patterns: {
      '/events/:eventId': 'home',
      '/events/:eventId/liga/matches': 'console',
    },
    leaves: {},
  },
};

/**
 * What the event bar shows for this event on this route, or null (a format with no sections, a route that is
 * not an event screen).
 * @returns {{ sections: {key: string, label: string, href: string}[], currentKey: string|null,
 *   currentLabel: string|null }|null}
 */
export function describeEventBar(event, pattern) {
  const format = FORMATS[event?.format];
  if (!format) return null;
  const sectionKey = format.patterns[pattern] ?? null;
  const leafLabel = format.leaves[pattern] ?? null;
  if (sectionKey === null && leafLabel === null) return null;
  const base = `#/events/${event.id}`;
  const sections = format.sections.map((s) => ({
    key: s.key,
    label: s.label,
    href: s.path ? `${base}${s.path}` : base,
  }));
  const current = sections.find((s) => s.key === sectionKey);
  return {
    sections,
    currentKey: sectionKey,
    // Event home is the trail's own end ("Events / <name>"); every other screen adds its name.
    currentLabel: sectionKey === 'home' ? null : (leafLabel ?? current?.label ?? null),
  };
}
