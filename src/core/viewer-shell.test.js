import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import {
  defaultHasContent,
  renderHoldingState,
  renderChrome,
  mountViewerShell,
} from './viewer-shell.js';

// A minimal fake covering both the table-query shape (from/select/eq/
// maybeSingle) and the realtime shape (channel/on/subscribe/removeChannel).
// Test helpers (`_triggerChange`/`_triggerStatus`) let a test simulate a
// postgres_changes event or a channel status change directly, without a
// real websocket. `_triggerChange` accepts an optional (deliberately
// unused-by-the-real-handler) payload arg so a test can prove the shell
// truly ignores it and re-reads, rather than trusting it.
//
// `events` defaults to ONE row for org1 — so every pre-existing test here
// (written before the events lookup existed, none of them about the
// noEvent/notStarted distinction) keeps seeing 'notStarted' exactly as
// before. Tests that DO care about the distinction pass `events: []`
// explicitly.
// What a fake saw that the real surfaces must never do. Recorded, not thrown: every caller of the event check
// catches its errors, so a throw would be swallowed as "no event" and the test would still pass.
const violations = [];
afterEach(() => {
  expect(violations).toEqual([]);
  violations.length = 0;
});

function fakeClient(
  initialRows = [],
  { failNextRead = false, readDelayMs = 0, events = [{ id: 'ev1', org_id: 'org1' }] } = {},
) {
  const db = { live_sessions: [...initialRows], events: [...events] };
  const asked = [];
  let changeHandler = null;
  let statusHandler = null;
  let removedChannel = null;
  const channelObj = {};
  let shouldFail = failNextRead;
  let delay = readDelayMs;
  let shouldFailEvents = false;
  let eventsDelay = 0;

  function matchesFilters(row, filters) {
    return filters.every(([col, val]) => row[col] === val);
  }

  function makeBuilder(table) {
    const filters = [];
    const builder = {
      select: () => builder,
      eq(col, val) {
        filters.push([col, val]);
        return builder;
      },
      order: () => builder,
      limit: () => builder,
      maybeSingle() {
        if (table === 'events') {
          // The audience surfaces ask the narrow public_event_summary door (T-TEN.D2), never the table.
          violations.push('read the events table');
          throw new Error('the audience surfaces must not read the events table');
        }
        // Snapshot the matching row AND the fail flag synchronously, at
        // CALL time — not after the delay, at resolution time. A real
        // query reflects the database as of when it was issued, not
        // whenever it happens to finish. Resolving from a snapshot taken
        // at resolution time instead (found in round-2 review, verified
        // empirically by disabling viewer-shell.js's own sequence guard
        // and watching every test still pass) meant a "slow" call and a
        // later "fast" call — even issued against genuinely different
        // data — would both end up reading whatever the db looked like at
        // THEIR OWN resolution time, silently defeating any test trying
        // to prove a slow-issued-first/fast-issued-second race.
        // A shallow COPY, not a reference into db.live_sessions — `rows[0]`
        // is the live object; without copying it here, a later in-place
        // mutation (`db.live_sessions[0].payload = ...`, the exact pattern
        // several tests use) would retroactively change what this already-
        // captured "snapshot" sees too, defeating the whole point of
        // snapshotting at call time rather than resolution time (this was
        // the actual reason the round-2-flagged race test kept passing
        // even with viewer-shell.js's own sequence guard disabled —
        // confirmed by adding temporary diagnostic logging and watching a
        // "captured at call time" snapshot's payload change after the
        // mutating line ran, before the delayed promise ever resolved).
        const rows = db.live_sessions.filter((r) => matchesFilters(r, filters));
        const snapshot = rows[0] ? { ...rows[0] } : null;
        const willFail = shouldFail;
        if (shouldFail) shouldFail = false;
        const resolveResult = () =>
          willFail
            ? { data: null, error: new Error('network unreachable') }
            : { data: snapshot, error: null };
        if (delay > 0) {
          return new Promise((resolve) => setTimeout(() => resolve(resolveResult()), delay));
        }
        return Promise.resolve(resolveResult());
      },
    };
    return builder;
  }

  Object.assign(channelObj, {
    on(_event, _filter, handler) {
      changeHandler = handler;
      return channelObj;
    },
    subscribe(cb) {
      statusHandler = cb;
      Promise.resolve().then(() => cb('SUBSCRIBED'));
      return channelObj;
    },
  });

  return {
    db,
    asked,
    from: (table) => makeBuilder(table),
    // public_event_summary: the organisation's newest event as a one-row table, or no rows.
    rpc(name, args) {
      if (name !== 'public_event_summary') {
        return Promise.resolve({ data: null, error: new Error(`unexpected rpc ${name}`) });
      }
      asked.push(args);
      const rows = db.events.filter((r) => r.org_id === args.p_org_id);
      // exactly the four columns the real function returns (org_id is only what the fake filters on)
      const snapshot = rows[0]
        ? [
            {
              id: rows[0].id,
              name: rows[0].name ?? 'Event',
              event_date: rows[0].event_date ?? null,
              is_test: rows[0].is_test ?? false,
            },
          ]
        : [];
      const willFail = shouldFailEvents;
      if (shouldFailEvents) shouldFailEvents = false;
      const resolveResult = () =>
        willFail
          ? { data: null, error: new Error('events read failed') }
          : { data: snapshot, error: null };
      if (eventsDelay > 0) {
        return new Promise((resolve) => setTimeout(() => resolve(resolveResult()), eventsDelay));
      }
      return Promise.resolve(resolveResult());
    },
    channel: () => channelObj,
    removeChannel: (ch) => {
      removedChannel = ch;
    },
    _channelObj: channelObj,
    _triggerChange: (fakePayload) => changeHandler?.(fakePayload),
    _triggerStatus: (status) => statusHandler?.(status),
    _wasRemoved: () => removedChannel === channelObj,
    _failNextRead: () => {
      shouldFail = true;
    },
    _setReadDelay: (ms) => {
      delay = ms;
    },
    _failNextEventsRead: () => {
      shouldFailEvents = true;
    },
    _setEventsReadDelay: (ms) => {
      eventsDelay = ms;
    },
    _isSubscribed: () => statusHandler != null,
  };
}

function session(overrides = {}) {
  return {
    id: 's1',
    org_id: 'org1',
    event_id: 'ev1',
    format: 'cup_taster',
    active: true,
    is_test: false,
    payload: { standings: [1] },
    ...overrides,
  };
}

describe('defaultHasContent', () => {
  it('is false for null/undefined', () => {
    expect(defaultHasContent(null)).toBe(false);
    expect(defaultHasContent(undefined)).toBe(false);
  });

  it('is false for an empty object', () => {
    expect(defaultHasContent({})).toBe(false);
  });

  it('is true for a non-empty object', () => {
    expect(defaultHasContent({ standings: [] })).toBe(true);
  });
});

describe('renderHoldingState', () => {
  it.each([
    ['connecting', 'Connecting…'],
    ['noEvent', 'No event scheduled'],
    ['notStarted', 'Waiting for the organiser'],
    ['pending', 'Event not published yet'],
    ['lost', 'Connection lost'],
  ])('renders the phase-specific title for "%s"', (phase, expectedTitle) => {
    const node = renderHoldingState(phase);
    expect(node.className).toBe('viewer-holding-card');
    // Pinned to the exact expected copy per phase, not just "some text" —
    // a bug that swapped two phases' cards would otherwise still pass.
    expect(node.querySelector('.viewer-holding-title').textContent).toBe(expectedTitle);
    expect(node.querySelector('.viewer-holding-body').textContent.length).toBeGreaterThan(0);
    const icon = node.querySelector('svg.holding-icon');
    expect(icon.getAttribute('data-icon')).toBe(phase);
    expect(icon.getAttribute('aria-hidden')).toBe('true');
  });

  it('throws on an unknown phase', () => {
    expect(() => renderHoldingState('bogus')).toThrow('unknown phase');
  });
});

