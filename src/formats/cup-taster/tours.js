// Guided tours for Cup Taster's organiser screens (engine: core/tour.js). Bump the `.vN` when a tour changes enough that
// people who saw the old one should see it again. A step whose anchor is not on the page is skipped by the engine.
export const DASHBOARD_TOUR_ID = 'ct-dashboard.v1';
export const SETUP_TOUR_ID = 'ct-setup.v1';
export const ROSTER_TOUR_ID = 'ct-roster.v1';
export const HEATS_TOUR_ID = 'ct-heats.v1';

export const dashboardTourSteps = [
  {
    title: 'Running a Cup Taster',
    body: 'A short walk through this page: the steps before the first heat, then the stages. Skip it any time. The Take the tour button brings it back.',
  },
  {
    target: '[data-tour="ct-guide"]',
    title: 'Get ready to run',
    body: 'Three steps: plan the stages, add the competitors, draw the heats. A step shows Done once the event has it. Tap a step to open its page.',
  },
  {
    target: '[data-tour="ct-stages"]',
    title: 'Your stages',
    body: 'Each stage has its own heats and standings. Open Generate heats to draw a stage, then run it from the heats page. Later stages are drawn after the one before finishes.',
  },
  {
    target: '[data-tour="ct-actions"]',
    title: 'Setup, Roster and Report',
    body: 'Setup is the stage plan, Roster is who is competing, and Report is the results once heats are scored.',
  },
];

export const setupTourSteps = [
  {
    title: 'The stage plan',
    body: 'A one-minute walk through this page. A stage is one round of the event, such as prelims, semis or finals. Skip it any time.',
  },
  {
    target: '[data-tour="ct-stage-rows"]',
    title: 'One row per stage',
    body: 'Each stage has a kind, how many sets, how long a heat runs, and how many go through. The last stage has no cut: it crowns the champion.',
  },
  {
    target: '[data-tour="ct-stage-add"]',
    title: 'Add or reorder',
    body: 'Add a stage here, or move and remove them in each row. A stage that already has heats is locked, because real results hang off it.',
  },
  {
    target: '[data-tour="ct-stage-save"]',
    title: 'Save the plan',
    body: 'Nothing is kept until you save. After saving, the next step is the roster.',
  },
];

export const rosterTourSteps = [
  {
    title: 'The roster',
    body: 'A short walk through this page: adding competitors, and fixing a mistake. Skip it any time.',
  },
  {
    target: '[data-tour="ct-roster-form"]',
    title: 'Add a competitor',
    body: 'Type a name and a phone or email. The same person is recognised if they already compete in your other events.',
  },
  {
    target: '[data-tour="ct-roster-list"]',
    title: 'Who is competing',
    body: 'Edit a name, or withdraw someone. A withdrawn competitor stays on record but is left out of the heats.',
  },
  {
    target: '[data-tour="ct-roster-demo"]',
    title: 'Try it with demo data',
    body: 'On a test event, load a made-up field with scored heats so you can see the whole event before the real one.',
  },
];

export const heatsTourSteps = [
  {
    title: 'Drawing the heats',
    body: 'A short walk through this page: who is in this stage, drawing the heats, and starting the first one. Skip it any time.',
  },
  {
    target: '[data-tour="ct-heats-roster"]',
    title: 'Who is in this stage',
    body: 'These are the competitors who will be placed in heats. Add or withdraw people on the Roster page first.',
  },
  {
    target: '[data-tour="ct-heats-generate"]',
    title: 'Draw the heats',
    body: 'Random draws every heat and station in one go. Check the roster first: the draw is made once.',
  },
  {
    target: '[data-tour="ct-heats-manual"]',
    title: 'Or place people yourself',
    body: 'Give each competitor a heat and a station by hand, for a seeded draw or a split you have already decided.',
  },
  {
    target: '[data-tour="ct-heats-list"]',
    title: 'Your heats',
    body: 'Once drawn, each heat is listed here. Open the first one to start the clock and run it.',
  },
];
