// BTC per-event dashboard: the organiser's run sheet (Organiser UX spec U1 and U4). One next-step card on top,
// then a card per phase (Setup, Round 1, Round 2, The cut, Knockout, Podium) with a right-hand rail holding what
// needs attention, whether the event is live and the records to download. Built on the format-agnostic organiser
// kit in `core/`; what a phase IS and when it is done is `runSheet.js`, derived on every load, never stored.
// The four screen links stay as a secondary row at the bottom.
//
// Lives here, not core/: the phases, the routes and the live publish are BTC's. A new format brings its own
// derivation and reuses the same cards.
import { scheduleTour, startTour, tourHelpButton } from '../../core/tour.js';
import { DASHBOARD_TOUR_ID, dashboardTourSteps } from './tours.js';
import { getSupabase } from '../../core/supabaseClient.js';
import { el } from '../../core/dom.js';
import { describeError } from '../../core/errors.js';
import { buildHomepageListingCard } from '../../core/homepageListingCard.js';
import { findActiveLiveEventId } from '../../core/publish.js';
import { getDisputePack } from '../../core/disputePack.js';
import { buildRunSheet } from '../../core/runSheet.js';
import { buildNeedsYou } from '../../core/needsYou.js';
import { buildRunStrip } from '../../core/runStrip.js';
import { formatClock, renderFreshness } from '../../core/freshness.js';
import {
  applyConsoleSurface,
  buildSurfaceSwitch,
  readSurfacePreference,
  restoreSurface,
} from '../../core/consoleSurface.js';
import { buildLiveCard } from '../../core/liveCard.js';
import { buildRecordsCard } from '../../core/recordsCard.js';
import { renderStatusBand } from '../../core/statusBand.js';
import { raceTimeout, DEFAULT_LOAD_TIMEOUT_MS } from '../../core/timeout.js';
import { loadDashboardData } from './dashboardData.js';
import { buildDashboardStandings } from './dashboardStandings.js';
import { btcLinks, currentPhaseLabel, deriveBtcPhases, deriveBtcWarnings } from './runSheet.js';
import { publishBtcLive } from './liveSession.js';
import { loadScoresTables } from './scoresExportData.js';
import { scoresFilename } from './scoresExport.js';

const TAKE_OVER_WAIT_MS = 8000;

const NOT_SENT_MESSAGE =
  'Not on the displays yet. It is saved on this device and sends when the connection returns.';

// "Sat 14 Mar 2027 · Venue · City", whatever of it the event has.
// Who holds the page's night/day attribute right now (see the mount below).
const surfaceOwner = { token: null, before: null };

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