describe('renderChrome', () => {
  it('shows a live status mark (the breathing blip is its own mark) when the session is active', () => {
    const node = renderChrome(session({ active: true }));
    expect(node.querySelector('.status[data-state="live"]')).not.toBeNull();
    expect(node.textContent).toContain('Live');
  });

  it('shows a Not live badge when the session is inactive', () => {
    const node = renderChrome(session({ active: false }));
    expect(node.querySelector('.status[data-state="queued"]')).not.toBeNull();
    expect(node.textContent).toContain('Not live');
  });

  it('shows a neutral Reconnecting badge when connectionLost, overriding an otherwise-active session', () => {
    // Not "Live" — the event may still be live even though THIS viewer's
    // own connection dropped; showing stale "Live" next to a
    // "Connection lost" body would read as contradictory (found in review).
    const node = renderChrome(session({ active: true }), true);
    expect(node.querySelector('.status[data-state="live"]')).toBeNull();
    expect(node.querySelector('.status[data-state="offline"]')).not.toBeNull();
    expect(node.textContent).toContain('Reconnecting');
  });

  it('always shows the generic app name, never the raw format slug', () => {
    // live_sessions has no denormalized human-readable event name — only
    // `format` (e.g. "cup_taster") and event_id. Showing the raw slug as
    // if it were a title would be a permanent placeholder masquerading as
    // finished UI (found in review).
    const node = renderChrome(session({ format: 'cup_taster' }));
    expect(node.querySelector('.viewer-chrome-name').textContent).toBe('Seduh Score');
  });

  it('shows the generic name with no session at all too', () => {
    const node = renderChrome(null);
    expect(node.querySelector('.viewer-chrome-name').textContent).toBe('Seduh Score');
  });

  it("renders the brand mark alongside the name, hidden from assistive tech, without changing the name text or the div's own top-level child count", () => {
    // The child-count part matters beyond cosmetics — render()'s own
    // re-render path does chromeEl.replaceChild(freshChrome.
    // lastElementChild, chromeEl.lastElementChild) to swap ONLY the status
    // badge; a third TOP-LEVEL child here would silently become
    // lastElementChild instead of the real badge. The mark lives INSIDE
    // the <h1> for exactly this reason.
    const node = renderChrome(session({ active: true }));
    expect(node.children).toHaveLength(2);
    const mark = node.querySelector('.viewer-chrome-mark');
    expect(mark).not.toBeNull();
    expect(mark.getAttribute('aria-hidden')).toBe('true');
    expect(mark.querySelector('svg')).not.toBeNull();
    expect(node.querySelector('.viewer-chrome-name').textContent).toBe('Seduh Score');
  });
});

