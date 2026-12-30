import { describe, it, expect, vi } from 'vitest';
import { createLiveStore } from './liveStore.js';

const mem = () => {
  const m = new Map();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => m.set(k, v),
    removeItem: (k) => m.delete(k),
  };
};
const proj = {
  name: 'Night',
  phase: 'tasting',
  scale: 'reaction',
  askBuy: false,
  pace: 'guided',
  mode: 'blind',
  current: 0,
  guestCount: 1,
  guestLimit: 20,
  nicknames: ['A'],
  samples: ['A', 'B'],
  locked: { A: 0, B: 0 },
  info: {},
  results: null,
};
const guest = {
  name: 'Night',
  phase: 'tasting',
  scale: 'reaction',
  askBuy: false,
  pace: 'guided',
  mode: 'blind',
  descriptors: [],
  current: 0,
  nickname: 'A',
  samples: ['A', 'B'],
  info: {},
  mine: {},
};
const fake = (over = {}) => ({
  projectorView: vi.fn(async () => ({ data: proj, error: null })),
  guestView: vi.fn(async () => ({ data: guest, error: null })),
  join: vi.fn(async () => ({ data: { token: 'tok', nickname: 'A' }, error: null })),
  answer: vi.fn(async () => ({ data: { ok: true }, error: null })),
  ...over,
});
const noTimers = { set: () => 0, clear: () => {} };

describe('createLiveStore', () => {
  it('has no guest view until the guest has joined, then keeps the token for the tab', async () => {
    const api = fake();
    const storage = mem();
    const s = createLiveStore({ api, code: 'ABCD2345', role: 'guest', storage, timers: noTimers });
    await s.join('A', false, '');
    expect(storage.getItem('seduh.sessions.guest.ABCD2345')).toBe('tok');
    expect(s.guestView()).toMatchObject({ nickname: 'A', phase: 'tasting' });
    const again = createLiveStore({
      api,
      code: 'ABCD2345',
      role: 'guest',
      storage,
      timers: noTimers,
    });
    again.start();
    await vi.waitFor(() => expect(again.guestView()).not.toBeNull());
    expect(api.join).toHaveBeenCalledTimes(1); // rescanning the code is the same guest, not a second seat
  });
  it('drops a token the database no longer knows', async () => {
    const storage = mem();
    storage.setItem('seduh.sessions.guest.ABCD2345', 'old');
    const api = fake({ guestView: vi.fn(async () => ({ data: null, error: 'not_found' })) });
    const s = createLiveStore({ api, code: 'ABCD2345', role: 'guest', storage, timers: noTimers });
    s.start();
    await vi.waitFor(() => expect(api.guestView).toHaveBeenCalled());
    await vi.waitFor(() => expect(storage.getItem('seduh.sessions.guest.ABCD2345')).toBeNull());
    expect(s.guestView()).toBeNull();
  });
  it('only redraws when the data changed', async () => {
    const s = createLiveStore({
      api: fake(),
      code: 'ABCD2345',
      role: 'projector',
      timers: noTimers,
    });
    const redraw = vi.fn();
    s.subscribe(redraw);
    s.start();
    await vi.waitFor(() => expect(redraw).toHaveBeenCalledTimes(1));
  });
  it('turns raw counts into ranked rows after the reveal, and carries the join refusal through', async () => {
    const revealed = {
      ...proj,
      phase: 'revealed',
      results: [
        {
          id: 'A',
          idx: 0,
          revealName: 'x',
          revealNote: '',
          info: [],
          n: 0,
          like: 0,
          neutral: 0,
          dislike: 0,
          tenSum: 0,
          buyYes: 0,
          buyMaybe: 0,
          buyNo: 0,
        },
        {
          id: 'B',
          idx: 1,
          revealName: 'y',
          revealNote: '',
          info: [],
          n: 1,
          like: 1,
          neutral: 0,
          dislike: 0,
          tenSum: 0,
          buyYes: 0,
          buyMaybe: 0,
          buyNo: 0,
        },
      ],
    };
    const api = fake({
      projectorView: vi.fn(async () => ({ data: revealed, error: null })),
      join: vi.fn(async () => ({ data: null, error: 'session_full' })),
    });
    const s = createLiveStore({ api, code: 'ABCD2345', role: 'projector', timers: noTimers });
    s.start();
    await vi.waitFor(() => expect(s.projectorView().results?.[0].id).toBe('B'));
    expect(await s.join('x', false, '')).toBe('session_full');
  });
});