// A file name made from the event's name: letters, digits and hyphens. A rehearsal event's pack is marked in the
// NAME itself (D9), so a test file can never be mistaken for the record of a real event.
function packFilename(event) {
  const slug = String(event.name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${event.is_test ? 'TEST-' : ''}${slug || 'btc-event'}-dispute-pack.json`;
}

// The dispute pack reads a whole event plus its change log, so it is allowed longer than the card's 10 s default
// (the Cup Taster report allows the same 30 s).
const DISPUTE_PACK_TIMEOUT_MS = 30_000;

// The files this event offers: the dispute pack (get_dispute_pack) and the two scores CSVs for the
// shadow comparison (docs/specs/BTC-SCORES-CSV-PROPOSAL.md). Each build() reads on the click, never on page load.
function recordsFor(event, client) {
  const now = new Date();
  return [
    {
      label: 'Download dispute pack',
      filename: packFilename(event),
      hint:
        'The exact record: every score, draw and tie-break, and every change with before and after. ' +
        'It names competitors, so share it only with the people involved.',
      timeoutMs: DISPUTE_PACK_TIMEOUT_MS,
      build: () => getDisputePack(event.org_id, event.id, client),
    },
    {
      label: 'Download matches (CSV)',
      filename: scoresFilename(event, 'matches', now),
      build: async () => (await loadScoresTables(event.id, client)).matches,
    },
    {
      label: 'Download cups (CSV)',
      filename: scoresFilename(event, 'cups', now),
      build: async () => (await loadScoresTables(event.id, client)).cups,
    },
  ];
}

export async function mountBtcEventDashboardScreen(
  root,
  {
    eventId,
    client = getSupabase(),
    signal,
    handlers = null,
    audienceLinks = null,
    listQueued,
  } = {},
) {
  let loadFailedMessage = null;
  let loading = false;
  let focusAfterRender = null;
  let data = null;
  let isLive = null;
  let updatedAt = null;
  // Night or day: set on the page itself (the <html> element), so the canvas behind everything, the header and the
  // inherited text colour all follow, not only the cards. Put back when this screen unmounts.
  const surfaceTarget = root.ownerDocument?.documentElement ?? root;
  let surface = readSurfacePreference();
  // Two dashboards can overlap (the router mounts the next screen before it unmounts the last), and they share the
  // one <html>: the value from before the FIRST of them is the one to put back, and only the NEWEST one puts it back.
  const surfaceBefore = applyConsoleSurface(surfaceTarget, surface);
  const surfaceToken = {};
  if (surfaceOwner.token === null) surfaceOwner.before = surfaceBefore;
  surfaceOwner.token = surfaceToken;
  let freshSlot = null;

  // Quiet "Updated HH:MM", or the full "Connection lost" bar while the device is offline (results stay on screen).
  function paintFreshness() {
    if (!freshSlot) return;
    // The time is the last successful load (this page does not poll), so only the device going offline says
    // "lost"; a quiet page never claims a connection problem it cannot see.
    const lost = globalThis.navigator?.onLine === false;
    const bar = renderFreshness({
      kind: lost ? 'lost' : 'fresh',
      clock: formatClock(updatedAt),
    });
    freshSlot.replaceChildren(...(bar ? [bar] : []));
  }
  globalThis.addEventListener?.('online', paintFreshness);
  globalThis.addEventListener?.('offline', paintFreshness);

  function renderLoading() {
    root.innerHTML = '';
    const container = el('section', { className: 'screen-container btc-event-dashboard-screen' });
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
    const container = el('section', { className: 'screen-container btc-event-dashboard-screen' });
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
      const loaded = await loadDashboardData(eventId, {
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
      updatedAt = Date.now();
      loadFailedMessage = null;
      // Same Retry-only focus gap Cup Taster's own eventDashboardScreen.js closed: the very first successful
      // mount is covered by router.js's heading fallback, but a Retry click does not go through the router.
      focusAfterRender = '#btc-event-dashboard-heading';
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
    // Bounded below the kit's own 10 s wait, so a stalled flush still gets the read-back and the honest message
    // ("saved on this device") instead of the kit's generic failure while the publish may yet go through.
    await raceTimeout(
      publishBtcLive({ event: data.event, takeOver: true }, handlers),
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
    return el('nav', { className: 'btc-event-links', attrs: { 'aria-label': 'Event screens' } }, [
      link('Setup', links.setup),
      link('Matches', links.matches),
      link('Standings', links.standings),
      link('Bracket', links.bracket),
    ]);
  }

  function render() {
    if (signal?.aborted) return;
    if (loadFailedMessage) {
      renderLoadError();
      return;
    }
    const { event } = data;
    const phases = deriveBtcPhases({ ...data, eventId });
    const warnings = deriveBtcWarnings({ ...data, eventId });
    const links = btcLinks(eventId);

    root.innerHTML = '';
    const container = el('section', { className: 'screen-container btc-event-dashboard-screen' });

    // `is_shadow` is not in the database yet, so findEvent does not return it and no beta band shows. The
    // flag is read off the row as it comes (core/statusBand.js), so the band appears the day the column is
    // selected, with no change here.
    const band = renderStatusBand(event);
    if (band) container.appendChild(band);

    freshSlot = el('div', { className: 'btc-event-fresh' });
    paintFreshness();
    // The top strip of the page: when it was last loaded (left) and the night switch (right).
    const surfaceSwitch = buildSurfaceSwitch({
      target: surfaceTarget,
      initial: surface,
      onChange: (next) => {
        surface = next;
      },
    });
    surfaceSwitch.setAttribute('data-tour', 'btc-switch');
    container.appendChild(el('div', { className: 'btc-event-topbar' }, [freshSlot, surfaceSwitch]));

    const sheet = buildRunSheet(phases);
    const [nextCard, runSection] = [...sheet.children];
    nextCard.setAttribute('data-tour', 'btc-next');

    // Page head: a small label, the event name, and the two things an organiser reaches for most.
    container.appendChild(
      el('header', { className: 'btc-event-head' }, [
        el('div', { className: 'btc-event-head-text' }, [
          el('p', {
            className: 'eyebrow btc-event-meta',
            text: metaLine(event, currentPhaseLabel(phases)),
          }),
          el('h1', {
            id: 'btc-event-dashboard-heading',
            text: event.name,
            attrs: { tabindex: '-1' },
          }),
        ]),
      ]),
    );

    // "Next to score" takes the slot the live On-stage hero will have (spec Phase 2), full width above the strip.
    container.appendChild(
      tourHelpButton({
        onClick: () => startTour({ id: DASHBOARD_TOUR_ID, steps: dashboardTourSteps, signal }),
      }),
    );
    container.appendChild(nextCard);
    const strip = buildRunStrip(phases);
    if (strip) {
      strip.setAttribute('data-tour', 'btc-strip');
      container.appendChild(strip);
    }

    const liveCard = buildLiveCard({
      isLive,
      surfaces: ['Projector', 'Phone'],
      urls: audienceLinks ?? {},
      takeOver: handlers ? takeOver : null,
    });

    const needsYou = buildNeedsYou(warnings);
    needsYou.setAttribute('data-tour', 'btc-needs');
    const standings = buildDashboardStandings({
      teams: data.teams,
      seedingRows: data.seedingRows,
      href: links.standings,
    });
    standings.setAttribute('data-tour', 'btc-standings');

    // Two columns from wide screens: what needs you and what is on the screens, beside the standings.
    container.appendChild(
      el('div', { className: 'btc-event-cols' }, [
        el('div', { className: 'btc-event-col' }, [needsYou, liveCard.element]),
        el('div', { className: 'btc-event-col' }, [standings]),
      ]),
    );
    container.appendChild(
      el('div', { className: 'btc-event-cols btc-event-cols-b' }, [
        buildRecordsCard(recordsFor(event, client)),
        buildHomepageListingCard(event, { client }),
      ]),
    );

    // The phase cards say each phase a second time, with its own actions and reasons: kept, folded away.
    const allPhases = el('details', { className: 'btc-event-allphases' }, [
      el('summary', { className: 'tap-target', text: 'All phases, with their actions' }),
      runSection,
    ]);
    if (phases.some((p) => p.status === 'blocked')) allPhases.open = true;
    container.appendChild(allPhases);
    container.appendChild(linksRow(links));
    root.appendChild(container);

    if (focusAfterRender) {
      const target = root.querySelector(focusAfterRender);
      target?.focus();
      focusAfterRender = null;
    }
  }

  await attemptLoad();
  if (data && !loadFailedMessage) {
    scheduleTour({ id: DASHBOARD_TOUR_ID, steps: dashboardTourSteps, signal });
  }

  return {
    unmount() {
      globalThis.removeEventListener?.('online', paintFreshness);
      globalThis.removeEventListener?.('offline', paintFreshness);
      if (surfaceOwner.token !== surfaceToken) return;
      surfaceOwner.token = null;
      restoreSurface(surfaceTarget, surfaceOwner.before);
    },
  };
}