describe('mountViewerShell', () => {
  it('throws if showChrome is omitted', async () => {
    const root = document.createElement('div');
    await expect(
      mountViewerShell(root, { orgId: 'org1', renderBody: vi.fn(), client: fakeClient([]) }),
    ).rejects.toThrow('showChrome must be explicitly true or false');
  });

  it('throws if showChrome is a non-boolean truthy value, not just when omitted', async () => {
    const root = document.createElement('div');
    await expect(
      mountViewerShell(root, {
        orgId: 'org1',
        renderBody: vi.fn(),
        showChrome: 'true',
        client: fakeClient([]),
      }),
    ).rejects.toThrow('showChrome must be explicitly true or false');
  });

  it('renders the "waiting for the organiser" holding state when no session is active', async () => {
    const root = document.createElement('div');
    await mountViewerShell(root, {
      orgId: 'org1',
      renderBody: vi.fn(),
      showChrome: false,
      client: fakeClient([]),
    });
    expect(root.textContent).toContain('Waiting for the organiser');
  });

  it('renders "no event scheduled" instead, when the org has no event at all yet', async () => {
    const root = document.createElement('div');
    await mountViewerShell(root, {
      orgId: 'org1',
      renderBody: vi.fn(),
      showChrome: false,
      client: fakeClient([], { events: [] }),
    });
    expect(root.textContent).toContain('No event scheduled');
    expect(root.textContent).not.toContain('Waiting for the organiser');
  });

  it('checks for an existing event only ONCE it needs to know, and re-uses that answer afterward', async () => {
    const root = document.createElement('div');
    const client = fakeClient([], { events: [] });
    const eventsBuilderCalls = [];
    const realRpc = client.rpc;
    client.rpc = (name, args) => {
      if (name === 'public_event_summary') eventsBuilderCalls.push(args.p_org_id);
      return realRpc(name, args);
    };
    await mountViewerShell(root, { orgId: 'org1', renderBody: vi.fn(), showChrome: false, client });
    expect(eventsBuilderCalls).toHaveLength(1);

    // Still no session, still no event — a later refresh checks again,
    // since the answer isn't known to be "yes" yet.
    client._triggerChange();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(eventsBuilderCalls).toHaveLength(2);

    // Once an event exists, hasEvent latches true and is never re-checked.
    client.db.events.push({ id: 'ev1', org_id: 'org1' });
    client._triggerChange();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(root.textContent).toContain('Waiting for the organiser');

    client._triggerChange();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(eventsBuilderCalls).toHaveLength(3); // the one that found the event, not a 4th
  });

  it('a live_sessions row latches hasEvent via the session branch alone (no events query), and the latch survives the session disappearing again', async () => {
    const root = document.createElement('div');
    const client = fakeClient([], { events: [] });
    const eventsBuilderCalls = [];
    const realRpc = client.rpc;
    client.rpc = (name, args) => {
      if (name === 'public_event_summary') eventsBuilderCalls.push(args.p_org_id);
      return realRpc(name, args);
    };
    await mountViewerShell(root, { orgId: 'org1', renderBody: vi.fn(), showChrome: false, client });
    expect(root.textContent).toContain('No event scheduled');
    expect(eventsBuilderCalls).toHaveLength(1);

    // A live_sessions row appears — hasEvent latches via the `if (session)`
    // branch, never touching the events table.
    client.db.live_sessions.push(session({ payload: {} }));
    client._triggerChange();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(eventsBuilderCalls).toHaveLength(1); // unchanged

    // The session disappears again (organiser un-published) — hasEvent
    // stays latched true, so this reverts to 'notStarted', NOT back to
    // 'noEvent', and still without an events query.
    client.db.live_sessions.length = 0;
    client._triggerChange();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(root.textContent).toContain('Waiting for the organiser');
    expect(root.textContent).not.toContain('No event scheduled');
    expect(eventsBuilderCalls).toHaveLength(1);
  });

  it('a transient failure checking for an event tries again next refresh, rather than caching a false negative forever', async () => {
    const root = document.createElement('div');
    const client = fakeClient([], { events: [{ id: 'ev1', org_id: 'org1' }] });
    client._failNextEventsRead();
    await mountViewerShell(root, { orgId: 'org1', renderBody: vi.fn(), showChrome: false, client });
    // The failed check leaves hasEvent at its starting value (false) —
    // shows the more generic card rather than throwing or getting stuck.
    expect(root.textContent).toContain('No event scheduled');

    client._triggerChange();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(root.textContent).toContain('Waiting for the organiser');
  });

  it('times out a hung event-existence check at its own SHORTER bound, not the primary 10s one', async () => {
    vi.useFakeTimers();
    try {
      const root = document.createElement('div');
      const client = {
        from: () => ({
          select: () => ({
            eq: () => ({
              eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }),
              order: () => ({
                limit: () => ({
                  maybeSingle: () => Promise.resolve({ data: null, error: null }),
                }),
              }),
            }),
          }),
        }),
        // the event check asks public_event_summary (T-TEN.D2): this one never answers
        rpc: () => new Promise(() => {}),
        channel: () => ({
          on: () => ({ subscribe: () => {} }),
          subscribe() {
            return this;
          },
        }),
        removeChannel: () => {},
      };
      const mountPromise = mountViewerShell(root, {
        orgId: 'org1',
        renderBody: vi.fn(),
        showChrome: false,
        client,
      });
      // 4000ms, not 10000 — the events check's own shorter timeout. If this
      // were still racing against the primary 10s bound, the viewer would
      // still be on 'Connecting…' at this point.
      await vi.advanceTimersByTimeAsync(4000);
      await mountPromise;
      // Fails toward the more generic card, not stuck forever on 'Connecting…'.
      expect(root.textContent).toContain('No event scheduled');
    } finally {
      vi.useRealTimers();
    }
  });

  it('the combined worst-case wait (slow live_sessions read, then a hung events check) stays well under double the primary bound', async () => {
    vi.useFakeTimers();
    try {
      const root = document.createElement('div');
      const client = {
        from: () => ({
          select: () => ({
            eq: () => ({
              // live_sessions itself resolves, but only after 9s — close to
              // its own 10s bound without tripping it.
              eq: () => ({
                maybeSingle: () =>
                  new Promise((resolve) =>
                    setTimeout(() => resolve({ data: null, error: null }), 9000),
                  ),
              }),
              order: () => ({
                limit: () => ({
                  maybeSingle: () => Promise.resolve({ data: null, error: null }),
                }),
              }),
            }),
          }),
        }),
        // the event check asks public_event_summary (T-TEN.D2): this one never answers
        rpc: () => new Promise(() => {}),
        channel: () => ({
          on: () => ({ subscribe: () => {} }),
          subscribe() {
            return this;
          },
        }),
        removeChannel: () => {},
      };
      const mountPromise = mountViewerShell(root, {
        orgId: 'org1',
        renderBody: vi.fn(),
        showChrome: false,
        client,
      });
      // 9s (live_sessions resolves) + 4s (events check's own shorter
      // timeout) = 13s total — comfortably under a NAIVE double-10s (20s)
      // worst case, proving EVENT_CHECK_TIMEOUT_MS actually bounds the
      // compounded wait rather than silently doubling it.
      await vi.advanceTimersByTimeAsync(13000);
      await mountPromise;
      expect(root.textContent).toContain('No event scheduled');
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders the "not published yet" holding state for an active session with no content', async () => {
    const root = document.createElement('div');
    await mountViewerShell(root, {
      orgId: 'org1',
      renderBody: vi.fn(),
      showChrome: false,
      client: fakeClient([session({ payload: {} })]),
    });
    expect(root.textContent).toContain('Event not published yet');
  });

  it('mounts the format body with the payload once real content exists', async () => {
    const renderBody = vi.fn();
    const root = document.createElement('div');
    await mountViewerShell(root, {
      orgId: 'org1',
      renderBody,
      showChrome: false,
      client: fakeClient([session({ payload: { standings: [{ name: 'A' }] } })]),
    });
    expect(renderBody).toHaveBeenCalledTimes(1);
    const [container, payload, meta] = renderBody.mock.calls[0];
    expect(container.className).toBe('viewer-shell-body');
    expect(payload).toEqual({ standings: [{ name: 'A' }] });
    expect(meta).toEqual({ isTest: false, format: 'cup_taster', eventId: 'ev1' });
  });

  it('gives keyboard focus back to the rebuilt control marked data-focus-key after a live update', async () => {
    const renderBody = vi.fn((container) => {
      const b = document.createElement('button');
      b.setAttribute('data-focus-key', 'round-1');
      container.append(b);
    });
    const root = document.createElement('div');
    document.body.append(root);
    const client = fakeClient([session({ payload: { standings: [{ name: 'A' }] } })]);
    await mountViewerShell(root, { orgId: 'org1', renderBody, showChrome: false, client });
    const before = root.querySelector('[data-focus-key="round-1"]');
    before.focus();
    expect(document.activeElement).toBe(before);
    client._triggerChange();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const after = root.querySelector('[data-focus-key="round-1"]');
    expect(after).not.toBe(before);
    expect(document.activeElement).toBe(after);
    root.remove();
  });

  it('tells hasContent and renderBody which format the live row is, so one surface can serve any format', async () => {
    const hasContent = vi.fn(() => true);
    const renderBody = vi.fn();
    await mountViewerShell(document.createElement('div'), {
      orgId: 'org1',
      renderBody,
      hasContent,
      showChrome: false,
      client: fakeClient([session({ format: 'btc', payload: { standings: [] } })]),
    });
    expect(hasContent).toHaveBeenCalledWith({ standings: [] }, { format: 'btc', eventId: 'ev1' });
    expect(renderBody.mock.calls[0][2]).toEqual({ isTest: false, format: 'btc', eventId: 'ev1' });
  });

  it('renders the is_test banner (as role="alert") once a session with is_test=true is loaded', async () => {
    const root = document.createElement('div');
    await mountViewerShell(root, {
      orgId: 'org1',
      renderBody: vi.fn(),
      showChrome: false,
      client: fakeClient([session({ is_test: true, payload: { a: 1 } })]),
    });
    const banner = root.querySelector('.is-test-banner');
    expect(banner?.textContent).toBe('Test Data — Not a Live Event');
    expect(banner?.getAttribute('role')).toBe('alert');
  });

  it('hosts the is_test banner inside .viewer-banner-host, carrying the stage-mode overscan-inset CSS hook (viewer-shell.css)', async () => {
    // Regression coverage for the cross-screen consistency fix: without
    // this class, [data-surface="stage"] .viewer-banner-host's own CSS
    // rule (the projector's overscan-safe inset, matching splashScreen.css's
    // .splash-test-banner-host precedent) has nothing to attach to.
    const root = document.createElement('div');
    await mountViewerShell(root, {
      orgId: 'org1',
      renderBody: vi.fn(),
      showChrome: false,
      client: fakeClient([session({ is_test: true, payload: { a: 1 } })]),
    });
    const bannerHost = root.querySelector('.viewer-banner-host');
    expect(bannerHost).not.toBeNull();
    expect(bannerHost.querySelector('.is-test-banner')).not.toBeNull();
  });

  it('omits the is_test banner when there is no active session yet', async () => {
    const root = document.createElement('div');
    await mountViewerShell(root, {
      orgId: 'org1',
      renderBody: vi.fn(),
      showChrome: false,
      client: fakeClient([]),
    });
    expect(root.querySelector('.is-test-banner')).toBeNull();
  });

  it('omits the is_test banner for a real, loaded, non-test session', async () => {
    // The positive case (is_test: true shows it) and the no-session case
    // (nothing to show yet) don't by themselves prove the ordinary "real
    // live content, is_test: false" case correctly shows nothing either.
    const root = document.createElement('div');
    await mountViewerShell(root, {
      orgId: 'org1',
      renderBody: vi.fn(),
      showChrome: false,
      client: fakeClient([session({ is_test: false, payload: { a: 1 } })]),
    });
    expect(root.querySelector('.is-test-banner')).toBeNull();
  });

  it('renders chrome only when showChrome is true', async () => {
    const rootWith = document.createElement('div');
    await mountViewerShell(rootWith, {
      orgId: 'org1',
      renderBody: vi.fn(),
      showChrome: true,
      client: fakeClient([session()]),
    });
    expect(rootWith.querySelector('.viewer-chrome')).not.toBeNull();

    const rootWithout = document.createElement('div');
    await mountViewerShell(rootWithout, {
      orgId: 'org1',
      renderBody: vi.fn(),
      showChrome: false,
      client: fakeClient([session()]),
    });
    expect(rootWithout.querySelector('.viewer-chrome')).toBeNull();
  });

  it('exposes exactly one real, visible <h1> when showChrome is true — the chrome name itself', async () => {
    const root = document.createElement('div');
    await mountViewerShell(root, {
      orgId: 'org1',
      renderBody: vi.fn(),
      showChrome: true,
      client: fakeClient([session()]),
    });
    const headings = root.querySelectorAll('h1');
    expect(headings).toHaveLength(1);
    expect(headings[0].className).toBe('viewer-chrome-name');
    expect(headings[0].textContent).toBe('Seduh Score');
    expect(headings[0].className).not.toContain('sr-only');
  });

  it('exposes exactly one <h1> when showChrome is false too — visually hidden, since there is no chrome band to host a visible one in', async () => {
    const root = document.createElement('div');
    await mountViewerShell(root, {
      orgId: 'org1',
      renderBody: vi.fn(),
      showChrome: false,
      client: fakeClient([session()]),
    });
    const headings = root.querySelectorAll('h1');
    expect(headings).toHaveLength(1);
    expect(headings[0].className).toBe('sr-only');
    expect(headings[0].textContent).toBe('Seduh Score');
    // Present before mount even resolves — not something later render()
    // calls conditionally add or remove.
    expect(root.querySelector('.viewer-chrome')).toBeNull();
  });

  it('the showChrome:false heading survives across re-renders (holding states, live content, connection loss) without ever duplicating', async () => {
    const root = document.createElement('div');
    const client = fakeClient([]);
    await mountViewerShell(root, {
      orgId: 'org1',
      renderBody: vi.fn(),
      showChrome: false,
      client,
    });
    expect(root.querySelectorAll('h1')).toHaveLength(1);

    client.db.live_sessions.push(session({ payload: { standings: [1] } }));
    client._triggerChange();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(root.querySelectorAll('h1')).toHaveLength(1);

    client._triggerStatus('CHANNEL_ERROR');
    expect(root.querySelectorAll('h1')).toHaveLength(1);
  });

  it('the showChrome:true heading survives across re-renders too, without ever duplicating', async () => {
    // Symmetric to the showChrome:false test above — found in review
    // (test-auditor): only the false branch had a re-render duplication
    // test, so a hypothetical bug in the chrome-rebuild path (e.g. one
    // gated on connectionLost that re-appended renderChrome()'s own <h1>
    // instead of replacing it) would go undetected by the full suite.
    const root = document.createElement('div');
    const client = fakeClient([session()]);
    await mountViewerShell(root, {
      orgId: 'org1',
      renderBody: vi.fn(),
      showChrome: true,
      client,
    });
    expect(root.querySelectorAll('h1')).toHaveLength(1);

    client.db.live_sessions[0].payload = { standings: [2] };
    client._triggerChange();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(root.querySelectorAll('h1')).toHaveLength(1);

    client._triggerStatus('CHANNEL_ERROR');
    expect(root.querySelectorAll('h1')).toHaveLength(1);
  });

  it("the showChrome:true chrome h1 node itself is never recreated across re-renders (not just non-duplicating) — proves focus placed on it (e.g. by router.js's own one-time navigation focus-move) survives a later, wholly chrome-unrelated live_sessions change", async () => {
    // Regression test for a real bug found in review (cross-screen
    // consistency pass): render() used to rebuild the ENTIRE chrome (h1
    // included) via `chromeHost.replaceChildren(renderChrome(...))` on
    // every single render, even one triggered by a chrome-irrelevant
    // change (a standings update). router.js's own navigation focus-move
    // can leave real DOM focus sitting on this exact h1 right after
    // mount; recreating that node on the very next re-render silently
    // dropped focus back to <body> with no signal to a screen-reader
    // user. A plain node-count assertion (the pre-existing "survives...
    // without ever duplicating" test above) cannot distinguish "the same
    // node, mutated" from "a fresh node with the same class" — this test
    // asserts actual node IDENTITY (`toBe`) and real DOM focus state.
    const root = document.createElement('div');
    document.body.appendChild(root);
    const client = fakeClient([session({ payload: { a: 1 } })]);
    await mountViewerShell(root, { orgId: 'org1', renderBody: vi.fn(), showChrome: true, client });

    const h1Before = root.querySelector('.viewer-chrome-name');
    // A plain <h1> isn't natively focusable — router.js's own real
    // navigation focus-move adds this exact tabindex="-1" itself before
    // calling .focus(); mirrored here rather than re-importing router.js,
    // to keep this a pure viewer-shell.js unit test.
    h1Before.setAttribute('tabindex', '-1');
    h1Before.focus();
    expect(document.activeElement).toBe(h1Before);

    client.db.live_sessions[0].payload = { a: 2 };
    client._triggerChange();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const h1After = root.querySelector('.viewer-chrome-name');
    expect(h1After).toBe(h1Before);
    expect(document.activeElement).toBe(h1Before);
  });

  it('the status region is a persistent node mutated in place, not recreated, across renders', async () => {
    // The whole point of the persistent-node restructure (found in review:
    // a full innerHTML rebuild defeats aria-live change detection for
    // screen readers) — proves the SAME element reference carries
    // role="status" before and after a state transition, rather than a
    // fresh node with the same attributes.
    const root = document.createElement('div');
    const client = fakeClient([]);
    await mountViewerShell(root, { orgId: 'org1', renderBody: vi.fn(), showChrome: false, client });
    const statusNodeBefore = root.querySelector('[role="status"]');
    expect(statusNodeBefore).not.toBeNull();

    client.db.live_sessions.push(session({ payload: { a: 1 } }));
    client._triggerChange();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const statusNodeAfter = root.querySelector('[role="status"]');
    expect(statusNodeAfter).toBe(statusNodeBefore);
  });

  it('does not recreate the is_test banner on an unrelated re-render, so it is not re-announced for no reason', async () => {
    // role="alert" announces on INSERTION — recreating the same banner on
    // every unrelated refresh (a standings update, a republish with the
    // same is_test value) would re-announce it repeatedly, which is
    // verbose/disorienting for a screen-reader user watching a long
    // is_test event (found in round-2 review).
    const root = document.createElement('div');
    const client = fakeClient([session({ is_test: true, payload: { a: 1 } })]);
    await mountViewerShell(root, { orgId: 'org1', renderBody: vi.fn(), showChrome: false, client });
    const bannerBefore = root.querySelector('.is-test-banner');
    expect(bannerBefore).not.toBeNull();

    client.db.live_sessions[0].payload = { a: 2 };
    client._triggerChange();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const bannerAfter = root.querySelector('.is-test-banner');
    expect(bannerAfter).toBe(bannerBefore);
  });

  it("re-fetches and re-renders using the CURRENT database state, not the change event's own payload", async () => {
    const renderBody = vi.fn();
    const root = document.createElement('div');
    const client = fakeClient([]);
    await mountViewerShell(root, { orgId: 'org1', renderBody, showChrome: false, client });

    expect(root.textContent).toContain('Waiting for the organiser');

    client.db.live_sessions.push(session({ payload: { standings: [1] } }));
    // Deliberately wrong payload attached to the event itself — proves the
    // shell truly ignores it and re-reads, rather than trusting the delta
    // (the real handler takes no argument at all; this fake accepts one
    // anyway so the test can make that guarantee explicit).
    client._triggerChange({ new: { payload: { standings: ['WRONG'] } } });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(renderBody).toHaveBeenCalledTimes(1);
    expect(renderBody.mock.calls[0][1]).toEqual({ standings: [1] });
  });

  it('subscribes before the initial read completes, so a change during that window is not missed', async () => {
    // The exact race found in review: subscribing only AFTER awaiting the
    // first read leaves a real gap (a full request/response round trip)
    // during which a change could land and never be observed. Simulated
    // here with an artificially slow initial read, with a change arriving
    // WHILE it's still in flight.
    const renderBody = vi.fn();
    const root = document.createElement('div');
    const client = fakeClient([], { readDelayMs: 20 });
    const mountPromise = mountViewerShell(root, {
      orgId: 'org1',
      renderBody,
      showChrome: false,
      client,
    });

    // The channel must already be subscribed before the slow initial read
    // resolves — prove the subscription exists mid-flight.
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(client._isSubscribed()).toBe(true);

    client.db.live_sessions.push(session({ payload: { standings: [1] } }));
    client._triggerChange();

    await mountPromise;
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(renderBody).toHaveBeenCalled();
    expect(renderBody.mock.calls.at(-1)[1]).toEqual({ standings: [1] });
  });

  it('discards a slower-resolving earlier refresh in favor of a faster-resolving later one', async () => {
    // Two refreshes in flight at once, resolving out of order — the
    // monotonic sequence guard must keep whichever was ISSUED last, not
    // whichever RESOLVED last by accident of timing. Fake timers, not real
    // 0ms/30ms setTimeout delays — found in round-2 review: real timers at
    // that granularity are too imprecise in a test environment to
    // reliably reproduce the out-of-order resolution this test depends
    // on, which let it pass even with the guard fully disabled.
    vi.useFakeTimers();
    try {
      const renderBody = vi.fn();
      const root = document.createElement('div');
      const client = fakeClient([session({ payload: { a: 'first' } })]);
      const mountPromise = mountViewerShell(root, {
        orgId: 'org1',
        renderBody,
        showChrome: false,
        client,
      });
      await vi.advanceTimersByTimeAsync(0);
      await mountPromise;

      client._setReadDelay(30);
      client._triggerChange(); // issues refresh #1 (slow), for {a: 'first'}

      client.db.live_sessions[0].payload = { a: 'second' };
      client._setReadDelay(0);
      client._triggerChange(); // issues refresh #2 (fast), for {a: 'second'}

      // The fast (0ms) call resolves first — real content, correctly.
      await vi.advanceTimersByTimeAsync(0);
      expect(renderBody.mock.calls.at(-1)[1]).toEqual({ a: 'second' });

      // The slow (30ms) call resolves after — must NOT override it with
      // its own stale snapshot.
      await vi.advanceTimersByTimeAsync(30);
      expect(renderBody.mock.calls.at(-1)[1]).toEqual({ a: 'second' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the connection-lost holding card when the first read fails, replacing nothing', async () => {
    const root = document.createElement('div');
    const client = fakeClient([], { failNextRead: true });
    await mountViewerShell(root, { orgId: 'org1', renderBody: vi.fn(), showChrome: false, client });
    expect(root.textContent).toContain('Connection lost');
    expect(root.querySelector('.viewer-holding-card')).not.toBeNull();
    expect(root.querySelector('.viewer-freshness')).toBeNull();
  });

  it('keeps real content on screen through a channel error, labelled by the connection-lost bar', async () => {
    const root = document.createElement('div');
    const client = fakeClient([session({ payload: { a: 1 } })]);
    await mountViewerShell(root, {
      orgId: 'org1',
      renderBody: (container) => {
        container.textContent = 'STANDINGS HERE';
      },
      showChrome: false,
      client,
    });
    expect(root.textContent).toContain('STANDINGS HERE');
    expect(root.textContent).not.toContain('Connection lost');

    client._triggerStatus('CHANNEL_ERROR');
    expect(root.textContent).toContain('Connection lost');
    expect(root.textContent).toContain('STANDINGS HERE');
    expect(root.querySelector('.viewer-holding-card')).toBeNull();
    expect(root.querySelector('.viewer-freshness[data-kind="lost"][role="alert"]')).not.toBeNull();
  });

  it('clears the connection-lost state and re-reads fresh data once the channel reconnects', async () => {
    const renderBody = vi.fn();
    const root = document.createElement('div');
    const client = fakeClient([session({ payload: { a: 1 } })]);
    await mountViewerShell(root, { orgId: 'org1', renderBody, showChrome: false, client });

    client._triggerStatus('CHANNEL_ERROR');
    expect(root.textContent).toContain('Connection lost');
    expect(renderBody).toHaveBeenCalledTimes(1); // kept, not redrawn, while lost

    // Data changes while disconnected — a synchronous "just clear the flag
    // and repaint from cached state" implementation could not reflect
    // this; only a genuine new read can.
    client.db.live_sessions[0].payload = { a: 2 };
    client._triggerStatus('SUBSCRIBED');
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(root.textContent).not.toContain('Connection lost');
    expect(renderBody).toHaveBeenCalledTimes(2);
    expect(renderBody.mock.calls[1][1]).toEqual({ a: 2 });
  });

  it('treats a read failure the same as a lost connection, not a distinct error UI', async () => {
    const root = document.createElement('div');
    const client = fakeClient([session({ payload: { a: 1 } })]);
    await mountViewerShell(root, {
      orgId: 'org1',
      renderBody: vi.fn(),
      showChrome: false,
      client,
    });

    client._failNextRead();
    client._triggerChange();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(root.textContent).toContain('Connection lost');
  });

  it('recovers from a read-failure-triggered lost state on the NEXT successful read, without needing a channel reconnect', async () => {
    // A real bug from an earlier fix pass, caught in round-2 review:
    // connectionLost was only ever cleared by the channel's own SUBSCRIBED
    // handler. A lost state entered via a query error/timeout (not a
    // channel drop) would then never clear if the channel itself stayed
    // subscribed throughout — every later successful refresh() would keep
    // updating `session` in memory while the UI stayed stuck on
    // "Connection lost" forever. This proves recovery via a PLAIN
    // successful refresh, with no SUBSCRIBED event anywhere in the
    // sequence.
    const renderBody = vi.fn();
    const root = document.createElement('div');
    const client = fakeClient([session({ payload: { a: 1 } })]);
    await mountViewerShell(root, { orgId: 'org1', renderBody, showChrome: false, client });

    client._failNextRead();
    client._triggerChange();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(root.textContent).toContain('Connection lost');

    // No _triggerStatus('SUBSCRIBED') anywhere here — recovery must come
    // from the read itself succeeding.
    client.db.live_sessions[0].payload = { a: 2 };
    client._triggerChange();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(root.textContent).not.toContain('Connection lost');
    expect(renderBody.mock.calls.at(-1)[1]).toEqual({ a: 2 });
  });

  it('times out a hung read rather than leaving the viewer on "Connecting…" forever', async () => {
    vi.useFakeTimers();
    try {
      const root = document.createElement('div');
      // Never resolves on its own — only the internal timeout race settles it.
      const client = {
        from: () => ({
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: () => new Promise(() => {}),
              }),
            }),
          }),
        }),
        channel: () => ({
          on: () => ({ subscribe: () => {} }),
          subscribe() {
            return this;
          },
        }),
        removeChannel: () => {},
      };
      const mountPromise = mountViewerShell(root, {
        orgId: 'org1',
        renderBody: vi.fn(),
        showChrome: false,
        client,
      });
      await vi.advanceTimersByTimeAsync(10000);
      await mountPromise;
      expect(root.textContent).toContain('Connection lost');
    } finally {
      vi.useRealTimers();
    }
  });

  it('calls a renderBody-returned cleanup before the next re-render', async () => {
    const root = document.createElement('div');
    const cleanup = vi.fn();
    const renderBody = vi.fn(() => cleanup);
    const client = fakeClient([session({ payload: { a: 1 } })]);
    await mountViewerShell(root, { orgId: 'org1', renderBody, showChrome: false, client });
    expect(renderBody).toHaveBeenCalledTimes(1);
    expect(cleanup).not.toHaveBeenCalled();

    client.db.live_sessions[0].payload = { a: 2 };
    client._triggerChange();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(renderBody).toHaveBeenCalledTimes(2);
  });

  it('calls the cleanup BEFORE the body is wiped for the next render, not after', async () => {
    const root = document.createElement('div');
    const client = fakeClient([session({ payload: { a: 1 } })]);
    // The cleanup closes over `container` (the same node renderBody itself
    // received) and records its own child count at the moment it runs — the
    // only way to observe from outside whether the old content was still
    // there when cleanup fired, or already gone.
    const observedChildCounts = [];
    const renderBody = vi.fn((container) => {
      container.appendChild(document.createElement('span'));
      return () => observedChildCounts.push(container.childNodes.length);
    });
    await mountViewerShell(root, { orgId: 'org1', renderBody, showChrome: false, client });

    client.db.live_sessions[0].payload = { a: 2 };
    client._triggerChange();
    await new Promise((resolve) => setTimeout(resolve, 0));

    // 1, not 0 — the old <span> was still there when cleanup ran, proving
    // cleanup fires before body.replaceChildren() wipes it, not after.
    expect(observedChildCounts).toEqual([1]);
  });

  it('calls a renderBody-returned cleanup on unmount', async () => {
    const root = document.createElement('div');
    const cleanup = vi.fn();
    const { unmount } = await mountViewerShell(root, {
      orgId: 'org1',
      renderBody: () => cleanup,
      showChrome: false,
      client: fakeClient([session({ payload: { a: 1 } })]),
    });
    expect(cleanup).not.toHaveBeenCalled();
    unmount();
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('calls the cleanup BEFORE the root is wiped on unmount, not after', async () => {
    const root = document.createElement('div');
    let rootHtmlAtCleanupTime = null;
    const { unmount } = await mountViewerShell(root, {
      orgId: 'org1',
      renderBody: (container) => {
        container.appendChild(document.createElement('span'));
        return () => {
          rootHtmlAtCleanupTime = root.innerHTML;
        };
      },
      showChrome: false,
      client: fakeClient([session({ payload: { a: 1 } })]),
    });
    unmount();
    // Non-empty — the full mounted tree was still there when cleanup ran,
    // proving cleanup fires before root.innerHTML = '' wipes it, not after.
    expect(rootHtmlAtCleanupTime).not.toBe('');
    expect(rootHtmlAtCleanupTime).toContain('<span>');
  });

  it('tolerates a renderBody that returns nothing (no cleanup needed)', async () => {
    const root = document.createElement('div');
    const client = fakeClient([session({ payload: { a: 1 } })]);
    const { unmount } = await mountViewerShell(root, {
      orgId: 'org1',
      renderBody: vi.fn(),
      showChrome: false,
      client,
    });
    client.db.live_sessions[0].payload = { a: 2 };
    client._triggerChange();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(() => unmount()).not.toThrow();
  });

  it('unmount removes the realtime channel and clears the root', async () => {
    const root = document.createElement('div');
    const client = fakeClient([session({ payload: { a: 1 } })]);
    const { unmount } = await mountViewerShell(root, {
      orgId: 'org1',
      renderBody: (container) => {
        container.textContent = 'STANDINGS HERE';
      },
      showChrome: false,
      client,
    });
    expect(root.textContent.length).toBeGreaterThan(0);
    unmount();
    expect(client._wasRemoved()).toBe(true);
    expect(root.innerHTML).toBe('');
  });

  describe('switching between audience views in one tab', () => {
    // Mirrors the two supabase-js behaviours that caused the production bug:
    // channel(topic) returns the channel already registered under that topic,
    // and on() throws once that channel has subscribed. `removeChannelOk`
    // false models removeChannel()'s unsubscribe answering 'timed out' — the
    // channel is then never deregistered.
    function reusingClient({ removeChannelOk }) {
      const registered = new Map();
      const state = { payload: { a: 1 }, reads: 0 };
      return {
        state,
        registered,
        rpc: () => Promise.resolve({ data: [{ id: 'ev1' }], error: null }),
        from: (table) => {
          const builder = {
            select: () => builder,
            eq: () => builder,
            order: () => builder,
            limit: () => builder,
            maybeSingle: () => {
              if (table === 'live_sessions') state.reads += 1;
              return Promise.resolve({
                data: session({ payload: { ...state.payload } }),
                error: null,
              });
            },
          };
          return builder;
        },
        channel(topic) {
          if (registered.has(topic)) return registered.get(topic);
          const chan = {
            subscribed: false,
            onChange: null,
            on(_event, _filter, handler) {
              if (chan.subscribed) {
                throw new Error(
                  `cannot add \`postgres_changes\` callbacks for realtime:${topic} after \`subscribe()\`.`,
                );
              }
              chan.onChange = handler;
              return chan;
            },
            subscribe(cb) {
              chan.subscribed = true;
              Promise.resolve().then(() => cb('SUBSCRIBED'));
              return chan;
            },
          };
          registered.set(topic, chan);
          return chan;
        },
        removeChannel: (chan) => {
          if (removeChannelOk) {
            for (const [topic, c] of registered) if (c === chan) registered.delete(topic);
          }
          return Promise.resolve(removeChannelOk ? 'ok' : 'timed out');
        },
      };
    }

    async function mountOn(client, root = document.createElement('div')) {
      const handle = await mountViewerShell(root, {
        orgId: 'org1',
        renderBody: (container, payload) => {
          container.textContent = `BODY ${JSON.stringify(payload)}`;
        },
        showChrome: false,
        client,
      });
      return { root, ...handle };
    }

    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

    it('renders the second view (not the connecting state) after the first unmounted with its channel never deregistered', async () => {
      const client = reusingClient({ removeChannelOk: false });
      const first = await mountOn(client);
      first.unmount();
      const second = await mountOn(client);
      expect(second.root.textContent).toContain('BODY {"a":1}');
      expect(second.root.textContent).not.toContain('Connecting');
    });

    it("keeps the new view on screen when the outgoing view unmounts afterwards on the SAME root — the router's mount-new-then-unmount-old order", async () => {
      // main.js's audience routes share one bareRoot, and router.js mounts the
      // new route before unmounting the old one. Clearing the whole root in
      // unmount() wiped the view that had just been mounted (projector ->
      // phone left a blank page on production once the channel bug was fixed).
      const client = reusingClient({ removeChannelOk: true });
      const root = document.createElement('div');
      const projector = await mountOn(client, root);
      const phone = await mountOn(client, root);
      const phoneContainer = root.querySelector('.viewer-shell');

      projector.unmount();

      // The SAME node the phone view mounted, and nothing else — both views
      // render identical body text, so text alone can't say which survived.
      expect(root.children).toHaveLength(1);
      expect(root.querySelector('.viewer-shell')).toBe(phoneContainer);
      expect(root.textContent).toContain('BODY {"a":1}');
      phone.unmount();
      expect(root.innerHTML).toBe('');
    });

    it('leaves a splash screen mounted after it untouched when the outgoing view unmounts', async () => {
      const client = reusingClient({ removeChannelOk: true });
      const root = document.createElement('div');
      const projector = await mountOn(client, root);
      // What main.js's splash route does on mount: clear the shared root and
      // paint its own DOM (a stand-in node — splashScreen has its own tests).
      root.innerHTML = '';
      const splash = document.createElement('div');
      splash.className = 'splash-content';
      root.appendChild(splash);

      projector.unmount();

      expect(root.children).toHaveLength(1);
      expect(root.querySelector('.splash-content')).toBe(splash);
    });

    it('lets two views live at once, each getting its own live updates', async () => {
      const client = reusingClient({ removeChannelOk: true });
      const projector = await mountOn(client);
      const phone = await mountOn(client);
      expect(client.registered.size).toBe(2);

      client.state.payload = { a: 2 };
      for (const chan of client.registered.values()) chan.onChange();
      await settle();

      expect(projector.root.textContent).toContain('BODY {"a":2}');
      expect(phone.root.textContent).toContain('BODY {"a":2}');
    });

    it('keeps a channel that failed to deregister inert — no reads, no writes to its unmounted root', async () => {
      const client = reusingClient({ removeChannelOk: false });
      const first = await mountOn(client);
      const [leaked] = [...client.registered.values()];
      first.unmount();
      await settle();
      const readsBefore = client.state.reads;

      client.state.payload = { a: 3 };
      leaked.onChange();
      await settle();

      expect(client.state.reads).toBe(readsBefore);
      expect(first.root.innerHTML).toBe('');
    });

    it('does not leave an unhandled rejection when removeChannel rejects on unmount', async () => {
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const client = reusingClient({ removeChannelOk: true });
        client.removeChannel = () => Promise.reject(new Error('socket gone'));
        const { unmount } = await mountOn(client);
        expect(() => unmount()).not.toThrow();
        await settle();
        expect(errSpy).toHaveBeenCalledWith(
          'viewer-shell: failed to remove the realtime channel',
          expect.any(Error),
        );
      } finally {
        errSpy.mockRestore();
      }
    });
  });

  it('never writes to root again once its own signal is aborted mid-load — the router-navigation-race guard', async () => {
    // Models a real bug found in review (ROADMAP.md's "A real DOM-write
    // race between the router..."): this shell's own INITIAL refresh() is
    // still in flight — awaited INSIDE mountViewerShell, before it ever
    // returns a handle the router could call unmount() on — when the
    // router (in production) decides a newer navigation has superseded it
    // and aborts this mount's signal. The pre-existing `mounted` flag
    // alone does NOT catch this: it's set true BEFORE this very await, so
    // it only guards a callback firing after a LATER, legitimate
    // unmount() — not this still-in-flight first load.
    let resolveSession;
    const client = {
      from(table) {
        if (table !== 'live_sessions') {
          return {
            select: () => ({
              eq: () => ({
                order: () => ({
                  limit: () => ({
                    maybeSingle: () => Promise.resolve({ data: null, error: null }),
                  }),
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: () =>
                  new Promise((resolve) => {
                    resolveSession = () =>
                      resolve({ data: session({ payload: { a: 1 } }), error: null });
                  }),
              }),
            }),
          }),
        };
      },
      channel: () => ({
        on: () => ({ subscribe: () => ({}) }),
        subscribe: () => ({}),
      }),
      removeChannel: () => {},
    };
    const controller = new AbortController();
    const root = document.createElement('div');
    document.body.appendChild(root);

    const mountPromise = mountViewerShell(root, {
      orgId: 'org1',
      renderBody: (container) => {
        container.textContent = 'STANDINGS HERE';
      },
      showChrome: false,
      client,
      signal: controller.signal,
    });

    await vi.waitFor(() => expect(resolveSession).toBeDefined());
    // The synchronous 'connecting' paint is unguarded and safe — nothing
    // aborts a call before its own first await.
    expect(root.textContent).not.toContain('STANDINGS HERE');

    controller.abort();
    resolveSession();
    await mountPromise;

    // refresh()'s post-await continuation must have bailed out entirely —
    // still showing 'connecting', never the resolved session's real body.
    expect(root.textContent).not.toContain('STANDINGS HERE');
  });

  it('a change event that arrives after unmount does not throw or repaint a stale root', async () => {
    const root = document.createElement('div');
    const client = fakeClient([]);
    const { unmount } = await mountViewerShell(root, {
      orgId: 'org1',
      renderBody: vi.fn(),
      showChrome: false,
      client,
    });
    unmount();
    root.textContent = 'untouched';
    client._triggerChange();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(root.textContent).toBe('untouched');
  });
});

