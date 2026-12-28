import { describe, it, expect, vi, afterEach } from 'vitest';
import { mountSeduhIdPanel, personRoute } from './seduhIdPanel.js';
import { ITEMS_READ_FAILED } from './seduhIdItems.js';
import { readPersonPage, readQueueCounts, label } from './seduhIdData.js';
import { MAYBE_DONE, STILL_WORKING } from './seduhIdParts.js';
import { ADMIN_ERROR_COPY } from './adminErrors.js';
import { COUNT_KEYS } from './seduhIdPanel.js';
import { flush } from './consoleHarness.js';

vi.mock('../core/feedback.js', () => ({ confirmDialog: vi.fn(async () => true) }));
const { confirmDialog } = await import('../core/feedback.js');

const COUNTS = Object.fromEntries(COUNT_KEYS.map((key) => [key, 4]));
const person = (over = {}) => ({
  id: '11111111-1111-4111-8111-111111111111',
  number: 42,
  handle: 'ana',
  name: 'Ana Tan',
  claimed: true,
  status: 'active',
  country: 'BN',
  since: '2026-08-01',
  organisations: ['Alpha'],
  entries: 3,
  profile: 'public',
  request_days_left: null,
  ...over,
});
const KEPT = person();
const MERGED = person({
  id: '22222222-2222-4222-8222-222222222222',
  number: null,
  handle: null,
  claimed: false,
  organisations: ['Beta'],
  entries: 1,
  profile: 'unclaimed',
});
const CANDIDATE = {
  kept: KEPT,
  merged: MERGED,
  score: 94,
  name_match: 'similar',
  cafe_match: true,
  country_match: null,
  both_claimed: false,
};
const DISPUTE = {
  dispute_id: 7,
  identity_id: KEPT.id,
  number: 42,
  handle: 'ana',
  name: 'Ana Tan',
  format: 'cup_taster',
  event_date: '2026-10-01',
  org_name: 'Alpha',
  reason: 'I was not there',
  opened_at: '2026-10-05T03:00:00Z',
  still_matches: true,
};
const REQUEST = {
  request_id: 3,
  identity_id: KEPT.id,
  number: 42,
  handle: 'ana',
  name: 'Ana Tan',
  kind: 'erasure',
  received_on: '2026-12-01',
  acknowledged_at: null,
  ack_days_left: -2,
  days_left: 18,
  note: null,
};
const QUEUE = {
  candidates: 1,
  candidates_strong: 1,
  requests_open: 1,
  oldest_days_left: 18,
  disputes_pending: 1,
  multi_org: 2,
};
const CLAIM = {
  id: 5,
  display_name: 'Aisha Rahman',
  org_name: 'Alpha',
  handle: 'aisha',
  reason: 'no_roster_email',
  requested_at: '2026-12-21T01:00:00Z',
};
const ANSWERS = {
  admin_seduh_id_counts: [COUNTS],
  admin_seduh_feed_queue: [],
  admin_identity_queue_counts: [QUEUE],
  admin_identity_candidates: [CANDIDATE],
  admin_identity_register: [{ person: KEPT }],
  admin_dispute_list: [DISPUTE],
  admin_privacy_request_list: [REQUEST],
  admin_claim_requests: [CLAIM],
  admin_claim_stuck: [],
  admin_claim_reveal_email: 'nur@example.test',
  admin_identity_person: {
    ...KEPT,
    open_item: true,
    links: [{ person_id: 'p1', org_id: 'o1', org_name: 'Alpha', formats: { cup_taster: 2 } }],
  },
};

