// Open sign-up on the claim page (/id/claim/#join): the same steps as a claim, driven with a fake api and a fake Turnstile.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountClaimScreen } from './claimScreen.js';
import { describeClaimHint, isJoinFragment, isTerminalHint, readClaimToken } from './claimFlow.js';

function fakeApi(overrides = {}) {
  return {
    sendJoinCode: vi.fn(async () => ({ ok: true })),
    sendCode: vi.fn(),
    verifyCode: vi.fn(async () => ({ ok: true })),
    handleAvailability: vi.fn(async () => 'available'),
    join: vi.fn(async (handle) => ({ ok: true, handle, foundingNumber: 26 })),
    claim: vi.fn(),
    leave: vi.fn(async () => {}),
    ...overrides,
  };
}
// a Turnstile that solves itself as soon as it is rendered
function fakeTurnstile(value = 'solved-1') {
  return { render: vi.fn((_box, options) => options.callback(value)) };
}
const flush = async () => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
};
function mount(api, turnstile = fakeTurnstile()) {
  const root = document.createElement('div');
  document.body.append(root);
  mountClaimScreen(root, { api, token: null, mode: 'join', checkDelayMs: 0, turnstile });
  return { root, api, turnstile };
}
const type = (root, selector, value) => {
  const input = root.querySelector(selector);
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
};
const submit = async (root) => {
  root
    .querySelector('form')
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await flush();
};
const h1 = (root) => root.querySelector('h1').textContent;

async function toEmail(m) {
  m.root.querySelector('#claim-start').click();
  await flush();
}

beforeEach(() => vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'test-key'));
afterEach(() => {
  vi.unstubAllEnvs();
  document.body.replaceChildren();
});

describe('the join fragment', () => {
  it('is the word join and never a claim token', () => {
    expect(isJoinFragment('#join')).toBe(true);
    expect(isJoinFragment('join')).toBe(true);
    expect(isJoinFragment('#joined')).toBe(false);
    expect(isJoinFragment('')).toBe(false);
    expect(readClaimToken('#join')).toBeNull();
  });
  it('has words for every hint the join path can give, and the two closed ones end the flow', () => {
    for (const hint of [
      'join_closed',
      'join_full',
      'rate_limited',
      'turnstile_failed',
      'bad_name',
      'bad_country',
    ]) {
      expect(describeClaimHint(hint)).not.toBe(describeClaimHint('nonsense'));
    }
    expect(isTerminalHint('join_closed')).toBe(true);
    expect(isTerminalHint('join_full')).toBe(true);
    expect(isTerminalHint('rate_limited')).toBe(false);
  });
});

