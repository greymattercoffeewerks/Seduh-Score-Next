// The Seduh ID queue on the Seduh ID screen: the published podiums waiting for the owner's review, with the NAMES and
// places on them (owner decision 2026-11-28, an amendment of D-A4: names and places, never a phone number, a cafe or a
// person's id), and a Reject button. It calls `admin_seduh_feed_queue` and `admin_seduh_feed_reject` through ctx.callAdmin
// (panelRequest.js `ask`): a gate refusal draws nothing (the console re-checks access); any other failure is translated
// from its stable hint, never its text.
//
// APPROVE (2026-11-29). The button shows only while the database says the owner's switch is on
// (`app.seduh_feed_mode.console_actions`, a column of the queue answer); with the switch off nothing changes on screen.
// Pressing it (1) asks `admin_seduh_feed_preview` how many Seduh IDs a run would create and how many people it would
// link, (2) asks the admin to confirm, naming the event, organisation and podium, and (3) posts the same two numbers to the
// Worker route /admin/api/seduh-feed-approve (worker/adminApi.js), which Cloudflare Access guards and which adds the edge key
// the database requires. The database refuses the run if the numbers no longer match. The screen decides nothing.
import { el, setBusyDisabled } from '../core/dom.js';
import { confirmDialog } from '../core/feedback.js';
import { describeAdminError } from './adminErrors.js';
import { isGateRefusal, SLOW_MESSAGE } from './gate.js';
import { formatDateTime } from './format.js';
import { ask as askAdmin } from './panelRequest.js';
import { feedbackRegion, setFeedback } from './screenParts.js';

export const QUEUE_READ_FAILED = 'The queue could not be read. Try again.';
export const QUEUE_EMPTY = 'Nothing is waiting for review.';
export const QUEUE_NOTE =
  'Names and places only: never a phone number. Rejecting a podium creates nothing and takes it off this list. Approve appears only when the owner has switched it on.';

// The rows as the screen draws them, or null when the answer is not what the function documents.
export function readQueue(data) {
  if (!Array.isArray(data)) return null;
  const rows = [];
  for (const row of data) {
    if (row === null || typeof row !== 'object' || typeof row.result_id !== 'string') return null;
    if (!Array.isArray(row.podium)) return null;
    const podium = [];
    for (const place of row.podium) {
      if (!Number.isSafeInteger(place?.position) || typeof place?.name !== 'string') return null;
      podium.push({ position: place.position, name: place.name });
    }
    rows.push({
      resultId: row.result_id,
      orgName: String(row.org_name ?? ''),
      eventName: String(row.event_name ?? ''),
      eventDate: row.event_date ?? null,
      enqueuedAt: row.enqueued_at ?? null,
      podium,
      approveOn: row.console_actions === true,
    });
  }
  return rows;
}

export const APPROVE_URL = '/admin/api/seduh-feed-approve';
const APPROVE_TIMEOUT_MS = 30000;

// The numbers a preview returns, or null when the answer is not what the function documents.
export function readPreview(data) {
  const row = Array.isArray(data) ? data[0] : data;
  if (row === null || typeof row !== 'object') return null;
  const out = {};
  for (const key of ['to_create', 'to_link', 'reused', 'already_linked', 'skipped']) {
    if (!Number.isSafeInteger(row[key]) || row[key] < 0) return null;
    out[key] = row[key];
  }
  return out;
}

export function previewSentence(preview) {
  const parts = [
    `${preview.to_create} new Seduh ID${preview.to_create === 1 ? '' : 's'} will be created`,
    `${preview.to_link} ${preview.to_link === 1 ? 'person' : 'people'} will be linked`,
  ];
  const notes = [];
  if (preview.reused > 0)
    notes.push(
      `${preview.reused} already ha${preview.reused === 1 ? 's' : 've'} an ID that will be reused`,
    );
  if (preview.already_linked > 0)
    notes.push(`${preview.already_linked} already linked and left alone`);
  if (preview.skipped > 0) notes.push(`${preview.skipped} skipped (no usable phone, or blocked)`);
  return `${parts.join(' and ')}.${notes.length ? ` ${notes.join('; ')}.` : ''}`;
}

