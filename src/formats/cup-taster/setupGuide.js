// Cup Taster's setup guide: the four things an organiser does before the first heat (stages, competitors, heats, start),
// derived from what the event already holds. Nothing is stored: a step is done because the data is there. Pure, so a
// test needs no DOM; the card and the Back/Next strip are drawn by setupGuideCard.js.

export const GUIDE_KEYS = ['stages', 'competitors', 'heats', 'start'];

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// stages: the event's stages in order; hasHeatsFlags: one boolean per stage; entryCount: competitors on the roster.
// Heats are done when the FIRST stage has them (later stages are drawn after the one before finishes).
export function deriveSetupSteps({ eventId, stages = [], hasHeatsFlags = [], entryCount = 0 }) {
  const first = stages[0] ?? null;
  const stagesDone = stages.length > 0;
  const competitorsUnknown = entryCount === null; // the roster read failed: say so, never "none yet"
  const competitorsDone = !competitorsUnknown && entryCount > 0;
  const heatsDone = Boolean(first) && hasHeatsFlags[0] === true;
  const heatsHref = first
    ? `#/events/${eventId}/stages/${first.id}/heats`
    : `#/events/${eventId}/setup`;

  const steps = [
    {
      key: 'stages',
      label: 'Plan the stages',
      detail: stagesDone
        ? plural(stages.length, 'stage planned', 'stages planned')
        : 'prelims, semis, finals',
      done: stagesDone,
      href: `#/events/${eventId}/setup`,
    },
    {
      key: 'competitors',
      label: 'Add the competitors',
      detail: competitorsUnknown
        ? 'could not check the roster'
        : competitorsDone
          ? plural(entryCount, 'competitor added', 'competitors added')
          : 'none yet',
      done: competitorsDone,
      href: `#/events/${eventId}/roster`,
    },
    {
      key: 'heats',
      label: 'Generate the heats',
      detail: heatsDone
        ? 'heats are drawn'
        : stagesDone
          ? 'draw the first stage'
          : 'plan the stages first',
      done: heatsDone,
      href: heatsHref,
    },
    {
      key: 'start',
      label: 'Start the first heat',
      detail: stagesDone && competitorsDone && heatsDone ? 'ready to run' : 'after the steps above',
      done: false,
      href: heatsHref,
    },
  ];
  const ready = steps[0].done && steps[1].done && steps[2].done;
  const current = steps.find((s) => !s.done)?.key ?? 'start';
  return { steps, ready, current };
}

// The step before and after `key`, for the Back/Next strip on a setup screen. Null at either end.
export function neighbours(steps, key) {
  const i = steps.findIndex((s) => s.key === key);
  return { index: i, total: steps.length, back: steps[i - 1] ?? null, next: steps[i + 1] ?? null };
}
