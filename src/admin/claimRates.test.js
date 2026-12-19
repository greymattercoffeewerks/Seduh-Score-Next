import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  readClaimRates,
  ratePercent,
  summaryLine,
  mountClaimRates,
  CLAIMS_EMPTY,
  CLAIMS_READ_FAILED,
} from './claimRates.js';
import { flush } from './consoleHarness.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const ROWS = [
  { org_id: A, name: 'Alpha Roasters', claimed: 1, unclaimed: 3 },
  { org_id: B, name: 'Beta Guild', claimed: 5, unclaimed: 0 },
];

let panel;
let host;
function mount(answer) {
  const callAdmin = vi.fn(async () => answer);
  panel = mountClaimRates({ callAdmin });
  host = document.createElement('div');
  host.appendChild(panel.element);
  document.body.appendChild(host);
  return callAdmin;
}
afterEach(() => {
  panel?.unmount();
  host?.remove();
});

describe('readClaimRates', () => {
  it('accepts rows of an organisation and two whole counts, and refuses anything else whole', () => {
    expect(readClaimRates(ROWS)).toHaveLength(2);
    expect(readClaimRates([])).toEqual([]);
    expect(readClaimRates(null)).toBeNull();
    expect(readClaimRates([{ ...ROWS[0], org_id: 'x' }])).toBeNull();
    expect(readClaimRates([{ ...ROWS[0], claimed: -1 }])).toBeNull();
    expect(readClaimRates([{ ...ROWS[0], unclaimed: 1.5 }])).toBeNull();
    expect(readClaimRates([{ ...ROWS[0], name: null }])).toBeNull();
  });
  it('drops any field it does not name, so a person could never be drawn', () => {
    const [row] = readClaimRates([{ ...ROWS[0], phone: '+6731234567', person: 'Ana' }]);
    expect(Object.keys(row).sort()).toEqual(['claimed', 'name', 'orgId', 'unclaimed']);
  });
});

describe('the words', () => {
  it('rounds the rate to a whole percent and says nothing for nobody', () => {
    expect(ratePercent(1, 3)).toBe('25%');
    expect(ratePercent(5, 0)).toBe('100%');
    expect(ratePercent(0, 0)).toBe('');
  });
  it('sums across organisations and notes a person counts in each', () => {
    const line = summaryLine(readClaimRates(ROWS));
    expect(line).toContain('6 of 9 claimed (67%) across 2 organisations');
    expect(line).toContain('counted in each');
    expect(summaryLine([])).toBe(CLAIMS_EMPTY);
  });
});

describe('the section', () => {
  it('draws a table with the organisation linked, and numbers only', async () => {
    const callAdmin = mount({ data: ROWS, error: null });
    expect(await panel.load()).toBe('ok');
    await flush();
    expect(callAdmin).toHaveBeenCalledWith('admin_seduh_claim_rates', {});
    expect(host.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(host.querySelector(`a[href="#/orgs/${A}"]`).textContent).toBe('Alpha Roasters');
    expect(host.querySelector('table caption').textContent).toContain('Counts of people only');
    expect(host.querySelectorAll('th[scope="col"]')).toHaveLength(4);
  });
  it('says so, with no table, when nobody is linked', async () => {
    mount({ data: [], error: null });
    await panel.load();
    expect(host.textContent).toContain(CLAIMS_EMPTY);
    expect(host.querySelector('table')).toBeNull();
  });
  it('words a failure in its own section and draws nothing half-way', async () => {
    mount({ data: [{ org_id: 'x' }], error: null });
    expect(await panel.load()).toBe('failed');
    expect(host.textContent).toContain(CLAIMS_READ_FAILED);
    expect(host.querySelector('table')).toBeNull();
  });
  it('draws nothing for a gate refusal and tells the caller', async () => {
    mount({ data: null, error: { hint: 'admin_mfa_required' } });
    expect(await panel.load()).toBe('gate');
    expect(host.querySelector('[data-tone="error"], .form-field-error')).toBeNull();
  });
});
