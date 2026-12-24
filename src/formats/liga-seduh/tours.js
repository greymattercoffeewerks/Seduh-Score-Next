// The guided tour for Liga Seduh's setup screen (engine: core/tour.js). Bump the `.vN` when the tour changes enough that
// people who saw the old one should see it again. A step whose anchor is not on the page is skipped by the engine.
export const SETUP_TOUR_ID = 'liga-setup.v1';
export const PLAY_TOUR_ID = 'liga-play.v1';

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

// The tour for the screen once the draw is made: scoring a match, a no-show, the table, the Final and publishing.
// Every step is skipped when its control is not on the page (no Final yet, nothing to publish yet), so the list names it all.
export const playTourSteps = [
  {
    title: 'Running the Liga',
    body: 'A short walk through the day: the rounds, counting votes, a no-show, the table, the Final and publishing. Skip it any time. The Take the tour button brings it back.',
  },
  {
    target: '[data-tour="liga-round"]',
    title: 'One round at a time',
    body: 'Every brewer plays one match per round. The round you are on is open; finished rounds fold away. Tap a round to open it.',
  },
  {
    target: '[data-tour="liga-round"][open] .liga-counter',
    title: 'Count the votes per cup',
    body: 'Tap a cup once for each vote it gets. You enter counts, not who voted for whom. A deadlock or a sweep asks for the tiebreaker judge or a revote. Confirm appears only when every vote is in.',
  },
  {
    target: '[data-tour="liga-round"][open] .liga-absent',
    title: 'Someone did not come',
    body: 'Open this before any vote is in. That brewer stays in the event and scores 0 here, and the other two play each other.',
  },
  {
    target: '[data-tour="liga-table"]',
    title: 'The league table',
    body: 'Points are 3, 1 and 0 for first, second and third. The line shows the cut for the Final. Brewers level at the cut are settled before the Final.',
  },
  {
    target: '[data-tour="liga-final"]',
    title: 'The Final',
    body: 'When every match is confirmed, the top three brew again. Name the two Final judges here, then start it. They vote with the three brewers.',
  },
  {
    target: '[data-tour="liga-publish"]',
    title: 'Publish the results',
    body: 'Once the Final is decided, publish the results page and print the results sheet from here.',
  },
];
