// The Seduh ID claim rate, per organisation (Admin World): how many of the people an organisation has linked to a Seduh ID
// have claimed it. NUMBERS ONLY: an organisation's name and two counts from `admin_seduh_claim_rates`, never a person, a
// number, a handle or a phone (D-A4). The answer is checked whole before anything is drawn. A gate refusal draws nothing here
// (the console re-checks access); any other failure is worded from its stable hint, in this section only. Text only (`el()`).
import { el } from '../core/dom.js';
import { describeAdminError } from './adminErrors.js';
import { isGateRefusal, SLOW_MESSAGE } from './gate.js';
import { ask as askAdmin } from './panelRequest.js';
import { setFeedback, feedbackRegion } from './screenParts.js';
import { plural } from './format.js';
import { UUID } from './ids.js';

export const CLAIMS_READ_FAILED = 'The claim rates could not be read. Try again.';
export const CLAIMS_EMPTY = 'Nobody is linked to a Seduh ID yet.';

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

// The rows as { orgId, name, claimed, unclaimed }, or null when any row is not one.
export function readClaimRates(data) {
  if (!Array.isArray(data)) return null;
  const rows = [];
  for (const row of data) {
    if (!UUID.test(String(row?.org_id ?? '')) || typeof row.name !== 'string') return null;
    if (!isCount(row.claimed) || !isCount(row.unclaimed)) return null;
    rows.push({
      orgId: row.org_id,
      name: row.name,
      claimed: row.claimed,
      unclaimed: row.unclaimed,
    });
  }
  return rows;
}

// A whole-number percentage, or '' when there is nobody to count.
export function ratePercent(claimed, unclaimed) {
  const total = claimed + unclaimed;
  return total === 0 ? '' : `${Math.round((claimed / total) * 100)}%`;
}

export function totals(rows) {
  const claimed = rows.reduce((n, r) => n + r.claimed, 0);
  const unclaimed = rows.reduce((n, r) => n + r.unclaimed, 0);
  return { claimed, unclaimed };
}

export function summaryLine(rows) {
  const { claimed, unclaimed } = totals(rows);
  if (claimed + unclaimed === 0) return CLAIMS_EMPTY;
  return `${claimed} of ${claimed + unclaimed} claimed (${ratePercent(claimed, unclaimed)}) across ${plural(rows.length, 'organisation')}. A person in two organisations is counted in each.`;
}

export function claimTable(rows) {
  return el(
    'div',
    {
      className: 'adm-table-wrap',
      attrs: {
        tabindex: '0',
        role: 'region',
        'aria-label': 'Seduh ID claim rate by organisation (scrolls sideways)',
      },
    },
    [
      el('table', { className: 'adm-table' }, [
        el('caption', {
          className: 'sr-only',
          text: 'Seduh ID claim rate by organisation, most unclaimed first. Counts of people only. Opted-out people are not counted.',
        }),
        el('thead', {}, [
          el('tr', {}, [
            el('th', { text: 'Organisation', attrs: { scope: 'col' } }),
            el('th', { text: 'Claimed', attrs: { scope: 'col' } }),
            el('th', { text: 'Not yet', attrs: { scope: 'col' } }),
            el('th', { text: 'Rate', attrs: { scope: 'col' } }),
          ]),
        ]),
        el(
          'tbody',
          {},
          rows.map((r) =>
            el('tr', {}, [
              el('th', { attrs: { scope: 'row' } }, [
                el('a', { text: r.name, attrs: { href: `#/orgs/${r.orgId}` } }),
              ]),
              el('td', { text: String(r.claimed) }),
              el('td', { text: String(r.unclaimed) }),
              el('td', { text: ratePercent(r.claimed, r.unclaimed) }),
            ]),
          ),
        ),
      ]),
    ],
  );
}

export function mountClaimRates(ctx) {
  let disposed = false;
  const heading = el('h2', { text: 'Claim rate by organisation', attrs: { tabindex: '-1' } });
  const summary = el('p', { className: 'adm-muted' });
  const feedback = feedbackRegion();
  const body = el('div', {});
  const element = el('section', { className: 'adm-section' }, [heading, summary, feedback, body]);

  async function load() {
    if (disposed) return null;
    const answer = await askAdmin(ctx, 'admin_seduh_claim_rates', {});
    if (disposed) return null;
    if (answer.error) {
      if (isGateRefusal(answer.error)) return 'gate';
      summary.textContent = '';
      body.replaceChildren();
      setFeedback(
        feedback,
        answer.error.timedOut ? SLOW_MESSAGE : describeAdminError(answer.error),
        'error',
        { focus: false },
      );
      return 'failed';
    }
    const rows = readClaimRates(answer.data);
    if (rows === null) {
      summary.textContent = '';
      body.replaceChildren();
      setFeedback(feedback, CLAIMS_READ_FAILED, 'error', { focus: false });
      return 'failed';
    }
    setFeedback(feedback, '');
    summary.textContent = summaryLine(rows);
    body.replaceChildren(...(rows.length === 0 ? [] : [claimTable(rows)]));
    return 'ok';
  }

  return {
    element,
    load,
    unmount() {
      disposed = true;
    },
  };
}
