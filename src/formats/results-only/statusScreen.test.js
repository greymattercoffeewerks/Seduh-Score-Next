// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { mountResultsOnlyStatus } from './statusScreen.js';
import { statusWords } from './words.js';

async function setup(status, published = false) {
  const root = document.createElement('div');
  const row = {
    status,
    event_name: 'Cup',
    review_note: 'Fix <b>name</b>',
    placings: [{ place: 2, name: 'Jo', team: 'A', country: 'BN' }],
  };
  const rpc = vi.fn(async (name) => {
    if (name === 'unpublish_event_results') published = false;
    else row.status = 'submitted';
    return { data: { event_id: 'ev', status: row.status, published } };
  });
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    single: async () => ({ data: row }),
    maybeSingle: async () => ({ data: published ? { event_id: 'ev' } : null }),
  };
  mountResultsOnlyStatus(root, {
    event: { name: 'Cup' },
    eventId: 'ev',
    orgName: 'Club',
    orgId: 'org',
    client: { from: () => query, rpc },
  });
  const heading = published
    ? 'Published'
    : status === 'approved'
      ? 'Unpublished'
      : statusWords(status);
  await vi.waitFor(() => expect(root.querySelector('h2')?.textContent).toBe(heading));
  expect(query.select).toHaveBeenCalledWith(
    'event_name,event_date,venue,city,competition_name,placings,status,review_note',
  );
  expect(query.eq).toHaveBeenCalledWith('org_id', 'org');
  expect(query.eq).toHaveBeenCalledWith('event_id', 'ev');
  return { root, rpc };
}
it.each(['submitted', 'rejected', 'approved', 'withdrawn'])(
  'shows only allowed actions and notes for %s without a public row',
  async (status) => {
    const { root } = await setup(status);
    expect(root.textContent.includes('Fix <b>name</b>')).toBe(status === 'rejected');
    expect(root.textContent.includes('Edit and resubmit')).toBe(status !== 'withdrawn');
    expect([...root.querySelectorAll('button')].map((b) => b.textContent)).not.toContain(
      'Unpublish',
    );
    expect(root.textContent.includes('reviews a first submission')).toBe(status === 'submitted');
    expect(root.querySelector('[href^="/results/"]')).toBeNull();
  },
);
it('links approved public results and checks publication again after unpublishing', async () => {
  const { root, rpc } = await setup('approved', true);
  expect(root.querySelector('[href="/results/?sheet=ev"]')).toBeTruthy();
  expect(root.textContent).not.toContain('Edit and resubmit');
  root.querySelector('button').click();
  expect(rpc).toHaveBeenCalledWith('unpublish_event_results', {
    p_event_id: 'ev',
    p_org_id: 'org',
  });
  await vi.waitFor(() => expect(root.textContent).toContain('Edit and resubmit'));
  expect(root.querySelector('[href^="/results/"]')).toBeNull();
});
it('prefills the rejected entry, requires fresh consent and resubmits to the same event', async () => {
  const { root, rpc } = await setup('rejected');
  root.querySelector('button').click();
  expect(root.querySelector('[name=name]').value).toBe('Cup');
  expect(root.querySelector('[name=competitor]').value).toBe('Jo');
  const submit = root.querySelector('[type=submit]');
  expect(submit.disabled).toBe(true);
  document.body.append(root);
  root.querySelector('[type=checkbox]').click();
  submit.click();
  root.remove();
  expect(rpc).toHaveBeenCalledWith(
    'submit_results_only',
    expect.objectContaining({
      p_org_id: 'org',
      p_event_id: 'ev',
      p_consent: true,
      p_placings: [{ place: 2, name: 'Jo', team: 'A', country: 'BN' }],
    }),
  );
  await vi.waitFor(() => expect(root.textContent).toContain('Submitted for review'));
});
