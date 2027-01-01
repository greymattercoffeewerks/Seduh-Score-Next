// The screens as the live store drives them: a poll redraws the screen, and what the guest was typing must survive it.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderGuest } from '../preview/guestScreen.js';
import { renderProjector } from '../preview/projectorScreen.js';
import { mountHost } from './liveHost.js';

const chrome = (o = {}) => ({
  name: 'Friday cupping',
  ownLook: false,
  guestLimit: 20,
  joined: 1,
  scale: 'reaction',
  subtitle: 'Tasting session',
  lobbyHint: '',
  footer: '',
  canSave: false,
  contactDefault: '',
  nickDefault: '',
  problem: null,
  joinUrl: 'https://example.test/sessions-live/#/join/ABCD2345',
  ...o,
});
const tastingView = {
  name: 'Friday cupping',
  phase: 'tasting',
  scale: 'reaction',
  askBuy: false,
  pace: 'guided',
  mode: 'blind',
  descriptors: ['Berries'],
  current: 0,
  nickname: 'Aisha',
  samples: ['A', 'B'],
  info: {},
  mine: {},
};
const store = (o = {}) => ({
  chrome: () => chrome(),
  guestView: () => tastingView,
  projectorView: () => ({}),
  saved: () => false,
  save() {},
  join: vi.fn(async () => null),
  answer: vi.fn(async () => null),
  ...o,
});

beforeEach(() => {
  document.body.replaceChildren();
});

describe('guest screen on live data', () => {
  it('keeps the nickname field focused and filled when the screen redraws', () => {
    const root = document.body.appendChild(document.createElement('div'));
    const s = store({ guestView: () => null });
    const ui = {};
    renderGuest(s, root, ui);
    const nick = root.querySelector('[data-field="nick"]');
    expect(nick.value).toBe(''); // live mode never prefills a made-up name
    nick.focus();
    nick.value = 'Bo';
    nick.dispatchEvent(new Event('input'));
    renderGuest(s, root, ui); // another guest joined: the poll redraws
    const after = root.querySelector('[data-field="nick"]');
    expect(document.activeElement).toBe(after);
    expect(after.value).toBe('Bo');
  });
  it('keeps a half-typed own word, focused, across a redraw', () => {
    const root = document.body.appendChild(document.createElement('div'));
    const s = store();
    const ui = {};
    renderGuest(s, root, ui);
    const own = root.querySelector('[data-field="own"]');
    own.focus();
    own.value = 'caram';
    own.dispatchEvent(new Event('input'));
    renderGuest(s, root, ui);
    const after = root.querySelector('[data-field="own"]');
    expect(document.activeElement).toBe(after);
    expect(after.value).toBe('caram');
  });
  it('says so when Lock fails (offline) and keeps the pick, instead of silently dropping it', async () => {
    const root = document.body.appendChild(document.createElement('div'));
    const s = store({ answer: vi.fn(async () => 'offline') });
    const ui = {};
    renderGuest(s, root, ui);
    [...root.querySelectorAll('button')].find((b) => b.textContent === 'Like it').click();
    [...root.querySelectorAll('button')].find((b) => /^Lock Cup A/.test(b.textContent)).click();
    await vi.waitFor(() => expect(root.querySelector('.error').textContent).toMatch(/not saved/i));
    expect(ui.draft.A.score).toBe('like'); // still there for the second tap
  });
  it('a wrong code shows the problem and no join form; no "Host tab" hint and no Seduh ID promise on the join screen', () => {
    const root = document.body.appendChild(document.createElement('div'));
    renderGuest(
      store({ chrome: () => chrome({ problem: 'not_found' }), guestView: () => null }),
      root,
      {},
    );
    expect(root.textContent).toMatch(/does not match a session/);
    expect(root.querySelector('[data-field="nick"]')).toBeNull();
    const root2 = document.body.appendChild(document.createElement('div'));
    renderGuest(store({ guestView: () => null }), root2, {});
    expect(root2.textContent).not.toMatch(/Seduh ID/);
    const lobby = document.body.appendChild(document.createElement('div'));
    renderGuest(store({ guestView: () => ({ ...tastingView, phase: 'lobby' }) }), lobby, {});
    expect(lobby.textContent).not.toMatch(/Host tab/);
  });
  it('a reveal line for a cup with no note has no stray separator', () => {
    const root = document.body.appendChild(document.createElement('div'));
    const view = {
      ...tastingView,
      phase: 'revealed',
      mine: { A: { score: 'like', tags: [], buy: null } },
      results: [
        {
          id: 'A',
          revealName: 'Guji',
          revealNote: '',
          info: [],
          n: 1,
          answered: true,
          percentLiked: 100,
        },
      ],
    };
    renderGuest(store({ guestView: () => view }), root, {});
    expect(root.textContent).not.toMatch(/·\s*\d+% of the room/);
    expect(root.textContent).toMatch(/100% of the room liked it/);
  });
});

