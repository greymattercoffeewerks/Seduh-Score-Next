// "My sessions": the list, the way back into a running session, the summary page and the downloads.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mountHost, parseHostRoute, stopHost } from './liveHost.js';
import { buildSheet } from './summaryPage.js';
import { summaryModel } from '../summary.js';

const ID = '11111111-2222-4333-8444-555555555555';
const ID2 = '99999999-2222-4333-8444-555555555555';
const org = { org_id: 'o1', name: 'Kopi Awak' };
const row = (o) => ({
  id: ID,
  name: 'Friday cupping',
  phase: 'ended',
  tier: 'community',
  isTest: false,
  createdAt: '2027-01-02T01:30:00Z',
  maxGuests: 20,
  guests: 6,
  samples: 3,
  ...o,
});
const res = (o) => ({
  n: 0,
  like: 0,
  neutral: 0,
  dislike: 0,
  tenSum: 0,
  buyYes: 0,
  buyMaybe: 0,
  buyNo: 0,
  ...o,
});
const hostView = (o = {}) => ({
  id: ID,
  name: 'Friday cupping',
  phase: 'ended',
  tier: 'community',
  scale: 'reaction',
  askBuy: false,
  pace: 'guided',
  mode: 'blind',
  isTest: false,
  createdAt: '2027-01-02T01:30:00Z',
  current: 2,
  maxGuests: 20,
  joinCode: 'ABCD2345',
  samples: [{ id: 'A' }, { id: 'B' }],
  guests: [{ nickname: 'Aisha', shareContact: true, contact: 'aisha@example.test' }],
  results: [
    res({ id: 'A', revealName: 'Guji', info: [{ label: 'Name', value: 'Guji' }], n: 1, like: 1 }),
    res({
      id: 'B',
      revealName: 'Huila',
      info: [{ label: 'Name', value: 'Huila' }],
      n: 1,
      dislike: 1,
    }),
  ],
  ...o,
});
const clientFor = ({ list = [], view = hostView(), listError = null } = {}) => ({
  auth: { getSession: async () => ({ data: { session: { user: { email: 'h@example.test' } } } }) },
  rpc: vi.fn(async (name) => {
    if (name === 'my_orgs') return { data: [org], error: null };
    if (name === 'tasting_my_sessions')
      return listError ? { data: null, error: listError } : { data: list, error: null };
    if (name === 'tasting_host_view') return { data: view, error: null };
    return { data: null, error: { hint: 'nope' } };
  }),
});
const mount = async (client, hash) => {
  location.hash = hash;
  const root = document.body.appendChild(document.createElement('div'));
  await mountHost(root, { client, storage: null });
  await vi.waitFor(() => expect(root.textContent).not.toMatch(/^Loading/));
  return root;
};
beforeEach(() => document.body.replaceChildren());
afterEach(() => {
  stopHost();
  location.hash = '';
  vi.useRealTimers();
});

describe('parseHostRoute', () => {
  it('reads the four places, and anything else is the list', () => {
    expect(parseHostRoute('#/host')).toEqual({ name: 'list' });
    expect(parseHostRoute('#/host/new')).toEqual({ name: 'new' });
    expect(parseHostRoute(`#/host/session/${ID}`)).toEqual({ name: 'session', id: ID });
    expect(parseHostRoute(`#/host/session/${ID}/summary`)).toEqual({ name: 'summary', id: ID });
    expect(parseHostRoute('#/host/session/not-an-id')).toEqual({ name: 'list' });
    expect(parseHostRoute('#/host/session/x"><script>')).toEqual({ name: 'list' });
    expect(parseHostRoute('')).toEqual({ name: 'list' });
  });
});

