import { describe, expect, it, vi } from 'vitest';
import { buildEventClaimCard, eventClaimStateText } from './eventClaimCard.js';
import {
  describeEventClaimError,
  eventClaimLinkUrl,
  fetchEventClaimLinkStatus,
  issueEventClaimLink,
} from './seduhClaim.js';

const TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO_-';
const flush = async () => {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
};
const open = async (card) => {
  document.body.append(card);
  card.open = true;
  card.dispatchEvent(new Event('toggle'));
  await flush();
};

describe('the event claim card', () => {
  it('is not built for a test event, and asks the database only when opened', async () => {
    expect(buildEventClaimCard({ id: 'e', is_test: true })).toBeNull();
    const fetchStatus = vi.fn(async () => ({
      canIssue: true,
      state: 'none',
      expiresAt: null,
      listed: 3,
    }));
    const card = buildEventClaimCard({ id: 'e', name: 'Cup' }, { api: { fetchStatus } });
    expect(fetchStatus).not.toHaveBeenCalled();
    await open(card);
    expect(fetchStatus).toHaveBeenCalledTimes(1);
    expect(card.textContent).toContain('3 people would be listed');
  });

  it('says results must be published first, and offers no button', async () => {
    const card = buildEventClaimCard(
      { id: 'e', name: 'Cup' },
      {
        api: {
          fetchStatus: async () => ({ canIssue: false, state: 'none', expiresAt: null, listed: 0 }),
        },
      },
    );
    await open(card);
    expect(card.textContent).toContain('once the results are published');
    expect(card.querySelector('button')).toBeNull();
  });

  it('shows the raw link once, with the event path, and drops it on Done', async () => {
    const issue = vi.fn(async () => TOKEN);
    const fetchStatus = vi.fn(async () => ({
      canIssue: true,
      state: 'none',
      expiresAt: null,
      listed: 1,
    }));
    const card = buildEventClaimCard(
      { id: 'e', name: 'Cup' },
      { origin: 'https://x.test', api: { fetchStatus, issue } },
    );
    await open(card);
    card.querySelector('.action-primary').click();
    await flush();
    expect(card.querySelector('input').value).toBe(`https://x.test/id/claim/#event/${TOKEN}`);
    const done = [...card.querySelectorAll('button')].find((b) => b.textContent === 'Done');
    done.click();
    await flush();
    expect(card.innerHTML).not.toContain(TOKEN);
  });

  it('turns a refusal into words', async () => {
    const issue = vi.fn(async () => {
      throw { hint: 'results_not_published' };
    });
    const card = buildEventClaimCard(
      { id: 'e', name: 'Cup' },
      {
        api: {
          fetchStatus: async () => ({ canIssue: true, state: 'none', expiresAt: null, listed: 0 }),
          issue,
        },
      },
    );
    await open(card);
    card.querySelector('.action-primary').click();
    await flush();
    expect(card.textContent).toContain('Publish the results first');
  });
});

describe('seduhClaim event helpers', () => {
  it('builds the link with #event/ and refuses a malformed token from the database', async () => {
    expect(eventClaimLinkUrl(TOKEN, 'https://x.test')).toBe(
      `https://x.test/id/claim/#event/${TOKEN}`,
    );
    await expect(
      issueEventClaimLink('e', { rpc: async () => ({ data: 'short', error: null }) }),
    ).rejects.toThrow();
    expect(
      await issueEventClaimLink('e', { rpc: async () => ({ data: TOKEN, error: null }) }),
    ).toBe(TOKEN);
  });
  it('reduces the status to known fields', async () => {
    const s = await fetchEventClaimLinkStatus('e', {
      rpc: async () => ({ data: { can_issue: true, state: 'weird', listed: -4 }, error: null }),
    });
    expect(s).toEqual({ canIssue: true, state: 'none', expiresAt: null, listed: 0, invites: 0 });
    expect(describeEventClaimError({ code: '42501' })).toMatch(/cannot do that/);
    expect(
      eventClaimStateText({ canIssue: true, state: 'expired', expiresAt: null, listed: 2 }),
    ).toMatch(/expired/);
  });
});

describe('emailing the registrants who ticked the box', () => {
  const status = { canIssue: true, state: 'none', expiresAt: null, listed: 3, invites: 2 };
  const make = (invite, extra = {}) =>
    buildEventClaimCard(
      { id: 'e', name: 'Cup' },
      { api: { fetchStatus: async () => status, issue: async () => TOKEN, invite, ...extra } },
    );
  it('offers "and email 2 people" and sends the token it just made, once', async () => {
    const invite = vi.fn(async () => ({ sent: 2, failed: 0 }));
    const card = make(invite);
    await open(card);
    expect(card.textContent).toContain('2 registrants asked');
    const primary = card.querySelector('.action-primary');
    expect(primary.textContent).toBe('Make claim link and email 2 people');
    primary.click();
    await flush();
    expect(invite).toHaveBeenCalledWith('e', TOKEN);
    expect(card.textContent).toContain('2 emails sent.');
  });
  it('"only" makes the link and sends nothing', async () => {
    const invite = vi.fn();
    const card = make(invite);
    await open(card);
    [...card.querySelectorAll('button')].find((b) => b.textContent.endsWith('only')).click();
    await flush();
    expect(invite).not.toHaveBeenCalled();
    expect(card.querySelector('input').value).toContain('#event/');
  });
  it('still shows the link when the emails failed, and says so', async () => {
    const card = make(async () => {
      throw { hint: 'link_invalid' };
    });
    await open(card);
    card.querySelector('.action-primary').click();
    await flush();
    expect(card.querySelector('input').value).toContain(TOKEN);
    expect(card.textContent).toContain('emails were not sent');
  });
});