describe('mountViewerShell: onEventChange', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const mount = (client, onEventChange) =>
    mountViewerShell(document.createElement('div'), {
      orgId: 'org1',
      renderBody: vi.fn(),
      onEventChange,
      showChrome: false,
      client,
    });

  it('is told the live session event id on the first render and again only when it changes', async () => {
    const onEventChange = vi.fn();
    const client = fakeClient([session({ event_id: 'ev1', payload: { standings: [1] } })]);
    await mount(client, onEventChange);
    expect(onEventChange.mock.calls).toEqual([[null], ['ev1']]);
    client._triggerChange();
    await settle();
    expect(onEventChange).toHaveBeenCalledTimes(2); // the same event: not told again
    client.db.live_sessions[0].event_id = 'ev2';
    client._triggerChange();
    await settle();
    expect(onEventChange.mock.calls.at(-1)).toEqual(['ev2']);
  });

  it('is told null again when the live session goes away', async () => {
    const onEventChange = vi.fn();
    const client = fakeClient([session({ event_id: 'ev1', payload: { standings: [1] } })]);
    await mount(client, onEventChange);
    client.db.live_sessions.length = 0;
    client._triggerChange();
    await settle();
    expect(onEventChange.mock.calls.at(-1)).toEqual([null]);
    expect(onEventChange.mock.calls).toEqual([[null], ['ev1'], [null]]);
  });

  it('is told null when there is no live session', async () => {
    const onEventChange = vi.fn();
    await mount(fakeClient([]), onEventChange);
    expect(onEventChange.mock.calls).toEqual([[null]]);
  });

  it('never lets a callback that throws break the screen', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const root = document.createElement('div');
    await mountViewerShell(root, {
      orgId: 'org1',
      renderBody: (body) => {
        body.textContent = 'standings';
      },
      onEventChange: () => {
        throw new Error('boom');
      },
      showChrome: false,
      client: fakeClient([session({ event_id: 'ev1', payload: { standings: [1] } })]),
    });
    expect(root.textContent).toContain('standings');
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});

