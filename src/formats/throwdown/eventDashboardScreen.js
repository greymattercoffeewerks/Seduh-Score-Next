// Throwdown per-event dashboard: the organiser's run sheet. The green band holds the event, the one next step and the
// phases as a line; under it, what needs attention and whether the event is live, with the match log in a
// rail beside them and the phase cards folded at the bottom. Built on the
// format-agnostic organiser kit in `core/`; what a phase IS and when it is done is `runSheet.js`, derived on every
// load, never stored. The Matches and Results links stay as a secondary row at the bottom.
//
// Lives here, not core/: the phases, the routes and the live publish are Throwdown's. Same shape as BTC's dashboard
// (copied, not imported: a format never imports another format).
import { getSupabase } from '../../core/supabaseClient.js';
import { el, withFocusKeptInPlace } from '../../core/dom.js';
import { describeError } from '../../core/errors.js';
import { buildHomepageListingCard } from '../../core/homepageListingCard.js';
import { findActiveLiveEventId } from '../../core/publish.js';
import { buildDashboardBand, createPhaseFold } from '../../core/dashboardBand.js';
import { buildRunSheet } from '../../core/runSheet.js';
import { buildRunStrip } from '../../core/runStrip.js';
import { buildEventWarnings } from '../../core/eventWarnings.js';
import { buildLiveCard } from '../../core/liveCard.js';
import { buildRecordsCard } from '../../core/recordsCard.js';
import { renderStatusBand } from '../../core/statusBand.js';
import { raceTimeout, DEFAULT_LOAD_TIMEOUT_MS } from '../../core/timeout.js';
import { loadThrowdownDashboardData } from './dashboardData.js';
import {
  currentPhaseLabel,
  deriveThrowdownPhases,
  deriveThrowdownWarnings,
  throwdownLinks,
} from './runSheet.js';
import { matchLogCsv, matchLogFilename } from './recordsExport.js';
import { publishThrowdownLive } from './liveSession.js';
import { buildDashboardMatches } from './dashboardMatches.js';
import { createBracketPreviewCard } from './bracketPreviewCard.js';
import { scheduleTour, startTour, tourHelpButton } from '../../core/tour.js';
import { DASHBOARD_TOUR_ID, dashboardTourSteps } from './tours.js';
import { redemptionForm } from './redemption.js';
import { stageArchiveSnapshotFor } from '../../core/archiveStaging.js';
import { publishBlocker } from './resultsPublishing.js';
import { soloForm } from './soloRound.js';

const TAKE_OVER_WAIT_MS = 8000;

const NOT_SENT_MESSAGE =
  'Not on the displays yet. It is saved on this device and sends when the connection returns.';

// "Sat 14 Mar 2027 · Venue · City", whatever of it the event has.
function metaLine(event, phaseLabel) {
  const parts = [phaseLabel];
  if (event.event_date) {
    const date = new Date(`${event.event_date}T00:00:00`);
    parts.push(
      Number.isNaN(date.getTime())
        ? event.event_date
        : date.toLocaleDateString('en-GB', {
            weekday: 'short',
            day: 'numeric',
            month: 'short',
            year: 'numeric',
          }),
    );
  }
  if (event.venue) parts.push(event.venue);
  if (event.city) parts.push(event.city);
  return parts.filter(Boolean).join(' · ');
}

