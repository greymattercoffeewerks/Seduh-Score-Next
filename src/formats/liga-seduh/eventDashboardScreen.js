// Liga Seduh per-event dashboard: the page an organiser lands on. One next-step card, the run strip, what needs the
// organiser, the league table preview, the live card and (once the Final is confirmed) the champion and the Results
// card. Built on the format-agnostic organiser kit in `core/`; what a phase IS and when it is done is `runSheet.js`,
// derived on every load, never stored. The console (setup, rounds, votes, Final) is one link away.
//
// Lives here, not core/: the phases, the routes and the live publish are Liga's. Same shape as BTC's and Throwdown's
// dashboards (copied, not imported: a format never imports another format).
import { getSupabase } from '../../core/supabaseClient.js';
import { el, withFocusPreservation } from '../../core/dom.js';
import { describeError } from '../../core/errors.js';
import { findActiveLiveEventId } from '../../core/publish.js';
import { buildRunSheet } from '../../core/runSheet.js';
import { buildNeedsYou } from '../../core/needsYou.js';
import { buildRunStrip } from '../../core/runStrip.js';
import { formatClock, renderFreshness } from '../../core/freshness.js';
import { buildLiveCard } from '../../core/liveCard.js';
import { renderStatusBand } from '../../core/statusBand.js';
import { raceTimeout, DEFAULT_LOAD_TIMEOUT_MS } from '../../core/timeout.js';
import { loadLigaDashboardData } from './dashboardData.js';
import {
  champion,
  currentPhaseLabel,
  deriveLigaPhases,
  deriveLigaWarnings,
  ligaLinks,
} from './runSheet.js';
import { buildStandingsPreview } from './standingsPreview.js';
import { buildPublishCard } from './publishCard.js';
import { publishLigaLive } from './liveSession.js';
import { stageArchiveSnapshotFor } from '../../core/archiveStaging.js';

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

const ordinal = ['1st', '2nd', '3rd'];

// The champion and the podium, from the confirmed Final (resolveMatch's placements; the votes are never shown).
function championCard(data) {
  const places = champion(data);
  if (places.length === 0) return null;
  const nameOf = (id) => data.entries.find((e) => e.id === id)?.display_name ?? 'A brewer';
  return el(
    'section',
    { className: 'ok-card liga-champion', attrs: { 'aria-label': 'Champion' } },
    [
      el('span', { className: 'eyebrow', text: 'Champion' }),
      el('p', { className: 'liga-champion-name', text: nameOf(places[0]) }),
      el(
        'dl',
        { className: 'liga-podium' },
        places
          .slice(0, 3)
          .flatMap((id, i) => [el('dt', { text: ordinal[i] }), el('dd', { text: nameOf(id) })]),
      ),
      el('p', { className: 'ok-card-note', text: 'The Final does not change the league table.' }),
    ],
  );
}