describe('mountViewerShell: onNoContent', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const mount = (client, onNoContent, extra = {}) =>
    mountViewerShell(document.createElement('div'), {
      orgId: 'org1',
      renderBody: vi.fn(),
      onNoContent,
      showChrome: false,
      client,
      ...extra,
    });

  it('is told "noEvent" when the org has no event at all', async () => {
    const onNoContent = vi.fn();
    await mount(fakeClient([], { events: [] }), onNoContent);
    expect(onNoContent).toHaveBeenCalledWith('noEvent');
  });

  it('is told "notStarted" when there is an event but no active session', async () => {
    const onNoContent = vi.fn();
    await mount(fakeClient([]), onNoContent);
    expect(onNoContent).toHaveBeenCalledWith('notStarted');
  });

  it('is NOT called for "pending": a row with nothing to show yet may fill in, and a different event shows in the eventId', async () => {
    const onNoContent = vi.fn();
    await mount(fakeClient([session({ payload: {} })]), onNoContent);
    expect(onNoContent).not.toHaveBeenCalled();
  });

  it('is not called when a live session turns pending and live again (one session, a blip in its content)', async () => {
    const onNoContent = vi.fn();
    const client = fakeClient([session({ payload: { standings: [1] } })]);
    await mount(client, onNoContent);
    client.db.live_sessions[0].payload = {};
    client._triggerChange();
    await settle();
    client.db.live_sessions[0].payload = { standings: [1] };
    client._triggerChange();
    await settle();
    expect(onNoContent).not.toHaveBeenCalled();
  });

  it('is not called while the session has live content', async () => {
    const onNoContent = vi.fn();
    await mount(fakeClient([session({ payload: { standings: [1] } })]), onNoContent);
    expect(onNoContent).not.toHaveBeenCalled();
  });

  it('is not called while still connecting (nothing has been built yet)', async () => {
    const onNoContent = vi.fn();
    const client = fakeClient([session({ payload: { standings: [1] } })], { readDelayMs: 20 });
    const mounting = mount(client, onNoContent);
    expect(onNoContent).not.toHaveBeenCalled();
    await mounting;
    expect(onNoContent).not.toHaveBeenCalled();
  });

  it('is called when a live session goes away, so what was built for it can be released', async () => {
    const onNoContent = vi.fn();
    const client = fakeClient([session({ payload: { standings: [1] } })]);
    await mount(client, onNoContent);
    expect(onNoContent).not.toHaveBeenCalled();
    client.db.live_sessions.length = 0;
    client._triggerChange();
    await settle();
    expect(onNoContent).toHaveBeenCalledWith('notStarted');
  });

  it('is not called for a lost connection: the same session is still there and a blip must not forget it', async () => {
    const onNoContent = vi.fn();
    const client = fakeClient([session({ payload: { standings: [1] } })]);
    await mount(client, onNoContent);
    client._triggerStatus('CHANNEL_ERROR');
    await settle();
    expect(onNoContent).not.toHaveBeenCalled();
  });

  it('is called on every render while the session stays gone (it must be idempotent)', async () => {
    const onNoContent = vi.fn();
    const client = fakeClient([]);
    await mount(client, onNoContent);
    expect(onNoContent).toHaveBeenCalledTimes(1);
    client._triggerChange();
    await settle();
    client._triggerChange();
    await settle();
    expect(onNoContent).toHaveBeenCalledTimes(3);
  });

  it('is called once the connection is back when the session ended during the outage', async () => {
    const onNoContent = vi.fn();
    const client = fakeClient([session({ payload: { standings: [1] } })]);
    await mount(client, onNoContent);
    client._triggerStatus('CHANNEL_ERROR');
    await settle();
    expect(onNoContent).not.toHaveBeenCalled();
    client.db.live_sessions.length = 0;
    client._triggerStatus('SUBSCRIBED');
    await settle();
    expect(onNoContent).toHaveBeenCalledWith('notStarted');
  });

  it('a callback that throws is logged and does not break the shell or its refresh', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const root = document.createElement('div');
    const client = fakeClient([]);
    await expect(
      mountViewerShell(root, {
        orgId: 'org1',
        renderBody: vi.fn(),
        onNoContent: () => {
          throw new Error('release failed');
        },
        showChrome: false,
        client,
      }),
    ).resolves.toBeDefined();
    expect(root.textContent).toContain('Waiting for the organiser');
    expect(error).toHaveBeenCalledWith('viewer-shell: onNoContent failed', expect.any(Error));
    error.mockRestore();
  });

  it('is optional: a shell mounted without it still shows the holding state', async () => {
    const root = document.createElement('div');
    await mountViewerShell(root, {
      orgId: 'org1',
      renderBody: vi.fn(),
      showChrome: false,
      client: fakeClient([]),
    });
    expect(root.textContent).toContain('Waiting for the organiser');
  });
});