// The approval, through the Worker. Resolves { data } or { error }, never rejects. The browser sends the admin's own console
// login; the Worker adds the edge key. A Cloudflare sign-in that ended answers with a redirect or a page, not JSON: that is
// `access_required`.
export async function approveQueued(ctx, resultId, preview, fetchImpl = fetch) {
  let token;
  try {
    const { data: session } = (await ctx.client?.auth?.getSession?.()) ?? {};
    token = session?.session?.access_token;
  } catch {
    token = undefined;
  }
  if (!token) return { error: { hint: 'login_required' } };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), APPROVE_TIMEOUT_MS);
  try {
    const response = await fetchImpl(APPROVE_URL, {
      method: 'POST',
      redirect: 'manual',
      credentials: 'same-origin',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        result_id: resultId,
        expect_create: preview.to_create,
        expect_link: preview.to_link,
      }),
    });
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      // not JSON: a Cloudflare login page or redirect
    }
    if (response.ok && Number.isSafeInteger(payload?.identities_created)) {
      return { data: { created: payload.identities_created, linked: payload.people_linked } };
    }
    const hint =
      typeof payload?.hint === 'string' && /^[a-z_]{1,40}$/.test(payload.hint)
        ? payload.hint
        : undefined;
    if (
      !payload &&
      (response.type === 'opaqueredirect' ||
        response.status === 0 ||
        response.status === 302 ||
        response.status === 403 ||
        response.status === 401)
    ) {
      return { error: { hint: 'access_required', status: response.status } };
    }
    // a rejected console login (Supabase's own 401 has no stable hint): sign in again
    if (!hint && response.status === 401) return { error: { hint: 'login_required', status: 401 } };
    return { error: { hint, status: response.status } };
  } catch (thrown) {
    // an aborted or dropped request may or may not have reached the server: say so
    return {
      error: { timedOut: thrown?.name === 'AbortError', offline: thrown?.name !== 'AbortError' },
    };
  } finally {
    clearTimeout(timer);
  }
}

// Approve creates Seduh IDs, so an error that does not prove the database refused it (no answer, a gateway failure with no
// stable hint, the Worker's own upstream failure) must never be reported as "nothing was changed".
export function outcomeUnknown(error) {
  return Boolean(
    error?.timedOut || error?.offline || error?.hint === 'upstream_unreachable' || !error?.hint,
  );
}

