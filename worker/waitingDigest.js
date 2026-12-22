// The daily "what is waiting for you" phone notification. A Cron Trigger (wrangler.jsonc, 00:00 UTC = 08:00 in Brunei) runs
// this: it asks the database door public.waiting_digest() for counts and posts ONE short message to ntfy. Numbers only, no
// name; a tap opens the admin overview (Cloudflare Access and the authenticator still guard that page).
//
// Settings (Worker variables, never in the repo): SUPABASE_URL, SUPABASE_ANON_KEY, WAITING_DIGEST_KEY (secret; its sha256 hex is
// app.waiting_digest_settings.key_hash), NTFY_TOPIC (secret: the topic name is the only address, so make it long and random).
// Anything missing: nothing is sent and nothing fails. The database also refuses until the owner sets `enabled`.
const OVERVIEW_URL = 'https://www.seduhscore.com/admin/#/overview';
const LABELS = [
  ['claims', 'Seduh ID claim', 'Seduh ID claims'],
  ['access_requests', 'access request', 'access requests'],
  ['feed_queue', 'Seduh ID podium to review', 'Seduh ID podiums to review'],
  ['duplicates', 'possible duplicate', 'possible duplicates'],
  ['privacy_requests', 'privacy request', 'privacy requests'],
  ['disputes', 'disputed result', 'disputed results'],
  ['results_reviews', 'results submission', 'results submissions'],
];

const whole = (n) => Number.isSafeInteger(n) && n >= 0 && n <= 1000000;

// The notification's text from the door's answer, or null when nothing is waiting or the answer is not what we expect.
export function digestMessage(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const parts = [];
  for (const [key, one, many] of LABELS) {
    const n = data[key];
    if (!whole(n)) return null;
    if (n > 0) parts.push(`${n} ${n === 1 ? one : many}`);
  }
  return parts.length ? parts.join(', ') : null;
}

const configured = (env) =>
  ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'WAITING_DIGEST_KEY', 'NTFY_TOPIC'].every(
    (name) => typeof env?.[name] === 'string' && env[name] !== '',
  );

// Runs from the scheduled handler. Never throws: a failed day is a missed notification, not a Worker error loop.
export async function sendWaitingDigest(env, fetchImpl = fetch) {
  if (!configured(env)) return 'not_configured';
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(env.NTFY_TOPIC)) return 'bad_topic';
  let data;
  try {
    const answer = await fetchImpl(`${env.SUPABASE_URL}/rest/v1/rpc/waiting_digest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: env.SUPABASE_ANON_KEY,
        'x-seduh-waiting-key': env.WAITING_DIGEST_KEY,
      },
      body: '{}',
    });
    if (!answer.ok) return 'refused';
    data = await answer.json();
  } catch {
    return 'unreachable';
  }
  const message = digestMessage(data);
  if (!message) return 'nothing_waiting';
  try {
    const sent = await fetchImpl(`https://ntfy.sh/${env.NTFY_TOPIC}`, {
      method: 'POST',
      headers: { Title: 'Waiting for you', Click: OVERVIEW_URL, Tags: 'coffee' },
      body: message,
    });
    return sent.ok ? 'sent' : 'ntfy_refused';
  } catch {
    return 'ntfy_unreachable';
  }
}