// jsdom does no layout; this pins the CSS half of D9's "unmistakable on a long phone page" from the source text.
describe('viewer-shell.css: the TEST banner stays in view while a long page scrolls', () => {
  let blocks;
  beforeAll(async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const css = fs
      .readFileSync(path.join(dir, 'viewer-shell.css'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    blocks = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
      selector: selector.trim().replace(/\s+/g, ' '),
      body,
    }));
  });

  it('makes the banner host sticky at the top, only while it has a banner in it', () => {
    const rule = blocks.filter((b) => b.selector === '.viewer-banner-host:not(:empty)');
    expect(rule).toHaveLength(1);
    expect(rule[0].body).toMatch(/position:\s*sticky/);
    expect(rule[0].body).toMatch(/top:\s*0/);
    expect(rule[0].body).toMatch(/z-index:\s*\d+/);
  });

  it('does not reserve anything for a real event (the host is only styled while it is not empty)', () => {
    const bare = blocks.filter((b) => b.selector === '.viewer-banner-host');
    expect(bare.every((b) => !/position:\s*sticky|padding/.test(b.body))).toBe(true);
  });
});

describe('the event check goes through public_event_summary (T-TEN.D2)', () => {
  const mountFor = async (client, orgId = 'org1') => {
    const root = document.createElement('div');
    await mountViewerShell(root, { orgId, renderBody: vi.fn(), showChrome: false, client });
    return root;
  };

  it('asks about the organisation the surface was opened for, and nothing else', async () => {
    const client = fakeClient([], { events: [{ id: 'ev1', org_id: 'org1' }] });
    await mountFor(client);
    expect(client.asked).toEqual([{ p_org_id: 'org1' }]);
  });

  it("an event of ANOTHER organisation does not count: this one has none ('No event scheduled')", async () => {
    const client = fakeClient([], { events: [{ id: 'ev9', org_id: 'org2' }] });
    const root = await mountFor(client, 'org1');
    expect(root.textContent).toContain('No event scheduled');
    const other = await mountFor(client, 'org2');
    expect(other.textContent).toContain('Waiting for the organiser');
  });

  it('works with the four columns the function returns, and no more (no org_id, no created_at)', async () => {
    const client = fakeClient([], { events: [{ id: 'ev1', org_id: 'org1', name: 'October Cup' }] });
    const root = await mountFor(client);
    expect(root.textContent).toContain('Waiting for the organiser');
  });

  it('an error in asking is logged and a later refresh that works then shows the event', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const client = fakeClient([], { events: [{ id: 'ev1', org_id: 'org1' }] });
    client._failNextEventsRead();
    const root = await mountFor(client);
    expect(root.textContent).toContain('No event scheduled');
    expect(logged).toHaveBeenCalledWith(
      'viewer-shell: failed to check for an existing event',
      expect.anything(),
    );
    client._triggerChange();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(root.textContent).toContain('Waiting for the organiser');
    logged.mockRestore();
  });
});

