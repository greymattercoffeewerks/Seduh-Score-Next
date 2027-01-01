// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { mountAccountStrip } from './accountStrip.js';
import { SIGN_OUT_FAILED_MESSAGE } from './signOut.js';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function makeClient({ session = { user: { email: 'wrong@example.com' } }, signOut } = {}) {
  let listener;
  return {
    emit: (event, next) => listener(event, next),
    auth: {
      getSession: vi.fn(async () => ({ data: { session } })),
      onAuthStateChange: vi.fn((fn) => {
        listener = fn;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      }),
      signOut: vi.fn(signOut ?? (async () => ({ error: null }))),
    },
  };
}

describe('mountAccountStrip', () => {
  it('names the login and offers Sign out; signing out hides it and calls onSignedOut', async () => {
    const client = makeClient();
    const node = document.createElement('div');
    const onSignedOut = vi.fn();
    mountAccountStrip(node, { client, onSignedOut });
    await flush();
    expect(node.hidden).toBe(false);
    expect(node.textContent).toContain('Signed in as wrong@example.com');
    node.querySelector('button').click();
    await flush();
    expect(client.auth.signOut).toHaveBeenCalledTimes(1);
    expect(onSignedOut).toHaveBeenCalledTimes(1);
    expect(node.hidden).toBe(true);
  });

  it('stays hidden with no session, and appears when one starts', async () => {
    const client = makeClient({ session: null });
    const node = document.createElement('div');
    mountAccountStrip(node, { client });
    await flush();
    expect(node.hidden).toBe(true);
    client.emit('SIGNED_IN', { user: { email: 'a@b.co' } });
    expect(node.hidden).toBe(false);
  });

  it('a failed sign-out says so, keeps the button ready and does not claim to be signed out', async () => {
    const client = makeClient({ signOut: async () => ({ error: { message: 'offline' } }) });
    const node = document.createElement('div');
    const onSignedOut = vi.fn();
    mountAccountStrip(node, { client, onSignedOut });
    await flush();
    node.querySelector('button').click();
    await flush();
    expect(node.textContent).toContain(SIGN_OUT_FAILED_MESSAGE);
    expect(node.querySelector('button').disabled).toBe(false);
    expect(onSignedOut).not.toHaveBeenCalled();
  });

  it('a failed sign-out still shows its message when a token refresh re-renders meanwhile', async () => {
    let fail;
    const client = makeClient({
      signOut: () => new Promise((resolve) => (fail = () => resolve({ error: { message: 'x' } }))),
    });
    const node = document.createElement('div');
    mountAccountStrip(node, { client });
    await flush();
    node.querySelector('button').click();
    client.emit('TOKEN_REFRESHED', { user: { email: 'wrong@example.com' } });
    fail();
    await flush();
    expect(node.textContent).toContain(SIGN_OUT_FAILED_MESSAGE);
  });
});
