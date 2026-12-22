import { describe, expect, it, vi } from 'vitest';
import worker from './index.js';
import { digestMessage, sendWaitingDigest } from './waitingDigest.js';

const ZERO = {
  claims: 0,
  access_requests: 0,
  feed_queue: 0,
  duplicates: 0,
  privacy_requests: 0,
  disputes: 0,
  results_reviews: 0,
};
const ENV = {
  SUPABASE_URL: 'https://db.example.test',
  SUPABASE_ANON_KEY: 'anon-key',
  WAITING_DIGEST_KEY: 'k'.repeat(40),
  NTFY_TOPIC: 'a-long-random-topic-name-1234',
};
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('digestMessage', () => {
  it('says only what is waiting, with the right plurals', () => {
    expect(
      digestMessage({ ...ZERO, claims: 3, access_requests: 1, disputes: 3, results_reviews: 2 }),
    ).toBe('3 Seduh ID claims, 1 access request, 3 disputed results, 2 results submissions');
  });
  it('is null when nothing is waiting', () => {
    expect(digestMessage(ZERO)).toBeNull();
  });
  it('is null for an answer that is not whole numbers for every key', () => {
    expect(digestMessage({ ...ZERO, disputes: -1 })).toBeNull();
    expect(digestMessage({ ...ZERO, disputes: 1.5 })).toBeNull();
    expect(digestMessage({ ...ZERO, disputes: '2' })).toBeNull();
    const missing = { ...ZERO };
    delete missing.feed_queue;
    expect(digestMessage(missing)).toBeNull();
    expect(digestMessage([])).toBeNull();
    expect(digestMessage(null)).toBeNull();
  });
});

describe('sendWaitingDigest', () => {
  it('asks the door with the key header, then posts the text to the topic with a click link', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json({ ...ZERO, duplicates: 2 }))
      .mockResolvedValueOnce(new Response('ok'));
    expect(await sendWaitingDigest(ENV, fetchImpl)).toBe('sent');
    const [doorUrl, doorInit] = fetchImpl.mock.calls[0];
    expect(doorUrl).toBe('https://db.example.test/rest/v1/rpc/waiting_digest');
    expect(doorInit.headers['x-seduh-waiting-key']).toBe(ENV.WAITING_DIGEST_KEY);
    expect(doorInit.headers.apikey).toBe('anon-key');
    const [ntfyUrl, ntfyInit] = fetchImpl.mock.calls[1];
    expect(ntfyUrl).toBe(`https://ntfy.sh/${ENV.NTFY_TOPIC}`);
    expect(ntfyInit.body).toBe('2 possible duplicates');
    expect(ntfyInit.headers.Click).toBe('https://www.seduhscore.com/admin/#/overview');
  });
  it('sends nothing when nothing is waiting', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(json(ZERO));
    expect(await sendWaitingDigest(ENV, fetchImpl)).toBe('nothing_waiting');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it('does nothing, and calls nobody, while a setting is missing or the topic is too guessable', async () => {
    for (const name of Object.keys(ENV)) {
      const fetchImpl = vi.fn();
      expect(await sendWaitingDigest({ ...ENV, [name]: '' }, fetchImpl)).toBe('not_configured');
      expect(fetchImpl).not.toHaveBeenCalled();
    }
    const fetchImpl = vi.fn();
    expect(await sendWaitingDigest({ ...ENV, NTFY_TOPIC: 'short' }, fetchImpl)).toBe('bad_topic');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('never throws: a refused door, an unreachable one and a refusing ntfy each give a word', async () => {
    expect(await sendWaitingDigest(ENV, vi.fn().mockResolvedValue(json({}, 403)))).toBe('refused');
    expect(await sendWaitingDigest(ENV, vi.fn().mockRejectedValue(new Error('down')))).toBe(
      'unreachable',
    );
    const refused = vi
      .fn()
      .mockResolvedValueOnce(json({ ...ZERO, disputes: 1 }))
      .mockResolvedValueOnce(new Response('no', { status: 429 }));
    expect(await sendWaitingDigest(ENV, refused)).toBe('ntfy_refused');
    const down = vi
      .fn()
      .mockResolvedValueOnce(json({ ...ZERO, disputes: 1 }))
      .mockRejectedValueOnce(new Error('down'));
    expect(await sendWaitingDigest(ENV, down)).toBe('ntfy_unreachable');
  });
});

describe('the scheduled handler', () => {
  it('runs the digest through waitUntil and a missing setting does nothing', async () => {
    const waited = [];
    await worker.scheduled({}, {}, { waitUntil: (p) => waited.push(p) });
    expect(waited).toHaveLength(1);
    expect(await waited[0]).toBe('not_configured');
  });
});
