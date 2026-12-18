import { describe, it, expect, vi, afterEach } from 'vitest';
import { matchOrgs, isTypingTarget, mountSearch, seduhNumberOf } from './search.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';
const ORGS = [
  { org_id: A, name: 'Brunei Coffee Society', slug: 'bcs' },
  { org_id: B, name: 'Beans United', slug: 'brunei-beans' },
  { org_id: C, name: 'Other', slug: 'other' },
  { org_id: 'not-a-uuid', name: 'Brunei Ghost', slug: 'ghost' },
];
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('matchOrgs', () => {
  it('matches name or link name, name first, and skips a row without a real id', () => {
    expect(matchOrgs(ORGS, 'brunei').map((r) => r.id)).toEqual([A, B]);
    expect(matchOrgs(ORGS, 'OTHER').map((r) => r.id)).toEqual([C]);
  });
  it('finds nothing for an empty query or a list that is not a list', () => {
    expect(matchOrgs(ORGS, '  ')).toEqual([]);
    expect(matchOrgs(null, 'a')).toEqual([]);
  });
});

describe('seduhNumberOf', () => {
  it('takes digits only, as a whole number from 1', () => {
    expect(seduhNumberOf(' 42 ')).toBe(42);
    for (const bad of ['', '0', '-3', '4.2', '12a', '1234567890', 'SID42', null])
      expect(seduhNumberOf(bad)).toBeNull();
  });
});

describe('isTypingTarget', () => {
  it('is true for fields, false for everything else', () => {
    expect(isTypingTarget(document.createElement('input'))).toBe(true);
    expect(isTypingTarget(document.createElement('textarea'))).toBe(true);
    expect(isTypingTarget(document.createElement('button'))).toBe(false);
    expect(isTypingTarget(document.body)).toBe(false);
  });
});

describe('the search box', () => {
  let search;
  let root;
  function open(callAdmin) {
    root = document.createElement('div');
    document.body.appendChild(root);
    const navigate = vi.fn();
    search = mountSearch({ ctx: { callAdmin }, navigate });
    root.appendChild(search.node);
    return navigate;
  }
  const type = (value) => {
    search.input.value = value;
    search.input.dispatchEvent(new Event('input'));
  };
  const key = (k) =>
    search.input.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  afterEach(() => {
    search?.destroy();
    root?.remove();
  });

  it('asks for the organisations once, only on first use, and opens the chosen one', async () => {
    const callAdmin = vi.fn(async () => ({ data: ORGS }));
    const navigate = open(callAdmin);
    expect(callAdmin).not.toHaveBeenCalled();
    search.input.focus();
    type('brun');
    await flush();
    type('brune');
    await flush();
    expect(callAdmin).toHaveBeenCalledTimes(1);
    expect(search.node.querySelectorAll('[role=option]')).toHaveLength(2);
    key('ArrowDown');
    key('Enter');
    expect(navigate).toHaveBeenCalledWith(`#/orgs/${B}`);
    expect(search.input.value).toBe('');
  });

  it('never looks an email up as you type, only on Enter, and says what it found', async () => {
    const callAdmin = vi.fn(async (name) =>
      name === 'admin_list_orgs' ? { data: [] } : { data: [{ email: 'a@b.test', org_count: 2 }] },
    );
    open(callAdmin);
    type('a@b.test');
    await flush();
    expect(callAdmin.mock.calls.map((c) => c[0])).toEqual(['admin_list_orgs']);
    key('Enter');
    await flush();
    expect(callAdmin).toHaveBeenCalledWith('admin_find_user', { p_email: 'a@b.test' });
    expect(search.node.querySelector('[role=status]').textContent).toBe(
      'Account a@b.test: in 2 organisations.',
    );
  });

  it('looks a Seduh number up only on Enter, opens the person on a hit and says so on a miss', async () => {
    const P = '44444444-4444-4444-8444-444444444444';
    let hit = true;
    const callAdmin = vi.fn(async (name) =>
      name === 'admin_list_orgs' ? { data: [] } : { data: hit ? [{ identity_id: P }] : [] },
    );
    const navigate = open(callAdmin);
    type('1234');
    await flush();
    expect(callAdmin.mock.calls.map((c) => c[0])).toEqual(['admin_list_orgs']);
    expect(search.node.querySelector('[role=status]').textContent).toBe(
      'Press Enter to look up this Seduh number.',
    );
    key('Enter');
    await flush();
    expect(callAdmin).toHaveBeenCalledWith('admin_identity_find_number', { p_number: 1234 });
    expect(navigate).toHaveBeenCalledWith(`#/seduh-id/person/${P}`);
    hit = false;
    type('1234');
    await flush();
    key('Enter');
    await flush();
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(search.node.querySelector('[role=status]').textContent).toBe(
      'No open item for that Seduh number.',
    );
  });

  it('looks a number up on Enter even when an organisation name contains it, unless an arrow chose one', async () => {
    const P = '44444444-4444-4444-8444-444444444444';
    const callAdmin = vi.fn(async (name) =>
      name === 'admin_list_orgs'
        ? { data: [{ org_id: A, name: 'Cafe 7', slug: 'cafe7' }] }
        : { data: [{ identity_id: P }] },
    );
    const navigate = open(callAdmin);
    type('7');
    await flush();
    key('Enter');
    await flush();
    expect(navigate).toHaveBeenCalledWith(`#/seduh-id/person/${P}`);
    type('7');
    await flush();
    key('ArrowDown');
    key('Enter');
    expect(navigate).toHaveBeenLastCalledWith(`#/orgs/${A}`);
  });

  it('says so when the organisations cannot be loaded, and when nothing matches', async () => {
    open(async () => ({ error: { hint: 'x' } }));
    type('zzz');
    await flush();
    expect(search.node.querySelector('[role=status]').textContent).toMatch(/Could not load/);
    search.destroy();
    root.remove();
    open(async () => ({ data: ORGS }));
    type('zzz');
    await flush();
    expect(search.node.querySelector('[role=status]').textContent).toBe('No organisation matches.');
  });

  it('"/" focuses it unless a field has focus; Escape closes the list', async () => {
    open(async () => ({ data: ORGS }));
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }));
    expect(document.activeElement).toBe(search.input);
    search.input.blur();
    const other = document.createElement('input');
    root.appendChild(other);
    other.focus();
    other.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }));
    expect(document.activeElement).toBe(other);
    search.input.focus();
    type('brun');
    await flush();
    expect(search.input.getAttribute('aria-expanded')).toBe('true');
    key('Escape');
    expect(search.input.getAttribute('aria-expanded')).toBe('false');
  });
});