describe('the My sessions list', () => {
  it('asks for the host organisation only, and lists a running session first with a way back in', async () => {
    const client = clientFor({
      list: [row({ id: ID2, name: 'Tonight', phase: 'tasting' }), row({ name: 'Last week' })],
    });
    const root = await mount(client, '#/host');
    expect(client.rpc).toHaveBeenCalledWith('tasting_my_sessions', { p_org_id: 'o1' });
    expect(root.querySelector('h1').textContent).toBe('My sessions');
    const carry = [...root.querySelectorAll('a')].find((a) => a.textContent === 'Carry on');
    expect(carry.getAttribute('href')).toBe(`#/host/session/${ID2}`);
    expect(root.textContent).toMatch(/Not finished[\s\S]*Tonight[\s\S]*Finished[\s\S]*Last week/);
    expect(root.textContent).toMatch(/6 guests · 3 cups/);
    const sum = [...root.querySelectorAll('a')].filter(
      (a) => a.textContent === 'Summary and downloads',
    );
    expect(sum.map((a) => a.getAttribute('href'))).toEqual([`#/host/session/${ID}/summary`]); // not for the running one
  });
  it('marks a test session as a test', async () => {
    const root = await mount(clientFor({ list: [row({ isTest: true })] }), '#/host');
    expect(root.querySelector('.tag-test').textContent).toBe('Test');
  });
  it('an organisation with no sessions says so and offers to start one', async () => {
    const root = await mount(clientFor(), '#/host');
    expect(root.textContent).toMatch(/No sessions yet/);
    expect(root.querySelector('a[href="#/host/new"]')).not.toBeNull();
  });
  it('a failed load says so and offers a retry, never an empty list that looks like no sessions', async () => {
    const client = clientFor({ listError: { hint: 'not_found' } });
    const root = await mount(client, '#/host');
    expect(root.querySelector('[role="alert"]').textContent).toMatch(/Could not load/);
    expect(root.textContent).not.toMatch(/No sessions yet/);
    expect([...root.querySelectorAll('button')].some((b) => b.textContent === 'Try again')).toBe(
      true,
    );
  });
  it('a session name is text, never markup', async () => {
    const root = await mount(
      clientFor({ list: [row({ name: '<img src=x onerror=alert(1)>' })] }),
      '#/host',
    );
    expect(root.querySelector('img')).toBeNull();
    expect(root.textContent).toContain('<img src=x onerror=alert(1)>');
  });
});

describe('an ended session', () => {
  it('opens from the address, shows its results, links to the summary and stops polling', async () => {
    vi.useFakeTimers();
    const client = clientFor();
    location.hash = `#/host/session/${ID}`;
    const root = document.body.appendChild(document.createElement('div'));
    await mountHost(root, { client, storage: null });
    await vi.advanceTimersByTimeAsync(10);
    expect(root.textContent).toMatch(/Friday cupping/);
    expect(root.querySelector(`a[href="#/host/session/${ID}/summary"]`)).not.toBeNull();
    expect(root.querySelector('a[href="#/host"]')).not.toBeNull();
    expect(root.textContent).not.toMatch(/ABCD2345|Guests scan to join/); // nobody can join an ended session
    const calls = () => client.rpc.mock.calls.filter(([n]) => n === 'tasting_host_view').length;
    const before = calls();
    await vi.advanceTimersByTimeAsync(10000);
    expect(calls()).toBe(before);
  });
  it('a running session keeps polling and has no summary link', async () => {
    vi.useFakeTimers();
    const client = clientFor({ view: hostView({ phase: 'tasting', current: 0 }) });
    location.hash = `#/host/session/${ID}`;
    const root = document.body.appendChild(document.createElement('div'));
    await mountHost(root, { client, storage: null });
    await vi.advanceTimersByTimeAsync(10);
    expect(root.querySelector('a[href$="/summary"]')).toBeNull();
    const n = () => client.rpc.mock.calls.filter(([x]) => x === 'tasting_host_view').length;
    const before = n();
    await vi.advanceTimersByTimeAsync(6000);
    expect(n()).toBeGreaterThan(before);
  });
  it('another organisation\'s session id is "not found", with the way back to the list', async () => {
    const client = clientFor();
    const base = client.rpc.getMockImplementation();
    client.rpc.mockImplementation(async (n, a) =>
      n === 'tasting_host_view' ? { data: null, error: { hint: 'not_found' } } : base(n, a),
    );
    const root = await mount(client, `#/host/session/${ID}`);
    expect(root.textContent).toMatch(/was not found for your organisation/);
    expect(root.querySelector('a[href="#/host"]')).not.toBeNull();
  });
});

