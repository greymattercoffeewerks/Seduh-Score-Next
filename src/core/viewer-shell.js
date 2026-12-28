// Viewer shell, format-agnostic (handoff §6, §14 T5.2): "Identity band,
// badges, holding states, reconnect. Mounts a format body." Both live
// surfaces (T5.3 projector, T5.4 phone) are thin entry points around this —
// same container, same subscription/holding-state machinery, different
// outer chrome (`showChrome`) and `data-surface` token mode set by the
// caller on its own root, not by this module.
//
// Watches `live_sessions` by ORG, not event (D19: history is retained per
// event, but a viewer link is handed out once per org — "tonight's
// competition" — and should keep showing whatever event is currently
// active, the same way the legacy app's org-keyed live document did, even
// though the data underneath no longer overwrites in place). Concretely:
// `select * from live_sessions where org_id = :orgId and active = true` —
// at most one row, per the table's own partial unique index.
//
// Realtime is a "something changed, re-fetch" signal, not a payload-diff
// source: every postgres_changes event on this org's rows (any event type,
// any row) triggers a plain re-read of the currently-active session, rather
// than trying to reconstruct state from the delta stream. `publish_session`
// changes are rare and human-triggered (§9: single-writer per event), so
// the extra round trip costs nothing observable and sidesteps a real
// raciness a payload-driven approach would have to solve instead: two
// UPDATEs from one publish_session call (deactivate old, activate new) can
// arrive as separate messages, in either order, and only a re-read is
// guaranteed to reflect the post-transaction truth regardless of that
// order. The channel is subscribed BEFORE the initial read (found in
// review: subscribing only after awaiting that first read leaves a real
// gap — a full request/response round trip — during which a change could
// land and never be observed until some later, unrelated event happens to
// arrive). Refresh calls themselves carry a monotonic sequence number so a
// slower-resolving earlier call can never clobber a faster-resolving later
// one — the same class of out-of-order-response problem the realtime
// change stream itself already has to tolerate.
//
// "Holding states" (§8.4) belong to THIS module, not the format body — the
// body is only ever mounted once real content exists. But whether a given
// payload actually COUNTS as content is inherently format-specific (Cup
// Taster's shape isn't core's business), so that one decision is the
// caller's own injected predicate (`hasContent`), the same
// inversion-of-control shape `core/outbox.js` already uses for its handler
// map — this module owns the state machine and every holding card; the
// caller owns only the yes/no question of whether its own payload is ready.
// Both `hasContent(payload, { format, eventId })` and `renderBody(body, payload, { isTest, format, eventId })`
// are told the live row's own `format` and `eventId`, so one surface can serve whichever format is live and
// start afresh when the organiser moves to another event (core/formatBody.js); a caller serving one format
// ignores them.
// `onNoContent(phase)` (optional) is called each time the shell paints a holding state that means "no live
// session any more" (noEvent, notStarted), so a caller can release what it built for the session that ended;
// it may be called repeatedly while that state lasts, so it must be idempotent.
// `onEventChange(eventId)` (optional) is called with the live session's event id each time it changes (null when
// there is no session), starting with the first render, so a caller can ask for that event's brand.
//
// The DOM is built ONCE at mount and mutated in place on every render, not
// torn down and rebuilt via innerHTML — found in review: a screen reader
// needs a MUTATING node to detect an aria-live region's change; a freshly
// re-inserted node (even one that already carries role="status") is not
// reliably announced by every AT. Every other screen in this codebase uses
// full-subtree rebuild-then-refocus safely because a user ACTION anchors
// the focus move that announces the outcome; this is a passive,
// no-interaction "watch and wait" surface with no action to hang that on,
// so the live region itself has to be the whole mechanism.
//
// `renderBody` may optionally return a cleanup function (a body with a ticking
// countdown does, to stop its setInterval) — this module
// calls it before every subsequent `body.replaceChildren()` and again on
// `unmount()`. `body` is rebuilt on every re-render (any postgres_changes
// event for this org, not just ones affecting the active heat), so without
// this a ticking body would leak one orphaned interval per unrelated
// refresh, each still mutating its own now-detached DOM node forever.
import { getSupabase } from './supabaseClient.js';
import { el, brandLockup } from './dom.js';
import { statusMark } from './vocabulary.js';
import { findLatestEventForOrg } from './events.js';
import { raceTimeout } from './timeout.js';
import { applyBrandColors, normaliseBrand, renderBrandIdentity } from './brandSlot.js';
import { renderPoweredBy } from './poweredBy.js';
import { renderStageBand } from './stageBand.js';
import { captureRankState, playRankMotion } from './rankMotion.js';
import { holdingIcon } from './holdingIcons.js';
import { renderSkeletonBoard } from './skeletonBoard.js';
import { freshnessState, renderFreshness, HEARTBEAT_MS } from './freshness.js';