describe('projector on live data', () => {
  const lobby = {
    phase: 'lobby',
    name: 'Friday cupping',
    guestCount: 1,
    guestLimit: 20,
    nicknames: ['A'],
    samples: ['A'],
    locked: {},
    info: {},
    current: -1,
    pace: 'guided',
  };
  it('shows a real QR block for the join address, not the sample placeholder', () => {
    const root = document.body.appendChild(document.createElement('div'));
    renderProjector(store({ projectorView: () => lobby }), root);
    expect(root.querySelector('.qr-block')).not.toBeNull();
    expect(root.textContent).toMatch(/sessions-live\/#\/join\/ABCD2345/);
    expect(root.textContent).not.toMatch(/QR \(sample\)/);
  });
  it('a wrong code says so instead of showing a normal lobby', () => {
    const root = document.body.appendChild(document.createElement('div'));
    renderProjector(
      store({ chrome: () => chrome({ problem: 'not_found' }), projectorView: () => lobby }),
      root,
    );
    expect(root.textContent).toMatch(/does not match a session/);
    expect(root.querySelector('.qr-block')).toBeNull();
  });
});

describe('host page', () => {
  const mem = () => {
    const m = new Map();
    return {
      getItem: (k) => m.get(k) ?? null,
      setItem: (k, v) => m.set(k, v),
      removeItem: (k) => m.delete(k),
    };
  };
  it('a dropped connection does not lose the running session', async () => {
    vi.useFakeTimers();
    const storage = mem();
    storage.setItem('seduh.sessions.host.last', 'sess-1');
    const view = {
      id: 'sess-1',
      name: 'Night',
      phase: 'tasting',
      scale: 'reaction',
      askBuy: false,
      pace: 'guided',
      mode: 'blind',
      current: 0,
      maxGuests: 20,
      joinCode: 'ABCD2345',
      samples: [{ id: 'A' }, { id: 'B' }],
      guests: [],
      results: [],
    };
    let down = false;
    const client = {
      auth: { getSession: async () => ({ data: { session: {} } }) },
      rpc: vi.fn(async (name) => {
        if (name === 'my_orgs') return { data: [{ org_id: 'o1', name: 'Org' }], error: null };
        if (down) throw new Error('network');
        return { data: view, error: null };
      }),
    };
    const root = document.body.appendChild(document.createElement('div'));
    await mountHost(root, { client, storage });
    await vi.advanceTimersByTimeAsync(10);
    expect(root.textContent).toMatch(/ABCD2345/);
    down = true;
    await vi.advanceTimersByTimeAsync(3000);
    expect(storage.getItem('seduh.sessions.host.last')).toBe('sess-1');
    expect(root.textContent).toMatch(/Connection problem/);
    expect(root.textContent).not.toMatch(/Start a new session/);
    down = false;
    await vi.advanceTimersByTimeAsync(3000);
    expect(root.textContent).not.toMatch(/Connection problem/);
    vi.useRealTimers();
  });
});

describe('the join code stays on the big screen for late guests', () => {
  const tasting = (o = {}) => ({
    phase: 'tasting',
    name: 'Friday cupping',
    guestCount: 3,
    guestLimit: 20,
    nicknames: [],
    samples: ['A', 'B'],
    locked: { A: 0, B: 0 },
    info: {},
    current: 0,
    pace: 'guided',
    ...o,
  });
  const draw = (view, c = {}) => {
    const root = document.body.appendChild(document.createElement('div'));
    renderProjector(store({ chrome: () => chrome(c), projectorView: () => view }), root);
    return root;
  };
  it('shows a corner code while tasting, with the join address', () => {
    const root = draw(tasting());
    expect(root.querySelector('.qr-corner .qr-block')).not.toBeNull();
    expect(root.textContent).toMatch(/Late\? Scan to join/);
  });
  it('hides it once the session is full, at the reveal, and in the sample preview', () => {
    expect(draw(tasting({ guestCount: 20 })).querySelector('.qr-corner')).toBeNull();
    expect(
      draw({ ...tasting(), phase: 'revealed', results: [] }).querySelector('.qr-corner'),
    ).toBeNull();
    expect(draw(tasting(), { joinUrl: null }).querySelector('.qr-corner')).toBeNull();
  });
});

describe('the waiting screen does not point a real guest at a Host tab', () => {
  const waiting = {
    phase: 'tasting',
    pace: 'guided',
    samples: ['A', 'B'],
    current: 0,
    mine: { A: { score: 'like' } },
    info: {},
    locked: {},
  };
  const draw = (lobbyHint) => {
    const root = document.body.appendChild(document.createElement('div'));
    renderGuest(store({ chrome: () => chrome({ lobbyHint }), guestView: () => waiting }), root, {});
    return root.textContent;
  };
  it('mentions the Host tab only in the sample preview', () => {
    expect(draw('Use the Host tab to start.')).toMatch(/Host tab/);
    expect(draw('')).not.toMatch(/Host tab/);
    expect(draw('')).toMatch(/Waiting for the host/);
  });
});

describe('a poll never rebuilds the join form', () => {
  it('keeps the very same box when only the guest count changes, and rebuilds (from ui) when asked', () => {
    let joined = 1;
    const root = document.body.appendChild(document.createElement('div'));
    const s = store({ chrome: () => chrome({ joined }), guestView: () => null });
    const ui = {};
    renderGuest(s, root, ui);
    const box = root.querySelector('[data-field="nick"]');
    box.value = 'Han';
    box.dispatchEvent(new Event('input'));
    joined = 5;
    renderGuest(s, root, ui);
    expect(root.querySelector('[data-field="nick"]')).toBe(box);
    expect(root.querySelectorAll('.seat.is-lit').length).toBeGreaterThan(0);
    renderGuest(s, root, ui, { force: true });
    expect(root.querySelector('[data-field="nick"]')).not.toBe(box);
    expect(root.querySelector('[data-field="nick"]').value).toBe('Han');
  });
});

describe('a host who is stuck can get out', () => {
  const mem = () => {
    const m = new Map();
    return {
      getItem: (k) => m.get(k) ?? null,
      setItem: (k, v) => m.set(k, v),
      removeItem: (k) => m.delete(k),
    };
  };
  const signedIn = (orgs) => {
    let session = { user: { email: 'test@example.com' } };
    return {
      auth: {
        getSession: async () => ({ data: { session } }),
        signOut: vi.fn(async () => {
          session = null;
          return { error: null };
        }),
      },
      rpc: vi.fn(async () => ({ data: orgs, error: null })),
    };
  };
  it('a login with no organisation sees who it is, a Sign out button and a way back', async () => {
    const client = signedIn([]);
    const root = document.body.appendChild(document.createElement('div'));
    const bar = document.body.appendChild(document.createElement('div'));
    await mountHost(root, { client, storage: mem(), bar });
    expect(root.textContent).toMatch(/does not belong to an organisation/);
    expect(bar.textContent).toMatch(/Signed in as test@example.com/);
    expect(bar.querySelector('a[href="/app/"]')).not.toBeNull();
    const out = [...bar.querySelectorAll('button')].find((b) => b.textContent === 'Sign out');
    out.click();
    await vi.waitFor(() => expect(client.auth.signOut).toHaveBeenCalled());
    // back at the login screen, with the strip reduced to the way back and no kept session for the next login
    await vi.waitFor(() => expect(root.querySelector('input[type="password"]')).not.toBeNull());
    expect(bar.textContent).toBe('Back to Seduh');
  });
  it('the login screen also has a way back to Seduh', async () => {
    const client = signedIn([]);
    client.auth.getSession = async () => ({ data: { session: null } });
    const root = document.body.appendChild(document.createElement('div'));
    const bar = document.body.appendChild(document.createElement('div'));
    await mountHost(root, { client, storage: mem(), bar });
    expect(bar.querySelector('a[href="/app/"]')).not.toBeNull();
    expect(bar.textContent).not.toMatch(/Sign out/);
  });
  it('a failed sign-out says so and keeps the button', async () => {
    const client = signedIn([]);
    client.auth.signOut = vi.fn(async () => ({ error: { message: 'x' } }));
    const root = document.body.appendChild(document.createElement('div'));
    const bar = document.body.appendChild(document.createElement('div'));
    await mountHost(root, { client, storage: mem(), bar });
    [...bar.querySelectorAll('button')].find((b) => b.textContent === 'Sign out').click();
    await vi.waitFor(() => expect(bar.textContent).toMatch(/Could not sign out/));
    expect([...bar.querySelectorAll('button')].some((b) => b.textContent === 'Sign out')).toBe(
      true,
    );
  });
});
