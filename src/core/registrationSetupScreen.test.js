// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { fakeClient, flush } from './registrationTestKit.js';
import {
  mountRegistrationSetupScreen,
  toSavePayload,
  fromRow,
  DEFAULT_SETTINGS,
} from './registrationSetupScreen.js';

const ok = { ...DEFAULT_SETTINGS, isOpen: true, placeLimit: '24', closesAt: '2027-01-31T23:59' };

describe('toSavePayload', () => {
  it('turns the form into what the database wants', () => {
    const p = toSavePayload({
      ...ok,
      feeMode: 'deadline',
      feeDeadlineHours: '48',
      autoRelease: true,
      feeNote: ' BND 120 ',
    });
    expect(p).toMatchObject({
      isOpen: true,
      placeLimit: 24,
      feeMode: 'deadline',
      feeDeadlineHours: 48,
      autoRelease: true,
      feeNote: 'BND 120',
      refPrefix: 'SS',
    });
    expect(typeof p.closesAt).toBe('string');
  });
  it('auto-release and the deadline only mean something with the deadline rule', () => {
    const p = toSavePayload({ ...ok, feeMode: 'open', autoRelease: true });
    expect(p).toMatchObject({ feeDeadlineHours: null, autoRelease: false });
  });
  it('refuses a bad deadline, prefix or place limit and names the box', () => {
    expect(toSavePayload({ ...ok, feeMode: 'deadline', feeDeadlineHours: '0' }).field).toBe(
      'feeDeadlineHours',
    );
    expect(toSavePayload({ ...ok, refPrefix: 'x' }).field).toBe('refPrefix');
    expect(toSavePayload({ ...ok, placeLimit: '0' }).field).toBe('placeLimit');
    expect(toSavePayload({ ...ok, placeLimit: '' }).placeLimit).toBeNull();
  });
  it('reads a stored row back into the form', () => {
    expect(
      fromRow({
        is_open: true,
        place_limit: 20,
        closes_at: null,
        fee_mode: 'deadline',
        fee_deadline_hours: 24,
        fee_note: null,
        ref_prefix: 'BSRC',
        auto_release: true,
      }),
    ).toMatchObject({
      placeLimit: '20',
      feeDeadlineHours: '24',
      refPrefix: 'BSRC',
      autoRelease: true,
    });
    expect(fromRow(null)).toEqual(DEFAULT_SETTINGS);
  });
});

describe('setup screen', () => {
  const event = { id: 'e1', org_id: 'o1', name: 'BTC Brunei 2027', format: 'btc' };
  const make = (format = 'btc', extraEvent = {}) => {
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    const client = fakeClient({
      tables: {
        events: { data: { ...event, format, ...extraEvent }, error: null },
        registration_settings: { data: null, error: null },
      },
    });
    return {
      root,
      client,
      p: mountRegistrationSetupScreen(root, {
        eventId: 'e1',
        orgSlug: 'bba',
        client,
        takesRegistrations: (f) => f !== 'liga',
      }),
    };
  };
  it('shows the TEST strip on a test event and not on a real one (is_test renders unmistakably)', async () => {
    const test = make('btc', { is_test: true });
    await test.p;
    expect(test.root.querySelector('.is-test-banner')).not.toBeNull();
    const real = make('btc', { is_test: false });
    await real.p;
    expect(real.root.querySelector('.is-test-banner')).toBeNull();
  });
  it('saves the form through save_registration_settings', async () => {
    const { root, client, p } = make();
    await p;
    root.querySelector('#regs-open').click();
    root.querySelector('#regs-fee-deadline').click();
    root.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    await flush();
    expect(client.rpc).toHaveBeenCalledWith(
      'save_registration_settings',
      expect.objectContaining({
        p_org_id: 'o1',
        p_event_id: 'e1',
        p_is_open: true,
        p_fee_mode: 'deadline',
        p_fee_deadline_hours: 48,
      }),
    );
    expect(root.querySelector('.screen-feedback').textContent).toBe('Saved.');
  });
  it('shows the error and saves nothing when the form is wrong', async () => {
    const { root, client, p } = make();
    await p;
    const prefix = root.querySelector('#regs-refPrefix');
    prefix.value = '!';
    prefix.dispatchEvent(new Event('input'));
    root.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(client.rpc).not.toHaveBeenCalled();
    expect(root.querySelector('[role="alert"].screen-feedback').textContent).toMatch(/prefix/);
    expect(prefix.getAttribute('aria-invalid')).toBe('true');
    expect(prefix.getAttribute('aria-describedby')).toBe('regs-problem');
    expect(document.activeElement).toBe(prefix);
  });
  it('refuses a format that takes no registrations', async () => {
    const { root, p } = make('liga');
    await p;
    expect(root.textContent).toMatch(/does not take registrations/);
    expect(root.querySelector('form')).toBeNull();
  });
});