describe('open sign-up', () => {
  it('opens without a token, says it is for people with no roster entry and that self-reported results are labelled', () => {
    const { root } = mount(fakeApi());
    expect(h1(root)).toBe('Start your Seduh ID');
    expect(root.querySelector('main').textContent).toMatch(/Self-reported/);
    expect(root.querySelector('main').textContent).toMatch(/18 or over/);
  });

  it('keeps the send button off until the robot check is solved, and sends the email WITH its token', async () => {
    const api = fakeApi();
    const never = { render: vi.fn() };
    const m = mount(api, never);
    await toEmail(m);
    expect(m.root.querySelector('#claim-send').disabled).toBe(true);
    const solved = mount(fakeApi());
    await toEmail(solved);
    expect(solved.root.querySelector('#claim-send').disabled).toBe(false);
    type(solved.root, '#claim-email', 'Ali@Example.com');
    await submit(solved.root);
    expect(solved.api.sendJoinCode).toHaveBeenCalledWith('ali@example.com', 'solved-1');
    expect(solved.api.sendCode).not.toHaveBeenCalled();
    expect(h1(solved.root)).toBe('Enter your code');
  });

  it('asks for a fresh robot check to send another code (a token works once)', async () => {
    const m = mount(fakeApi());
    await toEmail(m);
    type(m.root, '#claim-email', 'ali@example.com');
    await submit(m.root);
    m.root.querySelector('#claim-resend').click();
    await flush();
    expect(h1(m.root)).toBe('Your email address');
    expect(m.turnstile.render).toHaveBeenCalledTimes(2);
  });

  it('ends on a closed door, with no form', async () => {
    const m = mount(
      fakeApi({ sendJoinCode: vi.fn(async () => ({ ok: false, hint: 'join_closed' })) }),
    );
    await toEmail(m);
    type(m.root, '#claim-email', 'ali@example.com');
    await submit(m.root);
    expect(h1(m.root)).toBe('Sign-up is not available');
    expect(m.root.querySelector('form')).toBeNull();
    expect(m.root.textContent).toMatch(/not open yet/);
  });

  it('after the code asks for name, country, handle and the 18+ box, then calls join (never claim)', async () => {
    const m = mount(fakeApi());
    await toEmail(m);
    type(m.root, '#claim-email', 'ali@example.com');
    await submit(m.root);
    type(m.root, '#claim-code', '123456');
    await submit(m.root);
    expect(h1(m.root)).toBe('About you');
    type(m.root, '#claim-name', '  Ali Rahman ');
    type(m.root, '#claim-handle', 'ali-rahman');
    await submit(m.root);
    expect(m.api.join).not.toHaveBeenCalled();
    expect(m.root.querySelector('#claim-form-status').textContent).toMatch(/18 or over/);
    m.root.querySelector('#claim-adult').checked = true;
    await submit(m.root);
    expect(m.api.join).toHaveBeenCalledWith('ali-rahman', 'Ali Rahman', 'BN', true);
    expect(m.api.claim).not.toHaveBeenCalled();
    expect(m.api.leave).toHaveBeenCalled();
    expect(h1(m.root)).toBe('Seduh ID #0026');
    expect(m.root.querySelector('#claim-see-page').getAttribute('href')).toBe('/id/me/');
  });

  it('refuses an empty name before any call', async () => {
    const m = mount(fakeApi());
    await toEmail(m);
    type(m.root, '#claim-email', 'ali@example.com');
    await submit(m.root);
    type(m.root, '#claim-code', '123456');
    await submit(m.root);
    type(m.root, '#claim-handle', 'ali-rahman');
    m.root.querySelector('#claim-adult').checked = true;
    await submit(m.root);
    expect(m.api.join).not.toHaveBeenCalled();
    expect(m.root.querySelector('#claim-form-status').textContent).toBe(
      describeClaimHint('bad_name'),
    );
  });

  it('asks for the first empty field, not the handle, and drops the error once something changes', async () => {
    const m = mount(fakeApi());
    await toEmail(m);
    type(m.root, '#claim-email', 'ali@example.com');
    await submit(m.root);
    type(m.root, '#claim-code', '123456');
    await submit(m.root);
    const status = () => m.root.querySelector('#claim-form-status').textContent;
    await submit(m.root);
    expect(status()).toBe(describeClaimHint('bad_name'));
    type(m.root, '#claim-name', 'Ali');
    expect(status()).toBe('');
    await submit(m.root);
    expect(status()).toBe('Choose a handle.');
    const handle = m.root.querySelector('#claim-handle');
    expect(handle.getAttribute('aria-invalid')).toBe('true');
    // another field changing does not take the handle's error away
    type(m.root, '#claim-name', 'Ali R');
    expect(status()).toBe('Choose a handle.');
    expect(handle.getAttribute('aria-invalid')).toBe('true');
    type(m.root, '#claim-handle', 'ali');
    expect(status()).toBe('');
    expect(handle.hasAttribute('aria-invalid')).toBe(false);
    expect(m.api.join).not.toHaveBeenCalled();
  });

  it('keeps the may-already-exist warning when the person then edits a field', async () => {
    const api = fakeApi();
    api.join = vi.fn(async () => ({ ok: false, hint: 'timeout' }));
    const m = mount(api);
    await toEmail(m);
    type(m.root, '#claim-email', 'ali@example.com');
    await submit(m.root);
    type(m.root, '#claim-code', '123456');
    await submit(m.root);
    type(m.root, '#claim-name', 'Ali');
    type(m.root, '#claim-handle', 'ali');
    m.root.querySelector('#claim-adult').checked = true;
    await submit(m.root);
    type(m.root, '#claim-name', 'Ali R');
    type(m.root, '#claim-handle', 'ali-r');
    expect(m.root.querySelector('#claim-form-status').textContent).toMatch(/may already have been/);
  });

  it('says so in words when the robot check errors, and takes it back when it then passes', async () => {
    let options;
    const m = mount(fakeApi(), { render: vi.fn((box, o) => (options = o)) });
    await toEmail(m);
    const status = () => m.root.querySelector('#claim-email-status').textContent;
    const send = () => m.root.querySelector('#claim-send').disabled;
    options['error-callback']();
    expect(status()).toMatch(/robot check did not work/);
    expect(send()).toBe(true);
    options.callback('t');
    expect(status()).toBe('');
    expect(send()).toBe(false);
  });
});