let host;
let handle;
function mount(over = {}) {
  const callAdmin = vi.fn(async (name) => {
    const answer = Object.hasOwn(over, name) ? over[name] : ANSWERS[name];
    if (typeof answer === 'function') return answer();
    return { data: answer ?? null, error: null };
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  handle = mountSeduhIdPanel(host, { callAdmin, onGateRefused: vi.fn() });
  return callAdmin;
}
const button = (label) =>
  [...host.querySelectorAll('button')].find(
    (b) => (b.getAttribute('aria-label') ?? b.textContent) === label,
  );
const choose = (selector, value) => {
  host.querySelector(selector).value = value;
};
const calls = (callAdmin, name) => callAdmin.mock.calls.filter(([n]) => n === name);

afterEach(() => {
  handle?.unmount();
  host?.remove();
  handle = host = undefined;
  window.location.hash = '';
  confirmDialog.mockClear();
});

describe('Seduh ID open items', () => {
  it('draws the candidate, register, dispute and request, and no field it was not told to', async () => {
    mount({
      admin_identity_register: [{ person: { ...KEPT, phone_e164: '+6737000000' } }],
    });
    await flush();
    const text = host.textContent;
    expect(text).toContain('8 things need your decision');
    expect([...host.querySelectorAll('.adm-need strong')].map((n) => n.textContent)).toEqual([
      'Privacy request',
      'Claim waiting for approval',
      'Disputed result',
      'Possible duplicate',
      'Published podiums to review',
    ]);
    expect(text).toContain('Merge candidate 1 of 1');
    expect(text).toContain('#0042 · @ana');
    expect(text).toContain('Unclaimed · 22222222');
    expect(text).toContain('Their reason: I was not there');
    expect(text).toContain('Acknowledge: 2 days overdue');
    expect(text).toContain('would be added');
    expect(text).not.toContain('+6737000000');
  });

  it('draws only the sections that have something in them', async () => {
    mount({
      admin_identity_candidates: [],
      admin_identity_register: [],
      admin_dispute_list: [],
      admin_identity_queue_counts: [{ ...QUEUE, candidates: 0, disputes_pending: 0 }],
    });
    await flush();
    expect(host.querySelector('#adm-requests-heading')).not.toBeNull();
    expect(host.querySelector('#adm-disputes-heading')).toBeNull();
    expect(host.querySelector('#adm-merge-heading')).toBeNull();
    expect(host.textContent).not.toContain('People with something open');
  });

  it('keeps what was typed when the record form is opened', async () => {
    mount();
    await flush();
    choose('#adm-dispute-note-7', 'half written');
    button('Record a privacy request').click();
    expect(host.querySelector('#adm-dispute-note-7').value).toBe('half written');
  });

  it('a malformed list draws none of the items', async () => {
    mount({ admin_dispute_list: [{ dispute_id: 'x' }] });
    await flush();
    expect(host.textContent).toContain(ITEMS_READ_FAILED);
    expect(host.textContent).not.toContain('Merge candidate');
  });

  it('Merge needs a reason and a confirmation, then sends the pair and reads again', async () => {
    const callAdmin = mount();
    await flush();
    button('Merge into #0042').click();
    await flush();
    expect(calls(callAdmin, 'admin_identity_merge')).toHaveLength(0);
    choose('#adm-merge-reason', 'duplicate_person');
    button('Merge into #0042').click();
    await flush();
    expect(confirmDialog).toHaveBeenCalledTimes(1);
    expect(calls(callAdmin, 'admin_identity_merge')[0][1]).toEqual({
      p_kept: KEPT.id,
      p_merged: MERGED.id,
      p_reason: 'duplicate_person',
    });
    expect(calls(callAdmin, 'admin_identity_queue_counts')).toHaveLength(2);
  });

  it('two claimed accounts get no Merge button', async () => {
    mount({ admin_identity_candidates: [{ ...CANDIDATE, both_claimed: true }] });
    await flush();
    expect(button('Merge into #0042')).toBeUndefined();
    expect(button('Different people')).toBeTruthy();
  });

  it('a change with no answer is never reported as unchanged, and its button stays off', async () => {
    const callAdmin = mount({
      admin_identity_not_duplicate: () => ({ data: null, error: { timedOut: true } }),
    });
    await flush();
    button('Different people').click();
    await flush();
    expect(host.textContent).toContain(MAYBE_DONE);
    expect(button('Different people').getAttribute('aria-disabled')).toBe('true');
    // pressing the switched-off button again sends nothing
    button('Different people').click();
    await flush();
    expect(calls(callAdmin, 'admin_identity_not_duplicate')).toHaveLength(1);
  });

  it('a second change while one is in flight is told to wait, not dropped', async () => {
    const callAdmin = mount({ admin_identity_not_duplicate: () => new Promise(() => {}) });
    await flush();
    button('Different people').click();
    button('Mark acknowledged, #0042 Ana Tan').click();
    await flush();
    expect(host.textContent).toContain(STILL_WORKING);
    expect(calls(callAdmin, 'admin_privacy_request_step')).toHaveLength(0);
  });

  it('a refusal is said in the words for its hint', async () => {
    mount({
      admin_privacy_request_step: () => ({
        data: null,
        error: { hint: 'identity_account_open' },
      }),
    });
    await flush();
    button('Complete, #0042 Ana Tan').click();
    await flush();
    expect(host.textContent).toContain(ADMIN_ERROR_COPY.identity_account_open);
  });

  it('a waiting claim shows where its email appears, as a hint that never says it is proof', async () => {
    mount({ admin_claim_requests: [{ ...CLAIM, email_hint: 'registration' }] });
    await flush();
    expect(host.textContent).toContain('matches a registration for this organiser');
    expect(host.textContent).toContain('does not prove it is them');
    mount({ admin_claim_requests: [CLAIM] });
    await flush();
    expect(host.textContent).toContain('appears nowhere on the organiser');
  });

  const STUCK = {
    kind: 'refused',
    refusal_id: 9,
    link_id: '00000000-0000-0000-0000-0000000000a1',
    identity_id: '00000000-0000-0000-0000-0000000000a2',
    display_name: 'Nur Amalina',
    org_name: 'Alpha',
    reason: 'email_mismatch',
    attempts: 2,
    last_at: '2026-12-23T07:04:00Z',
    email_masked: 'en***@gmail.com',
    code_sends: 3,
    expires_at: '2026-12-26T00:00:00Z',
  };

  it('a refused claim shows the masked email and what to do next, and counts as needing you', async () => {
    mount({ admin_claim_stuck: [STUCK] });
    await flush();
    expect(host.textContent).toContain('Stuck claim');
    expect(host.textContent).toContain('Nur Amalina');
    expect(host.textContent).toContain('en***@gmail.com');
    expect(host.textContent).toContain('Refused 2 times');
    expect(host.textContent).toContain('Next step');
    expect(host.textContent).not.toContain('Nothing needs you today');
  });

  it('accepting the email needs a note, then goes through the one audited function', async () => {
    const callAdmin = mount({ admin_claim_stuck: [STUCK] });
    await flush();
    button('Accept this email, Nur Amalina').click();
    await flush();
    expect(calls(callAdmin, 'admin_claim_fix_email')).toHaveLength(0);
    choose('#adm-stuck-note-9', 'phoned the number on file');
    button('Accept this email, Nur Amalina').click();
    await flush();
    await vi.waitFor(() =>
      expect(calls(callAdmin, 'admin_claim_fix_email')[0]?.[1]).toEqual({
        p_refusal: 9,
        p_expected: 'nur@example.test',
        p_note: 'phoned the number on file',
      }),
    );
    // the full address is read only at the confirm step, and the confirm tells the admin to phone the person
    expect(calls(callAdmin, 'admin_claim_reveal_email')[0]?.[1]).toEqual({ p_refusal: 9 });
    expect(confirmDialog.mock.calls.at(-1)[0].body).toContain('nur@example.test');
    expect(confirmDialog.mock.calls.at(-1)[0].body).toContain('Phone them');
    expect(host.textContent).not.toContain('nur@example.test');
  });

  it('an organiser-login refusal and a codes-without-claim row offer no fix', async () => {
    mount({
      admin_claim_stuck: [
        { ...STUCK, reason: 'organiser_cannot_claim' },
        { ...STUCK, kind: 'no_claim', refusal_id: null, reason: null, email_masked: null },
      ],
    });
    await flush();
    expect(host.querySelector('[aria-label^="Accept this email"]')).toBeNull();
    expect(host.textContent).toContain('3 codes emailed');
  });

  it('a waiting claim needs a note, then approves through the one database function', async () => {
    const callAdmin = mount();
    await flush();
    button('Approve the claim, Aisha Rahman (aisha)').click();
    await flush();
    expect(calls(callAdmin, 'admin_claim_decide')).toHaveLength(0);
    choose('#adm-claim-note-5', 'phoned the organiser');
    button('Reject the claim, Aisha Rahman (aisha)').click();
    await flush();
    await vi.waitFor(() =>
      expect(calls(callAdmin, 'admin_claim_decide')[0]?.[1]).toEqual({
        p_id: 5,
        p_outcome: 'reject',
        p_note: 'phoned the organiser',
      }),
    );
  });
  it('a dispute needs a note; closing a request needs a reason; recording needs every field', async () => {
    const callAdmin = mount();
    await flush();
    button('The link is wrong, #0042 Ana Tan').click();
    button('Close without action, #0042 Ana Tan').click();
    button('Record a privacy request').click();
    button('Record request').click();
    await flush();
    expect(callAdmin.mock.calls.filter(([n]) => /decide|_step|_record/.test(n))).toHaveLength(0);
    choose('#adm-dispute-note-7', 'checked the sheet');
    button('The link is wrong, #0042 Ana Tan').click();
    await flush();
    expect(calls(callAdmin, 'admin_dispute_decide')[0][1]).toEqual({
      p_id: 7,
      p_outcome: 'link_wrong',
      p_note: 'checked the sheet',
    });
    choose('#adm-record-kind', 'access');
    choose('#adm-record-number', '42');
    choose('#adm-record-received', '2026-12-10');
    button('Record request').click();
    await flush();
    expect(calls(callAdmin, 'admin_privacy_request_record')[0][1]).toEqual({
      p_kind: 'access',
      p_number: 42,
      p_received: '2026-12-10',
      p_note: null,
    });
  });
});

describe('the person page', () => {
  it('routes only a real id', () => {
    expect(personRoute(`#/seduh-id/person/${KEPT.id}`)).toBe(KEPT.id);
    expect(personRoute('#/seduh-id/person/nope')).toBeNull();
    expect(personRoute('#/seduh-id')).toBeNull();
  });

  it('shows the links and unlinks with a reason', async () => {
    window.location.hash = `#/seduh-id/person/${KEPT.id}`;
    const callAdmin = mount();
    await flush();
    expect(host.querySelector('h1').textContent).toBe('Ana Tan');
    expect(host.textContent).toContain('Cup Taster 2 entries');
    choose('#adm-unlink-p1', 'other');
    button('Unlink from this organisation, Alpha').click();
    await flush();
    expect(calls(callAdmin, 'admin_identity_unlink')[0][1]).toEqual({
      p_person: 'p1',
      p_reason: 'other',
    });
  });

  it('shows a person with nothing waiting on them read-only: no reason box, no unlink button', async () => {
    window.location.hash = `#/seduh-id/person/${KEPT.id}`;
    const callAdmin = mount({
      admin_identity_person: { ...ANSWERS.admin_identity_person, open_item: false },
    });
    await flush();
    expect(host.querySelector('h1').textContent).toBe('Ana Tan');
    expect(host.textContent).toContain('Cup Taster 2 entries');
    expect(host.querySelector('#adm-unlink-p1')).toBeNull();
    expect(host.textContent).not.toContain('Unlink from this organisation');
    expect(host.textContent).toContain('Nothing is waiting on this person');
    expect(calls(callAdmin, 'admin_identity_unlink')).toHaveLength(0);
  });

  it('readers refuse what the functions do not document', () => {
    expect(readPersonPage({ ...KEPT })).toBeNull();
    expect(readQueueCounts([{ ...QUEUE, candidates: -1 }])).toBeNull();
    expect(label({ ...KEPT, handle: null })).toBe('#0042');
  });
});