// The one place this string is spelled out — both the chrome's visible <h1>
// (renderChrome, showChrome:true) and mountViewerShell's own visually-hidden
// <h1> (showChrome:false) reference this constant rather than repeating the
// literal.
const APP_NAME = 'Seduh Score';

export function defaultHasContent(payload) {
  return payload != null && typeof payload === 'object' && Object.keys(payload).length > 0;
}

// The rank motion is decoration: a failure in it must never stop the body from painting.
function safely(fn) {
  try {
    return fn();
  } catch (err) {
    console.error('viewer-shell: rank motion failed', err);
    return undefined;
  }
}

// Distinguishes each mount's realtime channel topic — see mountViewerShell.
let mountSeq = 0;

function holdingCard(phase, title, body) {
  return el('div', { className: 'viewer-holding-card' }, [
    el('div', { className: 'viewer-holding-icon' }, [holdingIcon(phase)]),
    el('div', { className: 'viewer-holding-title', text: title }),
    el('div', { className: 'viewer-holding-body', text: body }),
  ]);
}

// Exported for direct testing — the exact card each phase/connection-lost
// state renders, independent of the subscription machinery around it.
// `noEvent`/`notStarted` are the handoff's own two separately-named states
// (§8.4: "no event, not started, started-but-nothing-published, connection
// lost") — found in review (T5.3, closed as its own follow-up task): both
// used to collapse into one generic card under a single `'empty'` phase,
// since this module never read `events`, only `live_sessions`. `pending`
// below is already the correct "started-but-nothing-published" state (an
// active live_sessions row exists, just with no real content yet) — it was
// never actually ambiguous; only the "nothing published AND no active
// session at all" case was.
export function renderHoldingState(phase) {
  switch (phase) {
    case 'connecting':
      return holdingCard('connecting', 'Connecting…', 'Waiting for the live session.');
    case 'noEvent':
      return holdingCard(
        'noEvent',
        'No event scheduled',
        'There’s nothing set up here yet. Check back once an event has been created.',
      );
    case 'notStarted':
      return holdingCard(
        'notStarted',
        'Waiting for the organiser',
        'This event will appear here as soon as it goes live.',
      );
    case 'pending':
      return holdingCard(
        'pending',
        'Event not published yet',
        'The organiser has started the display but hasn’t published anything yet.',
      );
    case 'lost':
      return holdingCard(
        'lost',
        'Connection lost',
        'Trying to reconnect. This will reappear automatically.',
      );
    default:
      throw new Error(`renderHoldingState: unknown phase "${phase}"`);
  }
}