export async function mountThrowdownEventDashboardScreen(
  root,
  {
    eventId,
    client = getSupabase(),
    signal,
    handlers = null,
    audienceLinks = null,
    listQueued,
    // Injectable so the preview harness and tests can feed the dashboard without a database.
    loadData = loadThrowdownDashboardData,
  } = {},
) {
  let loadFailedMessage = null;
  let loading = false;
  let focusAfterRender = null;
  let data = null;
  const foldPhases = createPhaseFold();
  let isLive = null;
  // The planner's what-if (never saved); the same shape the Matches page keeps.
  let plan = { open: false, entrants: null, thirdPlace: null, redemption: null };

  function renderLoading() {
    root.innerHTML = '';
    const container = el('section', { className: 'screen-container td-event-dashboard-screen' });
    container.appendChild(el('h1', { text: 'Event' }));
    const feedback = el('div', {
      className: 'screen-feedback',
      text: 'Loading event…',
      attrs: { role: 'status', 'aria-live': 'polite', tabindex: '-1' },
    });
    container.appendChild(feedback);
    root.appendChild(container);
    feedback.focus();
  }

  function renderLoadError() {
    root.innerHTML = '';
    const container = el('section', { className: 'screen-container td-event-dashboard-screen' });
    container.appendChild(el('h1', { text: 'Event' }));
    const feedback = el('div', {
      className: 'screen-feedback',
      text: loadFailedMessage,
      attrs: { role: 'status', 'aria-live': 'polite', tabindex: '-1' },
    });
    feedback.dataset.tone = 'error';
    container.appendChild(feedback);
    const retryButton = el('button', {
      className: 'btn btn-outline tap-target',
      text: 'Retry',
      attrs: { type: 'button' },
    });
    retryButton.addEventListener('click', () => attemptLoad());
    container.appendChild(retryButton);
    root.appendChild(container);
    feedback.scrollIntoView?.({ block: 'nearest' });
    feedback.focus();
  }

  async function attemptLoad() {
    if (loading) return;
    loading = true;
    renderLoading();
    try {
      const loaded = await loadData(eventId, {
        client,
        ...(listQueued ? { listQueued } : {}),
      });
      // "Live now" is advisory: a failed or slow check says "could not check", never stops the page.
      isLive = await raceTimeout(
        findActiveLiveEventId(loaded.event.org_id, client),
        DEFAULT_LOAD_TIMEOUT_MS,
      )
        .then((activeId) => activeId === eventId)
        .catch(() => null);
      data = loaded;
      // A decided event prepares the podium the archive publishes 24 hours after it ends (best-effort and silent; a test event
      // is never staged). The Final ends a Throwdown event by itself, so this is the moment the organiser is back on it.
      if (!loaded.event.is_test && loaded.bracket && !publishBlocker(loaded.bracket) && handlers) {
        void stageArchiveSnapshotFor(loaded.event, handlers);
      }
      loadFailedMessage = null;
      // A Retry click does not go through the router's heading fallback, so focus the heading here.
      focusAfterRender = '#td-event-dashboard-heading';
    } catch (err) {
      loadFailedMessage = err.timedOut
        ? 'Still loading. Check the connection, then press Retry.'
        : describeError(err);
    }
    loading = false;
    render();
  }

  // Puts this event on the audience displays. The publish is queued then flushed, and it never throws for a
  // network failure, so the answer is read back: only a live row naming this event is "shown".
  async function takeOver() {
    await raceTimeout(
      publishThrowdownLive({ event: data.event, takeOver: true }, handlers),
      TAKE_OVER_WAIT_MS,
    ).catch(() => {});
    const live = await raceTimeout(
      findActiveLiveEventId(data.event.org_id, client),
      DEFAULT_LOAD_TIMEOUT_MS,
    ).catch(() => null);
    return live === eventId ? { ok: true } : { ok: false, message: NOT_SENT_MESSAGE };
  }

  function linksRow(links) {
    const link = (text, href) =>
      el('a', { className: 'btn btn-outline tap-target', text, attrs: { href } });
    return el('nav', { className: 'td-event-links', attrs: { 'aria-label': 'Event screens' } }, [
      link('Matches', links.matches),
      link('Results', links.results),
    ]);
  }

  // The "What will happen" planner, on the dashboard until the draw is made (it is the first thing an organiser
  // wants, and used to be only on the Matches page). It reads the SAVED setup; changing it is done on Matches.
  function plannerCard() {
    if (data.bracket.started) return null;
    return createBracketPreviewCard({
      rosterCount: data.entries.filter((e) => !e.withdrawn).length,
      thirdPlace: data.settings.third_place,
      redemption: redemptionForm(data.settings.modules?.redemption),
      solo: soloForm(data.settings.modules?.solo_round),
      plan,
      setupHint: '',
      onChange: (patch) => {
        plan = { ...plan, ...patch };
        render();
      },
    });
  }

  function render() {
    if (signal?.aborted) return;
    if (loadFailedMessage) {
      renderLoadError();
      return;
    }
    const { event } = data;
    const phases = deriveThrowdownPhases({ ...data, eventId });
    const warnings = deriveThrowdownWarnings({ ...data, eventId });
    const links = throwdownLinks(eventId);

    withFocusKeptInPlace(root, () => paint(event, phases, warnings, links));
  }

  function paint(event, phases, warnings, links) {
    root.innerHTML = '';
    const container = el('section', {
      className: 'screen-container ok-dash td-event-dashboard-screen',
    });

    const statusBand = renderStatusBand(event);
    if (statusBand) root.appendChild(statusBand);

    const sheet = buildRunSheet(phases);
    const [nextCard, runSection] = [...sheet.children];
    nextCard.setAttribute('data-tour', 'td-next');
    root.appendChild(
      buildDashboardBand({
        heading: { id: 'td-event-dashboard-heading', text: event.name },
        meta: metaLine(event, currentPhaseLabel(phases)),
        aside: data.bracket.started
          ? null
          : tourHelpButton({
              onClick: () =>
                startTour({ id: DASHBOARD_TOUR_ID, steps: dashboardTourSteps, signal }),
            }),
        next: nextCard,
        strip: buildRunStrip(phases),
      }),
    );
    const planner = plannerCard();
    if (planner) {
      container.appendChild(planner);
      container.appendChild(
        el('p', { className: 'td-note td-plan-setup-link' }, [
          document.createTextNode('Brewers, 3rd place and redemption are set on the '),
          el('a', { text: 'Matches page', attrs: { href: links.matches } }),
          document.createTextNode('.'),
        ]),
      );
    }

    const liveCard = buildLiveCard({
      isLive,
      surfaces: ['Projector', 'Phone'],
      urls: audienceLinks ?? {},
      takeOver: handlers ? takeOver : null,
    });

    // The match log is built from the bracket already loaded, on the click, never on page load.
    const records = [
      {
        label: 'Download the match log (CSV)',
        filename: matchLogFilename(event),
        build: () => matchLogCsv(data.bracket),
      },
    ];

    container.appendChild(
      el('div', { className: 'ok-dashboard' }, [
        el('div', { className: 'ok-dashboard-main' }, [
          ...(data.bracket.started
            ? [
                buildDashboardMatches({
                  bracket: data.bracket,
                  settings: data.settings,
                  href: links.matches,
                }),
              ]
            : []),
          buildEventWarnings(warnings),
          ...(data.bracket.started ? [] : [liveCard.element]),
        ]),
        el('div', { className: 'ok-dashboard-rail' }, [
          ...(data.bracket.started ? [liveCard.element] : []),
          buildRecordsCard(records),
          buildHomepageListingCard(event, { client }),
        ]),
      ]),
    );
    container.appendChild(foldPhases(runSection, phases));
    container.appendChild(linksRow(links));
    root.appendChild(container);

    if (focusAfterRender) {
      root.querySelector(focusAfterRender)?.focus();
      focusAfterRender = null;
    }
  }

  await attemptLoad();
  if (data && !data.bracket.started) {
    scheduleTour({ id: DASHBOARD_TOUR_ID, steps: dashboardTourSteps, signal });
  }

  return {
    unmount() {
      // No timers or listeners outside the elements themselves: nothing to tear down.
    },
  };
}
