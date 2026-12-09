// The guided tours for BTC's organiser screens. The engine is core/tour.js; this file is only the words and the
// anchors (`data-tour="..."` attributes the screens carry). A step whose anchor is not on the page (no demo card on a
// live event) is skipped by the engine, so these lists can name everything.
// Bump the `.vN` of an id when a tour changes enough that people who saw the old one should see it again.

export const SETUP_TOUR_ID = 'btc-setup.v1';
export const DASHBOARD_TOUR_ID = 'btc-dashboard.v1';

export const setupTourSteps = [
  {
    title: 'Setting up a BTC event',
    body: 'A short walk through this page: the teams, the judges, and where to go next. Skip it any time. The Take the tour button brings it back.',
  },
  {
    target: '[data-tour="btc-demo"]',
    title: 'Try it with demo data',
    body: 'On a test event you can load a made-up field of teams and judges, with or without scored matches, to see every screen full.',
  },
  {
    target: '[data-tour="btc-teams"]',
    title: 'Add your teams',
    body: 'Give each team a name and pick its country. The country is used by the draw and to keep judges away from their own country.',
  },
  {
    target: '[data-tour="btc-judges"]',
    title: 'Add your judges',
    body: 'Add each judge with their country. A judge is not placed on a match with a team from their own country.',
  },
  {
    title: 'Next: the draw',
    body: 'When teams and judges are in, go to Matches to draw the preliminary rounds. Come back to the event dashboard any time to see what needs you.',
  },
];

export const dashboardTourSteps = [
  {
    target: '[data-tour="btc-next"]',
    title: 'Your next step',
    body: 'This card names the one thing to do next, with a button for it.',
  },
  {
    target: '[data-tour="btc-strip"]',
    title: 'The run of the event',
    body: 'Six phases from setup to the final, each with a progress bar. A phase that is blocked says why.',
  },
  {
    target: '[data-tour="btc-needs"]',
    title: 'Needs you',
    body: 'Anything that is stuck, most urgent first, each with one action. When it is empty, nothing is waiting on you.',
  },
  {
    target: '[data-tour="btc-standings"]',
    title: 'Standings and the cut',
    body: 'A draft of the top 8 and the cut line. If 8th and 9th are level, the shortest cumulative preliminary time goes through. You confirm the real cut on the Standings screen.',
  },
  {
    target: '[data-tour="console-night"]',
    title: 'Day or night',
    body: 'Switch to the night look for a dim hall. It is in the menu on every screen and is remembered on this device.',
  },
];
