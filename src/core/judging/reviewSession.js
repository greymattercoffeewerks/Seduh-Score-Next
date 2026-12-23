import { el } from '../dom.js';
import { getSupabase } from '../supabaseClient.js';
import { button } from './judgingControls.js';
import { ROLE_LABELS, SEAT_LABELS } from './sheetLibrary.js';
import { allScorable, reviewRows } from './unitTotals.js';

// Step 3: with every judge in, show each contestant's totals per sheet, then confirm. Confirming records which sheets
// were used (`judge_unit_mark_confirmed`) and closes the match for judging for good: neither an organiser nor the head
// judge can reopen a confirmed match. It publishes nothing; a competition reads the sheets itself.
//
// `unit` = the row judge_unit_find returned ({ id, title, subjects }).
export function mountJudgingReview(
  root,
  { orgId, eventId, unit, client = getSupabase(), onConfirmed, onBack } = {},
) {
  const notice = el('p', { attrs: { role: 'status', 'aria-live': 'polite' } });
  const view = el('div', { className: 'judge-controls' });
  root.replaceChildren(el('section', { className: 'judge-controls' }, [notice, view]));
  let busy = false;
  async function rpc(name, args) {
    const { data, error } = await client.rpc(name, { p_org_id: orgId, ...args });
    if (error || !data) throw error ?? new Error('no data');
    return data;
  }
  const number = (n) => (n === null ? 'Not scorable' : String(n));

  function groupBlock(group) {
    const judges = group.judges.length;
    return el('div', { className: 'judge-controls' }, [
      el('strong', { text: group.roles.map((r) => ROLE_LABELS[r] ?? r).join(' and ') }),
      el('p', {
        text:
          number(group.total) +
          ' from ' +
          judges +
          (judges === 1 ? ' judge' : ' judges') +
          (group.maximum === null ? '' : ' (up to ' + group.maximum + ' each)'),
      }),
      el('details', {}, [
        el('summary', { text: 'Each judge’s total' }),
        el(
          'ul',
          { className: 'judge-seats' },
          group.judges.map((j) =>
            el('li', { className: 'judge-seat' }, [
              el('strong', { text: j.seat + ' ' + (SEAT_LABELS[j.role] ?? j.role) }),
              el('span', { text: j.name }),
              el('span', { text: number(j.total) }),
            ]),
          ),
        ),
      ]),
    ]);
  }

  function show(rows) {
    const scorable = allScorable(rows);
    const confirm = button('Confirm these sheets', async () => {
      if (busy) return;
      busy = true;
      notice.textContent = 'Confirming…';
      try {
        await rpc('judge_unit_mark_confirmed', {
          p_operation_id: crypto.randomUUID(),
          p_unit_id: unit.id,
        });
        notice.textContent = 'Confirmed. These sheets are recorded and the match is closed.';
        confirm.disabled = true;
        notice.setAttribute('tabindex', '-1');
        notice.focus();
        onConfirmed?.(unit);
      } catch (error) {
        notice.textContent =
          error?.hint === 'not_all_in'
            ? 'Not every judge has submitted yet.'
            : 'Could not confirm. Go back and refresh before trying again.';
      } finally {
        busy = false;
      }
    });
    confirm.className = 'btn btn-primary tap-target';
    confirm.disabled = !scorable;
    if (!scorable) confirm.setAttribute('aria-describedby', 'judge-confirm-hint');
    view.replaceChildren(
      el('h2', { text: 'Review and confirm' }),
      el('p', {
        text: 'Every judge is in. Confirming closes this match for judging; a confirmed match cannot be reopened.',
      }),
      ...rows.map((row) =>
        el('section', { className: 'card judge-controls' }, [
          el('h3', { text: row.label }),
          ...row.groups.map(groupBlock),
        ]),
      ),
      ...(scorable
        ? []
        : [
            el('p', {
              attrs: { id: 'judge-confirm-hint' },
              text: 'A sheet could not be scored, so this match cannot be confirmed.',
            }),
          ]),
      el('p', { text: 'Confirming records the sheets. Nothing is published from here.' }),
      onBack ? button('Back', onBack) : el('span'),
      confirm,
    );
  }

  return (async () => {
    notice.textContent = 'Loading…';
    try {
      const [{ config }, { sheets }] = await Promise.all([
        rpc('judge_config_get', { p_event_id: eventId }),
        rpc('judge_review_sheets', { p_unit_id: unit.id }),
      ]);
      show(reviewRows(config, sheets, unit.subjects));
      notice.textContent = '';
      const heading = view.querySelector('h2');
      heading.setAttribute('tabindex', '-1');
      heading.focus();
    } catch (error) {
      notice.textContent =
        error?.hint === 'not_all_in'
          ? 'Not every judge has submitted yet.'
          : 'Could not load the sheets. Go back and refresh.';
      view.replaceChildren(onBack ? button('Back', onBack) : el('span'));
    }
  })();
}