// `changed` lets the screen read its own figures again after an approval or a rejection.
export function mountFeedQueue(ctx, { changed } = {}) {
  let disposed = false;
  let busy = false;
  const heading = el('h2', {
    text: 'Waiting for review',
    attrs: { id: 'adm-feed-queue-heading', tabindex: '-1' },
  });
  const note = el('p', { className: 'adm-muted', text: QUEUE_NOTE });
  const feedback = feedbackRegion();
  const list = el('div', { className: 'adm-panel-body' });
  const element = el(
    'section',
    { className: 'adm-section', attrs: { 'aria-labelledby': 'adm-feed-queue-heading' } },
    [heading, note, feedback, list],
  );

  const messageFor = (error) => (error?.timedOut ? SLOW_MESSAGE : describeAdminError(error));

  function drawRow(row) {
    const reject = el('button', {
      className: 'btn btn-outline tap-target',
      text: 'Reject',
      attrs: {
        type: 'button',
        'aria-label': `Reject the podium of ${row.eventName || 'this event'}`,
      },
    });
    reject.addEventListener('click', () => handleReject(row, reject));
    const approve = row.approveOn
      ? el('button', {
          className: 'btn btn-primary tap-target',
          text: 'Approve',
          attrs: {
            type: 'button',
            'aria-label': `Approve the podium of ${row.eventName || 'this event'}`,
          },
        })
      : null;
    approve?.addEventListener('click', () => handleApprove(row, approve));
    const places = el(
      'ol',
      { className: 'adm-feed-podium' },
      row.podium.map((place) =>
        // the stored place, not the position in the list: a blank name dropped before it must not renumber the rest
        el('li', { text: place.name, attrs: { value: String(place.position) } }),
      ),
    );
    const when = row.enqueuedAt ? ` · queued ${formatDateTime(row.enqueuedAt)}` : '';
    return el('li', { className: 'adm-feed-row' }, [
      el('strong', { text: row.eventName || 'Untitled event' }),
      el('span', {
        className: 'adm-muted',
        text: `${row.orgName}${row.eventDate ? ` · ${row.eventDate}` : ''}${when}`,
      }),
      places,
      el('div', { className: 'adm-feed-actions' }, approve ? [approve, reject] : [reject]),
    ]);
  }

  function draw(rows) {
    if (rows.length === 0) {
      list.replaceChildren(el('p', { text: QUEUE_EMPTY, attrs: { 'data-empty': 'true' } }));
      return;
    }
    list.replaceChildren(
      el(
        'ul',
        { className: 'adm-feed-list', attrs: { 'aria-label': 'Podiums waiting for review' } },
        rows.map(drawRow),
      ),
    );
  }

  async function handleApprove(row, button) {
    if (busy) return;
    busy = true;
    setBusyDisabled(button, true);
    const previewAnswer = await askAdmin(ctx, 'admin_seduh_feed_preview', {
      p_result_id: row.resultId,
    });
    const preview = previewAnswer.error ? null : readPreview(previewAnswer.data);
    if (disposed) return;
    if (!preview) {
      busy = false;
      setBusyDisabled(button, false);
      if (previewAnswer.error && isGateRefusal(previewAnswer.error)) return;
      setFeedback(
        feedback,
        previewAnswer.error ? messageFor(previewAnswer.error) : QUEUE_READ_FAILED,
        'error',
      );
      return;
    }
    const names = row.podium.map((place) => `${place.position}. ${place.name}`).join('; ');
    const sure = await confirmDialog({
      title: 'Approve this podium?',
      body: `${row.eventName || 'This event'} (${row.orgName || 'no organisation'}${row.eventDate ? `, ${row.eventDate}` : ''}). Podium: ${names}. ${previewSentence(preview)} This cannot be undone from here.`,
      confirmLabel: 'Approve',
    });
    if (!sure || disposed) {
      busy = false;
      setBusyDisabled(button, false);
      return;
    }
    const answer = await approveQueued(ctx, row.resultId, preview);
    busy = false;
    if (disposed) return;
    if (answer.error) {
      if (isGateRefusal(answer.error)) {
        ctx.onGateRefused?.();
        return;
      }
      // when the outcome is unknown the button stays off: the copy says to refresh first, and this makes it so
      if (!outcomeUnknown(answer.error)) setBusyDisabled(button, false);
      setFeedback(
        feedback,
        outcomeUnknown(answer.error)
          ? 'No answer came back, so it may or may not have gone through. Refresh the list before trying again.'
          : messageFor(answer.error),
        'error',
      );
      return;
    }
    const outcome = await load();
    if (outcome === 'ok') await changed?.();
    if (disposed) return;
    if (outcome === 'failed') {
      setFeedback(
        feedback,
        `Podium approved: ${answer.data.created} created, ${answer.data.linked} linked. The list could not be refreshed.`,
        'success',
        { focus: false },
      );
    } else if (outcome === 'ok') {
      setFeedback(
        feedback,
        `Podium approved: ${answer.data.created} Seduh ID${answer.data.created === 1 ? '' : 's'} created, ${answer.data.linked} ${answer.data.linked === 1 ? 'person' : 'people'} linked.`,
        'success',
        { focus: false },
      );
      heading.focus();
    }
  }

  async function load() {
    if (disposed) return null;
    const answer = await askAdmin(ctx, 'admin_seduh_feed_queue', {});
    if (disposed) return null;
    if (answer.error) {
      if (isGateRefusal(answer.error)) return 'gate';
      list.replaceChildren();
      setFeedback(feedback, messageFor(answer.error), 'error', { focus: false });
      return 'failed';
    }
    const rows = readQueue(answer.data);
    if (rows === null) {
      list.replaceChildren();
      setFeedback(feedback, QUEUE_READ_FAILED, 'error', { focus: false });
      return 'failed';
    }
    setFeedback(feedback, '');
    draw(rows);
    return 'ok';
  }

  async function handleReject(row, button) {
    if (busy) return;
    const sure = await confirmDialog({
      title: 'Reject this podium?',
      body: `${row.eventName || 'This event'} will come off the list and no Seduh ID is made from it. This cannot be undone from here.`,
      confirmLabel: 'Reject',
    });
    if (!sure || disposed) return;
    busy = true;
    setBusyDisabled(button, true);
    const answer = await askAdmin(ctx, 'admin_seduh_feed_reject', { p_result_id: row.resultId });
    busy = false;
    if (disposed) return;
    if (answer.error) {
      if (isGateRefusal(answer.error)) return;
      setBusyDisabled(button, false);
      setFeedback(feedback, messageFor(answer.error), 'error');
      return;
    }
    const outcome = await load();
    if (outcome === 'ok') {
      await changed?.();
      if (disposed) return;
      setFeedback(feedback, 'Podium rejected.', 'success', { focus: false });
      // the Reject button that had focus is gone: keep keyboard focus inside this section
      heading.focus();
    }
  }

  return {
    element,
    load,
    unmount() {
      disposed = true;
    },
  };
}