export async function mountLigaEventDashboardScreen(
  root,
  {
    eventId,
    client = getSupabase(),
    signal,
    handlers = null,
    audienceLinks = null,
    listQueued,
    loadData = loadLigaDashboardData,
  } = {},
) {
  let loadFailedMessage = null;
  let loading = false;
  let focusAfterRender = null;
  let data = null;
  let isLive = null;
  let updatedAt = null;
  let freshSlot = null;
  let publishCard = null;

  function paintFreshness() {
    if (!freshSlot) return;
    // The time is the last successful load (this page does not poll), so only the device going offline says "lost".
    const lost = globalThis.navigator?.onLine === false;
    const bar = renderFreshness({ kind: lost ? 'lost' : 'fresh', clock: formatClock(updatedAt) });
    freshSlot.replaceChildren(...(bar ? [bar] : []));
  }
  globalThis.addEventListener?.('online', paintFreshness);
  globalThis.addEventListener?.('offline', paintFreshness);

  function renderMessage(text, { error = false } = {}) {
    root.innerHTML = '';
    const container = el('section', { className: 'screen-container liga-event-dashboard-screen' });
    container.appendChild(el('h1', { text: 'Event' }));
    const feedback = el('div', {
      className: 'screen-feedback',
      text,
      attrs: { role: 'status', 'aria-live': 'polite', tabindex: '-1' },
    });
    if (error) feedback.dataset.tone = 'error';
    container.appendChild(feedback);
    if (error) {
      const retry = el('button', {
        className: 'btn btn-outline tap-target',
        text: 'Retry',
        attrs: { type: 'button' },
      });
      retry.addEventListener('click', () => attemptLoad());
      container.appendChild(retry);
    }
    root.appendChild(container);
    feedback.focus();
  }

  async function attemptLoad() {
    if (loading) return;
    loading = true;
    renderMessage('Loading event…');
    try {
      const loaded = await loadData(eventId, { client, ...(listQueued ? { listQueued } : {}) });
      isLive = await raceTimeout(
        findActiveLiveEventId(loaded.event.org_id, client),
        DEFAULT_LOAD_TIMEOUT_MS,
      )
        .then((activeId) => activeId === eventId)
        .catch(() => null);
      data = loaded;
      // A decided Final prepares the podium the archive publishes 24 hours after the event ends (best-effort and silent; a test
      // event is never staged).
      if (
        !loaded.event.is_test &&
        loaded.matches?.some((m) => m.isFinal && m.confirmed) &&
        handlers
      ) {
        void stageArchiveSnapshotFor(loaded.event, handlers);
      }
      updatedAt = Date.now();
      loadFailedMessage = null;
      focusAfterRender = '#liga-event-dashboard-heading';
    } catch (err) {
      loadFailedMessage = err.timedOut
        ? 'Still loading. Check the connection, then press Retry.'
        : describeError(err);
    }
    loading = false;
    render();
  }

  async function takeOver() {
    await raceTimeout(
      publishLigaLive({ event: data.event, takeOver: true }, handlers),
      TAKE_OVER_WAIT_MS,
    ).catch(() => {});
    const live = await raceTimeout(
      findActiveLiveEventId(data.event.org_id, client),
      DEFAULT_LOAD_TIMEOUT_MS,
    ).catch(() => null);
    return live === eventId ? { ok: true } : { ok: false, message: NOT_SENT_MESSAGE };
  }

  function render() {
    if (signal?.aborted) return;
    if (loadFailedMessage) {
      renderMessage(loadFailedMessage, { error: true });
      return;
    }
    withFocusPreservation(root, paint);
  }

  function paint() {
    const { event } = data;
    const phases = deriveLigaPhases(data);
    const warnings = deriveLigaWarnings(data);
    const links = ligaLinks(eventId);

    root.innerHTML = '';
    const container = el('section', { className: 'screen-container liga-event-dashboard-screen' });

    const band = renderStatusBand(event);
    if (band) container.appendChild(band);

    freshSlot = el('div', { className: 'liga-event-fresh' });
    paintFreshness();
    container.appendChild(el('div', { className: 'liga-event-topbar' }, [freshSlot]));

    container.appendChild(
      el('header', { className: 'liga-event-head' }, [
        el('p', {
          className: 'eyebrow liga-event-meta',
          text: metaLine(event, currentPhaseLabel(phases)),
        }),
        el('h1', {
          id: 'liga-event-dashboard-heading',
          text: event.name,
          attrs: { tabindex: '-1' },
        }),
      ]),
    );

    const champ = championCard(data);
    if (champ) container.appendChild(champ);

    const sheet = buildRunSheet(phases);
    const [nextCard] = [...sheet.children];
    // "Go to the Results card" points at this very page (the card is on it): scroll to the card instead of reloading.
    nextCard.querySelectorAll(`a[href="${links.home}"]`).forEach((link) =>
      link.addEventListener('click', (event) => {
        event.preventDefault();
        const heading = publishCard?.card.querySelector('h2');
        publishCard?.card.scrollIntoView?.({ block: 'start' });
        heading?.setAttribute('tabindex', '-1');
        heading?.focus();
      }),
    );
    container.appendChild(nextCard);
    const strip = buildRunStrip(phases);
    if (strip) container.appendChild(strip);

    const liveCard = buildLiveCard({
      isLive,
      surfaces: ['Projector', 'Phone'],
      urls: audienceLinks ?? {},
      takeOver: handlers ? takeOver : null,
    });

    const finalMatch = data.matches.find((m) => m.isFinal);
    const left = [buildNeedsYou(warnings), liveCard.element];
    if (finalMatch?.confirmed) {
      // The card publishes and unpublishes itself; the phase and the next step must follow it without a reload.
      publishCard ??= buildPublishCard({
        event,
        data,
        client,
        signal,
        onPublishedChange: (published) => {
          data.published = published;
          setTimeout(() => render(), 0);
        },
      });
      publishCard.setData(data);
      left.push(publishCard.card);
    }
    container.appendChild(
      el('div', { className: 'liga-event-cols' }, [
        el('div', { className: 'liga-event-col' }, left),
        el('div', { className: 'liga-event-col' }, [buildStandingsPreview(data)]),
      ]),
    );

    container.appendChild(
      el('nav', { className: 'liga-event-links', attrs: { 'aria-label': 'Event screens' } }, [
        el('a', {
          className: 'btn btn-outline tap-target',
          text: 'Open the console: brewers, rounds, votes and the Final',
          attrs: { href: links.console },
        }),
      ]),
    );
    root.appendChild(container);

    if (focusAfterRender) {
      root.querySelector(focusAfterRender)?.focus();
      focusAfterRender = null;
    }
  }

  await attemptLoad();

  return {
    unmount() {
      globalThis.removeEventListener?.('online', paintFreshness);
      globalThis.removeEventListener?.('offline', paintFreshness);
    },
  };
}
