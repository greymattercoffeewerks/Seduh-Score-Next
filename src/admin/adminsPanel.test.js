import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  mountAdminsPanel,
  readAdmin,
  adminState,
  initials,
  READ_FAILED,
  NOTICE,
} from './adminsPanel.js';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const ADMINS = [
  {
    email: 'ops.lead@example.test',
    is_caller: true,
    factor_enrolled_at: '2026-10-17T02:00:00Z',
    login_active: true,
  },
  { email: 'second@example.test', is_caller: false, factor_enrolled_at: null, login_active: true },
  {
    email: 'gone@example.test',
    is_caller: false,
    factor_enrolled_at: '2026-10-20T02:00:00Z',
    login_active: false,
  },
];

let host;
let handle;
function mount(answer, session = null) {
  const callAdmin = vi.fn(async () => answer);
  const client = { auth: { getSession: async () => ({ data: { session } }) } };
  host = document.createElement('div');
  document.body.appendChild(host);
  handle = mountAdminsPanel(host, { callAdmin, client });
  return { callAdmin };
}
afterEach(() => {
  handle?.unmount();
  host?.remove();
  handle = host = undefined;
});

describe('the readers and words', () => {
  it('reads an admin and refuses anything else', () => {
    expect(readAdmin(ADMINS[0])).toEqual({
      email: 'ops.lead@example.test',
      isCaller: true,
      enrolled: '2026-10-17T02:00:00Z',
      active: true,
    });
    expect(readAdmin({ ...ADMINS[0], login_active: 'yes' })).toBeNull();
    expect(readAdmin({ ...ADMINS[0], factor_enrolled_at: 'not a date' })).toBeNull();
    expect(readAdmin(null)).toBeNull();
  });
  it('says the state, a disabled login first', () => {
    expect(adminState(readAdmin(ADMINS[0])).label).toBe('aal2 · active');
    expect(adminState(readAdmin(ADMINS[1])).label).toBe('No authenticator');
    expect(adminState(readAdmin(ADMINS[2])).label).toBe('Login disabled');
  });
  it('makes initials from the email name', () => {
    expect(initials('ops.lead@example.test')).toBe('OL');
    expect(initials('second@example.test')).toBe('SE');
  });
});

describe('the screen', () => {
  it('draws the head, the three admins with You on the caller, the four checks and the notice', async () => {
    const { callAdmin } = mount({ data: ADMINS, error: null });
    await flush();
    expect(callAdmin).toHaveBeenCalledWith('admin_list_admins', undefined);
    expect(host.querySelector('h1').textContent).toBe('Admins and access');
    expect(host.querySelector('.adm-eyebrow').textContent).toBe("The gate is the database's");
    const cards = [...host.querySelectorAll('li.adm-admin')];
    expect(cards).toHaveLength(3);
    expect(cards[0].textContent).toContain('You');
    expect(cards[1].textContent).not.toContain('You');
    expect(cards[0].textContent).toContain('Authenticator enrolled 2026-10-17');
    expect(cards[1].textContent).toContain('No authenticator');
    expect(cards[2].textContent).toContain('Login disabled');
    expect(host.querySelectorAll('li.adm-gate-check')).toHaveLength(4);
    expect(host.textContent).toContain(NOTICE);
    expect(host.querySelectorAll('button')).toHaveLength(0);
  });
  it('a wrong-shaped answer draws no admin and offers Retry', async () => {
    mount({ data: [{ email: 1 }], error: null });
    await flush();
    expect(host.querySelectorAll('li.adm-admin')).toHaveLength(0);
    expect(host.textContent).toContain(READ_FAILED);
    expect([...host.querySelectorAll('button')].some((b) => b.textContent === 'Retry')).toBe(true);
  });
  it('a gate refusal draws nothing of its own', async () => {
    mount({ data: null, error: { hint: 'admin_mfa_required' } });
    await flush();
    expect(host.textContent).toBe('');
  });
  it('without a TOTP time in the token the fourth check says Unknown', async () => {
    mount({ data: ADMINS, error: null }, { access_token: 'x.e30.y' });
    await flush();
    expect(host.querySelectorAll('li.adm-gate-check')[3].textContent).toContain('Unknown');
  });
});

describe('Retry', () => {
  it('after a successful Retry the keyboard lands on the first admin', async () => {
    let n = 0;
    const callAdmin = vi.fn(async () =>
      n++ === 0 ? { data: null, error: { hint: 'boom' } } : { data: ADMINS, error: null },
    );
    host = document.createElement('div');
    document.body.appendChild(host);
    handle = mountAdminsPanel(host, { callAdmin, client: null });
    await flush();
    const retry = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Retry');
    retry.focus();
    retry.click();
    await flush();
    expect(document.activeElement).toBe(host.querySelector('li.adm-admin'));
  });
});