// Exported for direct testing. `session` is the current live_sessions row
// (or null); `connectionLost` overrides the badge to a neutral reconnecting
// state rather than showing a stale "Live" that no longer reflects whether
// THIS viewer can actually see current data (found in review: the event
// itself may still be live even though this viewer's own connection
// dropped — showing "Live" next to a "Connection lost" body read as
// contradictory). The identity name is deliberately always the generic
// app name, never `session.format` (e.g. "cup_taster") — live_sessions has
// no denormalized human-readable event name to show instead (only
// `events.name` does, which this module never reads), so showing the raw
// format slug as if it were a title would be a permanent-looking
// placeholder masquerading as finished UI (found in review). The name is a
// real `<h1>`, not a `<span>` — found in a later review (T5.4): with no
// heading anywhere in the mounted tree, a screen reader's own heading
// navigation had nothing to land on, and viewerBody.js's own `<h2>` became
// the page's de facto first heading with nothing to nest under. This
// covers only the showChrome:true case — mountViewerShell's own setup
// below adds the showChrome:false equivalent (a visually-hidden <h1>, for
// the projector's chrome-less surface); see that declaration for why.
//
// Branding (BR-D2): with a `brand` (core/brandSlot.js) the organiser's logo and display name go INSIDE that same
// <h1>, in place of the Seduh Score lockup, so the chrome keeps exactly its two children and the heading is the
// organiser's name. The "Powered by Seduh Score" credit is the shell's footer, not part of this chrome.
export function renderChrome(session, connectionLost = false, brand = null) {
  const branded = normaliseBrand(brand);
  // One status mark in the chrome's second slot: Live (filled, breathing), Not live (hollow), Reconnecting (dashed).
  // `viewer-badge` stays as the hook for the e2e specs and the chrome's own layout.
  let statusBadge;
  if (connectionLost) {
    statusBadge = statusMark('offline', 'Reconnecting…', { className: 'viewer-badge' });
  } else if (session?.active) {
    statusBadge = statusMark('live', 'Live', { className: 'viewer-badge' });
  } else {
    statusBadge = statusMark('queued', 'Not live', { className: 'viewer-badge' });
  }

  // The mark lives INSIDE the <h1>, as one more static child, not as a
  // sibling at this function's own top level — this div's top-level
  // children count must stay exactly 2 (name, badge): render()'s own
  // re-render path below does `chromeEl.replaceChild(freshChrome.
  // lastElementChild, chromeEl.lastElementChild)`, swapping ONLY the badge
  // and leaving the name node's identity/focus untouched across every
  // later render — a third top-level child here would silently become the
  // new "lastElementChild" and get treated as the badge instead. Found
  // missing entirely in a live production check — this whole surface (the
  // audience-facing identity band) was text-only, no mark.
  // On the green band, joined to the body's own hero (core/viewerHero.js), except with an organiser's brand: their logo was
  // made for a light page, so it keeps one.
  const surface = branded ? {} : { 'data-surface': 'field' };
  return el('div', { className: 'viewer-chrome', attrs: surface }, [
    el('h1', { className: 'viewer-chrome-name' }, [
      branded
        ? renderBrandIdentity(branded, { className: 'viewer-chrome-brand' })
        : brandLockup({
            name: APP_NAME,
            markClass: 'viewer-chrome-mark',
            nameClass: 'viewer-chrome-name-text',
          }),
    ]),
    statusBadge,
  ]);
}

// A hung request must not leave the viewer on "Connecting…" forever (§8.4:
// "never leave a user watching a spinner" — an unbounded wait is the same
// failure mode under a different name). Resolves to the same shape a real
// query error would, so callers don't need a separate branch for "timed
// out" vs. "failed."
const REFRESH_TIMEOUT_MS = 10000;
// The events-existence check (below) is a secondary, non-critical read —
// its own comment already frames it as "purely the cosmetic distinction
// while genuinely nothing has happened yet." It runs strictly AFTER the
// primary live_sessions read succeeds, not concurrently with it, so giving
// it the full REFRESH_TIMEOUT_MS would silently double the module's own
// documented no-spinner-forever bound on a slow-but-not-erroring network —
// found in review (T5.3's holding-state follow-up).
const EVENT_CHECK_TIMEOUT_MS = 4000;
function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ data: null, error: new Error('timed out') }), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// `findLatestEventForOrg` throws on error and resolves with the row
// directly (events.js's own convention), not the `{data,error}` envelope
// `withTimeout` above is built around — `raceTimeout` (core/timeout.js,
// imported above) races against a REJECTING timeout instead of a resolving
// one, so both error paths (a real throw, and a timeout) land in the same
// catch block at the call site below, without `withTimeout`'s sentinel
// object being mistaken for a real (truthy) result if it ever won the race.