describe('mountViewerShell: rank motion and the loading placeholder', () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('draws the board placeholder while connecting, and never in a live, pending or no-event state', async () => {
    const client = fakeClient([session({ payload: { rows: ['A'] } })]);
    client._setReadDelay(20);
    const root = document.createElement('div');
    const mounted = mountViewerShell(root, {
      orgId: 'org1',
      renderBody: vi.fn(),
      hasContent: () => true,
      showChrome: false,
      client,
    });
    expect(root.querySelector('[data-skeleton="board"]')).not.toBeNull();
    expect(root.textContent).toContain('Connecting');
    await mounted;
    expect(root.querySelector('[data-skeleton="board"]')).toBeNull();

    for (const rows of [[session({ payload: {} })], []]) {
      const other = document.createElement('div');
      await mountViewerShell(other, {
        orgId: 'org1',
        renderBody: vi.fn(),
        showChrome: false,
        client: fakeClient(rows),
      });
      expect(other.querySelector('[data-skeleton="board"]')).toBeNull();
    }
  });

  it('slides a keyed row to its new place when a later payload reorders the body', async () => {
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function () {
        return { top: Array.from(this.parentNode?.children ?? []).indexOf(this) * 40 };
      });
    try {
      const renderBody = (container, payload) => {
        for (const name of payload.names) {
          const row = document.createElement('div');
          row.setAttribute('data-rank-key', name);
          container.append(row);
        }
      };
      const client = fakeClient([session({ payload: { names: ['A', 'B'] } })]);
      const root = document.createElement('div');
      await mountViewerShell(root, {
        orgId: 'org1',
        renderBody,
        hasContent: () => true,
        showChrome: false,
        client,
      });
      expect(root.querySelector('.rank-slide')).toBeNull();
      client.db.live_sessions[0].payload = { names: ['B', 'A'] };
      client._triggerChange();
      await tick();
      expect(root.querySelectorAll('.rank-slide')).toHaveLength(2);
    } finally {
      rect.mockRestore();
    }
  });
});

