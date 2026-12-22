// The guided tour for Liga Seduh's setup screen (engine: core/tour.js). Bump the `.vN` when the tour changes enough that
// people who saw the old one should see it again. A step whose anchor is not on the page is skipped by the engine.
export const SETUP_TOUR_ID = 'liga-setup.v1';

export const setupTourSteps = [
  {
    title: 'Setting up a Liga',
    body: 'A one-minute walk through this page: who is brewing, how many rounds, and what the event will look like. Skip it any time. The Take the tour button brings it back.',
  },
  {
    target: '[data-tour="liga-brewers"]',
    title: 'Add your brewers',
    body: 'Type each brewer in. Everyone plays one match every round, in a blind group of three (or a duo when the numbers do not divide by three).',
  },
  {
    target: '[data-tour="liga-plan"]',
    title: 'What will happen',
    body: 'From the number of brewers and rounds, this shows the groups, the duos, and how many rounds nobody has to meet twice. Nothing here is saved.',
  },
  {
    target: '[data-tour="liga-start"]',
    title: 'Draw round by round',
    body: 'Start draws every round at once from a saved seed, so the draw can be replayed. Setup locks when the first match starts.',
  },
  {
    target: '[data-tour="liga-demo"]',
    title: 'Try it with demo data',
    body: 'On a test event, load made-up brewers with matches already played, including a sweep, a deadlock, a no-show and a tie at the cut.',
  },
];