describe('the summary page', () => {
  it('shows a one-page sheet without guest details, and the two downloads', async () => {
    const root = await mount(clientFor(), `#/host/session/${ID}/summary`);
    const sheet = root.querySelector('.summary-sheet');
    expect(sheet.textContent).toMatch(/Friday cupping/);
    expect(sheet.textContent).toMatch(/Run by Kopi Awak/);
    expect(sheet.textContent).toMatch(/Cup A · Guji/);
    expect(sheet.textContent).not.toMatch(/Aisha|aisha@example/); // the sheet is for sharing
    const names = [...root.querySelectorAll('button')].map((b) => b.textContent);
    expect(names).toEqual(['Print or save as PDF', 'Download spreadsheet (CSV)']);
    expect(root.querySelector('.no-print')).not.toBeNull();
    expect(sheet.closest('.no-print')).toBeNull(); // the sheet is what prints
  });
  it('the CSV download carries the shared contact and the file name says TEST for a test session', async () => {
    const saved = [];
    const create = vi.fn(() => 'blob:x');
    globalThis.URL.createObjectURL = create;
    globalThis.URL.revokeObjectURL = vi.fn();
    const orig = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      saved.push(this.download);
    };
    try {
      const root = await mount(
        clientFor({ view: hostView({ isTest: true }) }),
        `#/host/session/${ID}/summary`,
      );
      expect(root.querySelector('.sheet-test').textContent).toMatch(/Test session/);
      [...root.querySelectorAll('button')].find((b) => /spreadsheet/.test(b.textContent)).click();
      expect(saved[0]).toMatch(/^TEST-seduh-session-friday-cupping-2027-01-0\d\.csv$/);
      const blob = create.mock.calls[0][0];
      const text = await new Promise((ok) => {
        const fr = new FileReader();
        fr.onload = () => ok(fr.result);
        fr.readAsText(blob);
      });
      expect(text).toContain('Aisha,aisha@example.test');
    } finally {
      HTMLAnchorElement.prototype.click = orig;
    }
  });
  it('a session that is not revealed yet has no summary, only the way back', async () => {
    const root = await mount(
      clientFor({ view: hostView({ phase: 'tasting' }) }),
      `#/host/session/${ID}/summary`,
    );
    expect(root.querySelector('.summary-sheet')).toBeNull();
    expect(root.textContent).toMatch(/ready once the cups have been revealed/);
  });
  it('the sheet prints a name as text, never markup', () => {
    const m = summaryModel(
      hostView({
        name: '<b>x</b>',
        results: [res({ id: 'A', revealName: '<i>y</i>', info: [], n: 1, like: 1 })],
      }),
    );
    const sheet = buildSheet(m, '<u>org</u>');
    document.body.append(sheet);
    expect(sheet.querySelector('b, i, u')).toBeNull();
  });
});

describe('leaving the host page while a request is in flight', () => {
  it('a late poll answer does not paint over the page the host went to', async () => {
    vi.useFakeTimers();
    const client = clientFor({ view: hostView({ phase: 'tasting', current: 0 }) });
    location.hash = `#/host/session/${ID}`;
    const root = document.body.appendChild(document.createElement('div'));
    await mountHost(root, { client, storage: null });
    await vi.advanceTimersByTimeAsync(10);
    // the next poll is held; the host leaves; then the answer arrives
    let release;
    const base = client.rpc.getMockImplementation();
    client.rpc.mockImplementation((n, a) =>
      n === 'tasting_host_view'
        ? new Promise((ok) => {
            release = () =>
              ok({ data: hostView({ phase: 'tasting', current: 0, name: 'LATE' }), error: null });
          })
        : base(n, a),
    );
    await vi.advanceTimersByTimeAsync(3000);
    stopHost();
    root.replaceChildren(document.createTextNode('the next page'));
    release();
    await vi.advanceTimersByTimeAsync(10);
    expect(root.textContent).toBe('the next page');
  });
  it('a mount that was still loading draws nothing once another page took over', async () => {
    location.hash = '#/host';
    let release;
    const client = clientFor({ list: [row()] });
    client.auth.getSession = () =>
      new Promise((ok) => {
        release = () => ok({ data: { session: { user: {} } } });
      });
    const root = document.body.appendChild(document.createElement('div'));
    const mounting = mountHost(root, { client, storage: null });
    stopHost(); // the host pressed Back to another page
    root.replaceChildren(document.createTextNode('the guest page'));
    release();
    await mounting;
    expect(root.textContent).toBe('the guest page');
  });
});