describe('mountViewerShell freshness (core/freshness.js)', () => {
  afterEach(() => vi.useRealTimers());

  async function mountLive(overrides = {}, { showChrome = false } = {}) {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-24T14:30:00'));
    const root = document.createElement('div');
    const renderBody = vi.fn((container) => {
      container.textContent = 'STANDINGS';
    });
    const client = fakeClient([session({ snapshot_at: '2026-11-24T14:25:00', ...overrides })]);
    const handle = await mountViewerShell(root, { orgId: 'org1', renderBody, showChrome, client });
    return { root, renderBody, client, handle };
  }
  const bar = (root) => root.querySelector('.viewer-freshness');

  it('shows a quiet "Updated HH:MM" while fresh, with no alert role', async () => {
    const { root } = await mountLive();
    expect(bar(root).dataset.kind).toBe('fresh');
    expect(bar(root).textContent).toBe('Updated 14:30');
    expect(bar(root).getAttribute('role')).toBeNull();
    expect(root.querySelector('.viewer-shell').dataset.freshness).toBe('fresh');
  });

  it('shows nothing until results are on screen (holding cards carry their own words)', async () => {
    const root = document.createElement('div');
    await mountViewerShell(root, {
      orgId: 'org1',
      renderBody: vi.fn(),
      showChrome: false,
      client: fakeClient([]),
    });
    expect(bar(root)).toBeNull();
    expect(root.querySelector('.viewer-shell').dataset.freshness).toBe('hidden');
  });

  it('on a channel drop, says when the results on screen are from (the snapshot time, not now)', async () => {
    const { root, client } = await mountLive();
    vi.setSystemTime(new Date('2026-11-24T14:40:00'));
    client._triggerStatus('CLOSED');
    expect(bar(root).dataset.kind).toBe('lost');
    expect(bar(root).textContent).toBe('Connection lost — showing results from 14:25');
    expect(root.querySelector('.viewer-shell').dataset.freshness).toBe('lost');
    expect(root.textContent).toContain('STANDINGS');
  });

  it('goes stale with no error at all: failed heartbeats only count against the clock', async () => {
    const { root, client } = await mountLive();
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    client._failNextRead();
    await vi.advanceTimersByTimeAsync(30_000); // one failed beat: not yet lost
    expect(bar(root).dataset.kind).toBe('fresh');
    client._failNextRead();
    await vi.advanceTimersByTimeAsync(30_000);
    client._failNextRead();
    await vi.advanceTimersByTimeAsync(40_000); // 100 s since the last good read
    expect(bar(root).dataset.kind).toBe('lost');
    quiet.mockRestore();
  });

  it('the heartbeat of an unchanged session moves the clock and redraws nothing else', async () => {
    const { root, renderBody } = await mountLive();
    await vi.advanceTimersByTimeAsync(31_000);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(renderBody).toHaveBeenCalledTimes(1);
    expect(bar(root).textContent).toBe('Updated 14:31');
  });

  it('a heartbeat that finds changed results does redraw them', async () => {
    const { client, renderBody } = await mountLive();
    client.db.live_sessions[0].payload = { standings: [2] };
    await vi.advanceTimersByTimeAsync(31_000);
    expect(renderBody).toHaveBeenCalledTimes(2);
  });

  it('recovers: the next good read brings back the quiet bar and redraws', async () => {
    const { root, client, renderBody } = await mountLive();
    client._triggerStatus('CHANNEL_ERROR');
    expect(bar(root).dataset.kind).toBe('lost');
    client._triggerStatus('SUBSCRIBED');
    await vi.advanceTimersByTimeAsync(10);
    expect(bar(root).dataset.kind).toBe('fresh');
    expect(renderBody).toHaveBeenCalledTimes(2);
  });

  it('announces the lost bar once, not on every tick while it stays lost', async () => {
    const { root, client } = await mountLive();
    client._triggerStatus('CHANNEL_ERROR');
    const first = bar(root);
    const mutations = [];
    const watcher = new MutationObserver((list) => mutations.push(...list));
    watcher.observe(first, { childList: true, subtree: true, characterData: true });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(bar(root)).toBe(first);
    // nothing inside the alert is rewritten while the words are unchanged, so it is not re-announced
    expect(watcher.takeRecords().concat(mutations)).toEqual([]);
    watcher.disconnect();
  });

  it('the phone chrome says Reconnecting on a lost connection while results stay', async () => {
    const { root, client } = await mountLive({}, { showChrome: true });
    expect(root.querySelector('.viewer-badge').textContent).toContain('Live');
    client._triggerStatus('CHANNEL_ERROR');
    expect(root.querySelector('.viewer-badge').textContent).toContain('Reconnecting');
    expect(root.textContent).toContain('STANDINGS');
  });

  it('silence alone (no channel error) turns the phone badge to Reconnecting too, after 90 s and not before', async () => {
    const { root, client } = await mountLive({}, { showChrome: true });
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    client._setReadDelay(1_000_000); // every heartbeat now hangs until its own timeout: no error ever reaches the channel
    await vi.advanceTimersByTimeAsync(60_000);
    expect(bar(root).dataset.kind).toBe('fresh');
    expect(root.querySelector('.viewer-badge').textContent).toContain('Live');
    await vi.advanceTimersByTimeAsync(35_000);
    expect(bar(root).dataset.kind).toBe('lost');
    expect(root.querySelector('.viewer-badge').textContent).toContain('Reconnecting');
    expect(root.querySelector('.viewer-shell').dataset.freshness).toBe('lost');
    quiet.mockRestore();
  });

  it('stops its timers on unmount', async () => {
    const { handle, renderBody } = await mountLive();
    handle.unmount();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(renderBody).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('the stylesheet retires the display Live marker while lost', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync('src/core/viewer-shell.css', 'utf8');
    expect(css).toMatch(/\[data-freshness='lost'\]\s+\.stage-band-live\s*\{\s*display:\s*none/);
  });
});