export async function mountViewerShell(
  root,
  {
    orgId,
    renderBody,
    hasContent = defaultHasContent,
    onNoContent,
    onEventChange,
    showChrome,
    brand: initialBrand = null,
    client = getSupabase(),
    signal,
  } = {},
) {
  if (typeof showChrome !== 'boolean') {
    throw new TypeError('mountViewerShell: showChrome must be explicitly true or false');
  }

  // The organiser's brand (core/brandSlot.js). The phone (showChrome:true): its logo and name in the chrome, its
  // accent colour on the container, and "Powered by Seduh Score" in a footer. The projector (showChrome:false) is
  // branded through its band while live (core/stageDisplay.js), and by a copy of that band above the shell's own
  // holding cards (paintHoldingBand below). Branding is never awaited:
  // a shell with no brand (or a brand that arrives late, through setBrand) is simply the ordinary shell.
  let brand = normaliseBrand(initialBrand);
  let session = null;
  let phase = 'connecting';
  let connectionLost = false;
  // Freshness (core/freshness.js): when a read last succeeded, whether that has gone quiet for too long, and whether
  // results are on screen right now (a lost connection keeps them there, labelled, rather than blanking the room).
  let lastOkAt = null;
  let stale = false;
  let bodyIsLive = false;
  let lastKey = null;
  let freshnessKind = 'hidden';
  let heartbeatTimer = null;
  let tickTimer = null;
  let mounted = false;
  let requestSeq = 0;
  let lastIsTest = null;
  let bodyCleanup = null;
  // The persistent showChrome:true chrome element itself (built once, on
  // this shell's first render, then only ever MUTATED — never torn down
  // and recreated) — see render()'s own comment below for why.
  let chromeEl = null;
  // Whether this org has ANY event row yet — distinguishes 'noEvent' from
  // 'notStarted' below. Starts false and is only ever re-checked while still
  // false (an event, once created, doesn't get un-created) — so a transient
  // read failure just means "try again next refresh" rather than
  // permanently caching a false negative.
  let hasEvent = false;

  root.innerHTML = '';
  const container = el('div', {
    className: showChrome ? 'viewer-shell viewer-phone' : 'viewer-shell',
  });
  // showChrome:false's own <h1> — see renderChrome()'s comment above for
  // why every render path needs one; this is the visually-hidden
  // equivalent for the surface (the projector) that never calls
  // renderChrome() at all.
  const hiddenHeading = showChrome ? null : el('h1', { className: 'sr-only', text: APP_NAME });
  const chromeHost = el('div', {});
  // .viewer-banner-host (viewer-shell.css) — carries the stage-mode
  // overscan inset for the is_test banner it hosts. Found in review
  // (cross-screen consistency pass): splashScreen.css's own
  // .splash-test-banner-host was deliberately inset from the true viewport
  // edges for exactly this reason ("a projector/TV is exactly the
  // environment most prone to overscan cropping or bezel occlusion right
  // at the edges"), but this shell's own banner — the SAME shared
  // base.css .is-test-banner component, doing the SAME D9 job, on the SAME
  // kind of audience-facing stage surface (the projector, showChrome:false)
  // — sat flush against the true top edge with no equivalent guard. See
  // viewer-shell.css for the actual inset rule.
  const bannerHost = el('div', { className: 'viewer-banner-host' });
  // role="status"/aria-live="polite" lives on THIS node permanently — every
  // render mutates its children in place, never replaces the node itself.
  const body = el('div', {
    className: 'viewer-shell-body',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });
  // Under the TEST banner, above the results: "Updated HH:MM" while fresh, a clear "Connection lost" bar when not.
  const freshnessHost = el('div', {
    className: 'viewer-freshness-host',
    attrs: showChrome ? { 'data-surface': 'field' } : {},
  });
  container.append(
    ...(hiddenHeading ? [hiddenHeading] : []),
    chromeHost,
    bannerHost,
    freshnessHost,
    body,
  );
  root.appendChild(container);

  // The credit lives in its own footer, after the body, and exists only while the shell is branded.
  const footerHost = el('footer', { className: 'viewer-footer' });
  // After unmount the shell must touch nothing: a brand that arrives late (a slow door answer after navigating
  // away) would otherwise re-attach a footer to a root another screen now owns.
  let unmounted = false;
  // The projector (showChrome:false) shows the brand through its display's band while a session is live. The shell's
  // own holding cards (connecting, no event, not published yet, connection lost) have no band, so while one is on
  // screen the shell draws the same band itself: the organiser's identity on the left, the credit on the right.
  // Present only then (never beside a live display, whose band already carries both), so a screen is never credited
  // twice and a branded venue screen is never without the credit.
  const holdingBandHost = el('div', { className: 'viewer-holding-band' });
  let holdingBandKey = null;
  function paintHoldingBand() {
    const holding = connectionLost || phase !== 'live';
    if (brand && holding && !unmounted) {
      // Rebuilt only when the brand changes: a card that repaints every few seconds must not re-request the logo.
      const key = JSON.stringify(brand);
      if (key !== holdingBandKey || !holdingBandHost.isConnected) {
        holdingBandHost.replaceChildren(renderStageBand({ live: false, brand }));
        holdingBandKey = key;
      }
      if (!holdingBandHost.isConnected) bannerHost.after(holdingBandHost);
    } else {
      holdingBandHost.remove();
      holdingBandKey = null;
    }
  }

  function paintBrand() {
    if (unmounted) return;
    if (!showChrome) {
      paintHoldingBand();
      return;
    }
    // On the shell's OWN container, never on `root`: the audience routes share one root that outlives this screen
    // (main.js's bareRoot), so colours set there would leak into the next projector or splash. The container is
    // removed on unmount, and the colours go with it.
    applyBrandColors(container, brand, 'paper');
    if (chromeEl) {
      // Replace the heading's CHILDREN, never the heading: it may hold the screen reader's focus (see render()).
      const fresh = renderChrome(session, isLost(), brand);
      chromeEl.firstElementChild.replaceChildren(...fresh.firstElementChild.childNodes);
      if (fresh.dataset.surface) chromeEl.dataset.surface = fresh.dataset.surface;
      else delete chromeEl.dataset.surface;
    }
    const credit = brand ? renderPoweredBy('powered-by-footer') : null;
    if (credit) {
      footerHost.replaceChildren(credit);
      if (!footerHost.isConnected) container.append(footerHost);
    } else {
      footerHost.remove();
    }
  }
  if (brand) paintBrand();

  // Which event the live session is for (null when there is none), told to the caller each time it changes. The
  // caller uses it to ask for that event's brand (core/brandDoor.js); a callback that throws is logged, never
  // allowed to leave a refresh half-done.
  let lastEventId;
  function reportEvent() {
    const eventId = session?.event_id ?? null;
    if (eventId === lastEventId) return;
    lastEventId = eventId;
    try {
      onEventChange?.(eventId);
    } catch (err) {
      console.error('viewer-shell: onEventChange failed', err);
    }
  }

  // Lost = the realtime channel said so, or nothing has been heard from the server for too long.
  function isLost() {
    return connectionLost || stale;
  }

  // The heartbeat re-reads while a session is up, and the ticker notices when nothing has come back for too long
  // (a dead socket gives no error) and keeps the "Updated HH:MM" clock moving. They run only while results are on screen
  // (a display with nothing to show, or whose session ended, must have nothing ticking behind its holding card) and stop with the shell.
  function syncTimers() {
    const want = mounted && !unmounted && session != null && bodyIsLive;
    if (want && !heartbeatTimer) {
      heartbeatTimer = setInterval(() => {
        if (mounted && session && pendingReads === 0) {
          refresh({ quiet: true }).catch((err) =>
            console.error('viewer-shell: heartbeat failed', err),
          );
        }
      }, HEARTBEAT_MS);
      tickTimer = setInterval(() => {
        if (!mounted || !bodyIsLive) return;
        const wasLost = isLost();
        stale =
          freshnessState({ now: Date.now(), active: true, channelLost: false, lastOkAt }).kind ===
          'lost';
        if (isLost() !== wasLost) render();
        else paintFreshness();
      }, 5000);
    } else if (!want && heartbeatTimer) {
      clearInterval(heartbeatTimer);
      clearInterval(tickTimer);
      heartbeatTimer = tickTimer = null;
    }
  }

  // Redraws only the freshness bar (and the hook the stylesheet uses to retire the display's own Live marker).
  // The bar is rebuilt only when its KIND changes; within a kind its words are updated in place, so the lost bar's
  // role="alert" speaks once, when it appears, and not on every heartbeat.
  function paintFreshness() {
    if (unmounted) return;
    syncTimers();
    const state = freshnessState({
      now: Date.now(),
      active: bodyIsLive,
      channelLost: isLost(),
      lastOkAt,
      publishedAt: session?.snapshot_at ?? session?.updated_at ?? null,
    });
    container.dataset.freshness = state.kind;
    if (state.kind !== freshnessKind) {
      freshnessKind = state.kind;
      const bar = renderFreshness(state);
      freshnessHost.replaceChildren(...(bar ? [bar] : []));
      return;
    }
    const text = freshnessHost.querySelector('.viewer-freshness-text, .viewer-freshness-mark');
    const next = renderFreshness(state);
    if (text && next && text.textContent !== next.textContent) text.textContent = next.textContent;
  }

  function render() {
    reportEvent();
    // Only the status badge — renderChrome()'s own SECOND child — is ever
    // rebuilt here; the h1 itself is appended once and never replaced
    // afterward. Found in review (cross-screen consistency pass): this
    // used to call `chromeHost.replaceChildren(renderChrome(...))`
    // unconditionally on EVERY render, tearing down and recreating the
    // whole chrome — h1 included — even for a render triggered by a
    // wholly chrome-unrelated change (a standings update, a heat status
    // flip). router.js's own one-time navigation focus-move (its own
    // 2026-08-30 review) can leave real DOM focus sitting on exactly this
    // h1 right after this shell first mounts; recreating that node on the
    // very next live_sessions change silently dropped that focus back to
    // <body>, with no signal at all to a screen-reader user that anything
    // happened — the showChrome:false surface (the projector) never had
    // this problem, since its own equivalent heading (`hiddenHeading`,
    // above) was already built once and left untouched by render(); only
    // showChrome:true (the phone surface) was exposed. `renderChrome()`
    // itself is untouched and still directly unit-tested as a pure
    // function — this only changes how THIS render loop uses its output.
    if (showChrome) {
      // Only the badge is taken after the first build, so later updates ask for an unbranded chrome: building the
      // brand's logo again on every live update would start a throwaway image request for a node nobody uses.
      const freshChrome = renderChrome(session, isLost(), chromeEl ? null : brand);
      if (!chromeEl) {
        chromeEl = freshChrome;
        chromeHost.appendChild(chromeEl);
      } else {
        chromeEl.replaceChild(freshChrome.lastElementChild, chromeEl.lastElementChild);
      }
    }

    // role="alert" (implies aria-live="assertive") rather than the body's
    // own polite region — found in review: is_test flipping on/off mid-view
    // (a real possibility, since this shell re-fetches on every change
    // event) needs to interrupt, not wait politely, per D9's "unmistakable"
    // bar. Unlike aria-live="polite", role="alert" is designed to announce
    // on insertion, so recreating this element each render (rather than
    // mutating a persistent one, like `body` below) is correct here, not a
    // gap — but only when the VALUE actually changed. Without the
    // lastIsTest guard, every unrelated refresh (a standings update, a
    // publish with the same is_test) would recreate this node and
    // re-announce it, which is verbose/disorienting for a screen-reader
    // user watching a long is_test event (found in round-2 review) — over-
    // announcing, not the under-announcing D9 actually cares about, but
    // still worth closing.
    const isTest = session?.is_test === true;
    if (isTest !== lastIsTest) {
      bannerHost.replaceChildren(
        ...(isTest
          ? [
              el('div', {
                className: 'is-test-banner',
                text: 'Test Data — Not a Live Event',
                attrs: { role: 'alert' },
              }),
            ]
          : []),
      );
      lastIsTest = isTest;
    }

    if (!showChrome && brand) paintHoldingBand();

    // A lost connection does not blank a room that already has results on screen: they stay, labelled by the
    // freshness bar ("Connection lost — showing results from HH:MM"), and the body is only redrawn once a read
    // succeeds again. Before the first successful read there is nothing to keep, so the holding card shows.
    if (isLost() && bodyIsLive) {
      paintFreshness();
      return;
    }
    bodyCleanup?.();
    bodyCleanup = null;
    // Rows a format marked (core/rankMotion.js) slide to their new place when the body is redrawn below.
    const rankBefore = safely(() => captureRankState(body));
    // A keyboard user may be on a control the body is about to rebuild (a round header). A format marks such a control
    // with `data-focus-key`; it gets focus back on the rebuilt twin, so a live update never drops them to the page.
    const focusKey = safely(() => {
      const active = document.activeElement;
      return active && body.contains(active) ? active.getAttribute('data-focus-key') : null;
    });
    body.replaceChildren();
    if (connectionLost) {
      body.appendChild(renderHoldingState('lost'));
      bodyIsLive = false;
    } else if (phase === 'live') {
      // The real Cup Taster viewer-body (T5.4) treats a manual-mode heat
      // with no started_at as ITS OWN defined no-clock state (§8.2: cupper
      // names/station/finished-not-finished, never a blank or zeroed
      // timer) — that heat's own payload still counts as "content" via
      // hasContent, so it reaches here, not the generic "not published
      // yet" card above.
      // Not `?? null`: `bodyCleanup?.()` below already tolerates `undefined`
      // exactly like `null` (found in review — the normalization was
      // provably redundant, no test could distinguish the two).
      bodyCleanup = renderBody(body, session.payload, {
        isTest: session.is_test === true,
        format: session.format,
        eventId: session.event_id,
      });
      bodyIsLive = true;
      safely(() => playRankMotion(body, rankBefore));
      if (focusKey) {
        safely(() => {
          const twin = [...body.querySelectorAll('[data-focus-key]')].find(
            (n) => n.getAttribute('data-focus-key') === focusKey,
          );
          twin?.focus({ preventScroll: true });
        });
      }
    } else {
      bodyIsLive = false;
      body.appendChild(renderHoldingState(phase));
      // First load only: a board-shaped placeholder under the words, so the page does not jump when the data
      // arrives. Never for a state that means "nothing is coming" (no event, not started, not published).
      if (phase === 'connecting') body.appendChild(renderSkeletonBoard());
      // The live session is gone (no event, none active): whatever the caller built for it is now unseen and
      // must stop (a display's timers, its idea of "the last snapshot"). Not for 'connecting' (nothing built
      // yet), not for a lost connection (the same session is still there; a blip must not forget where the
      // display was) and not for 'pending' (a row that has nothing to show yet: the same session may well
      // fill in, and if it is a different event the caller sees its `eventId` change). A callback that throws
      // is logged, never allowed to leave a refresh half-done.
      if (phase === 'noEvent' || phase === 'notStarted') {
        try {
          onNoContent?.(phase);
        } catch (err) {
          console.error('viewer-shell: onNoContent failed', err);
        }
      }
    }
    paintFreshness();
  }

  function computePhase() {
    if (!session) return hasEvent ? 'notStarted' : 'noEvent';
    // `format` is the row's own, so one surface can serve whichever format is live (core/formatBody.js).
    return hasContent(session.payload, { format: session.format, eventId: session.event_id })
      ? 'live'
      : 'pending';
  }

  // `quiet` is the heartbeat (core/freshness.js): a plain "is the server still there?" read. It never flips the
  // screen to lost on one failed read (the stale timer does that, after three missed beats), and a read that finds
  // nothing new touches nothing on screen but the freshness bar, so a heartbeat never redraws a display mid-screen.
  // A heartbeat never takes a sequence number, so it can never make an in-flight realtime read look superseded and
  // drop the publish it was fetching (and the heartbeat waits its turn while such a read is out).
  let pendingReads = 0;
  async function refresh(options = {}) {
    if (options.quiet) return readSession(options);
    pendingReads += 1;
    try {
      return await readSession(options);
    } finally {
      pendingReads -= 1;
    }
  }

  async function readSession({ quiet = false } = {}) {
    const seq = quiet ? requestSeq : ++requestSeq;
    const { data, error } = await withTimeout(
      client.from('live_sessions').select('*').eq('org_id', orgId).eq('active', true).maybeSingle(),
      REFRESH_TIMEOUT_MS,
    );
    // `mounted` alone only catches a callback firing after a legitimate
    // unmount() already ran (it's set true BEFORE this refresh's own await,
    // so it can't protect the FIRST refresh() call — the one still in
    // flight when this whole mount() hasn't even returned a handle the
    // router could call unmount() on yet). `signal` closes that gap:
    // router.js aborts it the instant a newer navigation starts, even
    // while this very call is still awaiting withTimeout() above — found
    // in review (code-reviewer), correcting an earlier, incorrect claim
    // that `mounted` alone already covered this. See ROADMAP.md's "A real
    // DOM-write race between the router..." entry.
    if (!mounted || signal?.aborted) return;
    // A slower-resolving earlier call must never clobber a faster-resolving
    // later one — real requests can complete out of order.
    if (seq !== requestSeq) return;
    if (error) {
      // Nothing actionable for a read-only viewer (no retry button, no
      // user-facing detail to add) — same "connection lost" state a
      // channel drop shows, but still worth a diagnostic for whoever's
      // debugging a viewer stuck here in production.
      console.error('viewer-shell: failed to read live_sessions', error);
      if (quiet) return;
      connectionLost = true;
      render();
      return;
    }
    const key = JSON.stringify(data);
    if (quiet && !isLost() && bodyIsLive && key === lastKey) {
      lastOkAt = Date.now();
      paintFreshness();
      return;
    }
    lastKey = key;
    session = data;
    if (session) {
      hasEvent = true; // an active live_sessions row implies its event exists
    } else if (!hasEvent) {
      // Only worth the extra read while we don't already know the answer —
      // there's no realtime subscription on `events`, so this can't react
      // to an event being created while the viewer already sits idle on
      // 'noEvent', but the next live_sessions activity (the organiser's
      // first real publish) reaches 'live'/'pending' regardless; this is
      // purely the cosmetic distinction while genuinely nothing has
      // happened yet.
      let foundEvent = false;
      try {
        foundEvent = Boolean(
          await raceTimeout(findLatestEventForOrg(orgId, client), EVENT_CHECK_TIMEOUT_MS),
        );
      } catch (err) {
        console.error('viewer-shell: failed to check for an existing event', err);
      }
      // Written only AFTER the staleness guard, matching the primary
      // session read's own ordering just above — found in review: writing
      // `hasEvent` directly inside the try/catch, before this check, meant
      // a slower-resolving earlier call could still overwrite the shared
      // flag even after a faster-resolving later call had already moved
      // on. Harmless today (an event, once found, never un-exists), but
      // the file's own "a slower call must never clobber a faster one"
      // invariant (see the comment above) should hold uniformly, not just
      // for `session`, in case that assumption ever stops being true.
      if (!mounted || signal?.aborted || seq !== requestSeq) return;
      hasEvent = foundEvent;
    }
    phase = computePhase();
    // A successful read recovers from connectionLost on its own — found in
    // review: without this, a lost state entered via a QUERY error/timeout
    // (as opposed to a channel-level drop) would only ever clear via the
    // channel's own SUBSCRIBED handler below, which never fires again if
    // the channel itself never blipped. Every later postgres_changes event
    // would keep this refresh() succeeding and updating `session` in
    // memory while render() kept showing "Connection lost" regardless —
    // the exact unbounded-stuck-state failure mode the timeout above
    // exists to prevent, just reached a different way.
    connectionLost = false;
    stale = false;
    lastOkAt = Date.now();
    render();
  }

  render(); // paints 'connecting'
  mounted = true;

  // A per-mount topic, not just `live_sessions:${orgId}`: supabase-js's
  // client.channel(topic) returns the EXISTING channel registered under that
  // topic, and removeChannel() only deregisters it if unsubscribe() answers
  // 'ok' — on a timeout or error it stays registered. So navigating one
  // audience view to another in the same tab (projector -> phone -> splash)
  // could hand the next mount a dead, already-subscribed channel, and its
  // .on() would throw "cannot add `postgres_changes` callbacks ... after
  // `subscribe()`", leaving that view on "Connecting…" until a reload
  // (reproduced on production, 2026-09-29). The trade-off: a channel whose
  // removal failed now stays registered for the life of the tab rather than
  // being handed to the next mount — so both callbacks below return early
  // once unmounted, keeping that leaked channel inert (no wasted reads, no
  // renders into a detached root).
  mountSeq += 1;
  const channel = client
    .channel(`live_sessions:${orgId}:${mountSeq}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'live_sessions', filter: `org_id=eq.${orgId}` },
      () => {
        if (!mounted) return;
        refresh();
      },
    )
    .subscribe((status) => {
      if (!mounted) return;
      if (status === 'SUBSCRIBED') {
        // The very first connect is already covered by the explicit
        // `await refresh()` below — only a genuine reconnect (recovering
        // from a prior drop) needs its own refresh here. Only READS
        // connectionLost to decide whether to act, doesn't set it — that
        // flag has exactly one owner now, refresh()'s own success/error
        // branches, so it can't go stale here if refresh() takes a while.
        if (connectionLost) {
          refresh();
        }
        return;
      }
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        connectionLost = true;
        render();
      }
    });

  await refresh();

  return {
    // Changes or clears the brand (see the comment where `brand` is declared). On the projector's shell it only
    // affects the holding cards; a live display is branded through its own band.
    setBrand(next) {
      brand = normaliseBrand(next);
      paintBrand();
    },
    unmount() {
      mounted = false;
      unmounted = true;
      syncTimers();
      bodyCleanup?.();
      bodyCleanup = null;
      // Removes only this shell's own container, NOT `root.innerHTML = ''`:
      // the router mounts the NEW screen first and unmounts the outgoing one
      // afterwards, and the audience routes share one root (main.js's
      // bareRoot) — clearing the whole root here wiped the screen that had
      // just been mounted into it (projector -> phone left a blank page).
      container.remove();
      // removeChannel is async and can reject; unmount() is synchronous, so
      // nothing else would ever handle it.
      Promise.resolve(client.removeChannel(channel)).catch((err) => {
        console.error('viewer-shell: failed to remove the realtime channel', err);
      });
    },
  };
}
