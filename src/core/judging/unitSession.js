import { el } from '../dom.js';
import { getSupabase } from '../supabaseClient.js';
import { button } from './judgingControls.js';
import { SEAT_LABELS } from './sheetLibrary.js';
import { mountJudgingReview } from './reviewSession.js';

// Step 2 of judging, for ONE match (or round, heat: any "unit" a format names): open it for judging, watch who has
// submitted, optionally stop scoring, then hand over to review. The unit is named by the format's own key
// (`kind` + `id`), exactly as `judge_unit_open` takes it. Points are never shown here: progress carries none.
//
// `unit` = { kind, id, title, subjects: [{ key, label }] }. Not linked from any competition screen.
export function mountJudgingUnit(
  root,
  { orgId, eventId, unit, client = getSupabase(), onConfirmed } = {},
) {
  const notice = el('p', { attrs: { role: 'status', 'aria-live': 'polite' } });
  const view = el('div', { className: 'judge-controls' });
  root.replaceChildren(el('section', { className: 'judge-controls' }, [notice, view]));
  let busy = false;
  // After a screen change the focused control is gone: move focus to the new heading so keyboard and screen-reader
  // users land at the top of what they now have.
  function focusHeading() {
    const heading = view.querySelector('h2');
    heading?.setAttribute('tabindex', '-1');
    heading?.focus();
  }

  async function rpc(name, args) {
    const { data, error } = await client.rpc(name, { p_org_id: orgId, ...args });
    if (error || !data) throw error ?? new Error('no data');
    return data;
  }
  async function run(task) {
    if (busy) return;
    busy = true;
    notice.textContent = 'Updating…';
    try {
      notice.textContent = (await task()) ?? '';
    } catch (error) {
      notice.textContent =
        error?.hint === 'config_missing'
          ? 'Set up the score sheets first.'
          : 'Could not confirm. Refresh before trying again.';
    } finally {
      busy = false;
    }
  }

  function notOpened() {
    view.replaceChildren(
      el('section', { className: 'card judge-controls' }, [
        el('h2', { text: unit.title }),
        el('p', { text: unit.subjects.map((s) => s.label).join(' · ') }),
        el('p', { text: 'Judges can score this match once you open it for judging.' }),
        button('Open this match for judging', () =>
          run(async () => {
            await rpc('judge_unit_open', {
              p_operation_id: crypto.randomUUID(),
              p_event_id: eventId,
              p_unit_kind: unit.kind,
              p_unit_id: unit.id,
              p_title: unit.title,
              p_subjects: unit.subjects,
            });
            await load(true);
            return 'Match opened for judging.';
          }),
        ),
      ]),
    );
  }

  function seatRows(passes, progress) {
    const submitted = new Map(progress.seats.map((s) => [s.seat, s.submitted]));
    return passes
      .filter((p) => submitted.has(p.seat))
      .map((p) =>
        el('li', { className: 'judge-seat' }, [
          el('strong', { text: p.seat + ' ' + (SEAT_LABELS[p.role_key] ?? p.role_key) }),
          el('span', { text: p.judge_name }),
          el('span', { text: submitted.get(p.seat) ? 'Submitted' : 'Scoring…' }),
        ]),
      );
  }

  function opened(found, passes, progress) {
    const state = found.state;
    const bar = el('progress', {
      attrs: { max: progress.total || 1, value: progress.done },
      className: 'judge-progress',
    });
    bar.setAttribute('aria-label', 'Judges who have submitted');
    const card = el('section', { className: 'card judge-controls' }, [
      el('h2', { text: found.title }),
      el('p', {
        text:
          state === 'confirmed'
            ? 'Confirmed'
            : (state === 'locked' ? 'Scoring stopped' : 'Open for judging') +
              ' · ' +
              progress.done +
              ' of ' +
              progress.total +
              ' in',
      }),
      bar,
      el('ul', { className: 'judge-seats' }, seatRows(passes, progress)),
    ]);
    if (state !== 'confirmed') {
      card.append(
        el('p', {
          text: 'Points stay hidden until every judge has submitted. The head judge can reopen a sheet once every judge has scored every contestant; before that, give early access from the judge list.',
        }),
      );
      if (state === 'open') {
        card.append(
          button('Stop scoring', () =>
            run(async () => {
              await rpc('judge_unit_lock', {
                p_operation_id: crypto.randomUUID(),
                p_unit_id: found.id,
              });
              await load(true);
              return 'Scoring stopped.';
            }),
          ),
        );
      }
      const reviewHint = el('p', {
        text: progress.complete
          ? 'Every judge has submitted. You can review the sheets.'
          : 'Review unlocks when all ' + progress.total + ' judges have submitted.',
      });
      reviewHint.id = 'judge-review-hint';
      const review = button('Review sheets', () =>
        mountJudgingReview(root, {
          orgId,
          eventId,
          unit: found,
          client,
          onConfirmed,
          onBack: () => run(() => load(true)),
        }),
      );
      review.disabled = !progress.complete;
      review.setAttribute('aria-describedby', 'judge-review-hint');
      card.append(
        reviewHint,
        button('Refresh', () => run(() => load(true).then(() => 'Updated.'))),
        review,
      );
    }
    view.replaceChildren(card);
  }

  async function load(moveFocus = false) {
    const { unit: found } = await rpc('judge_unit_find', {
      p_event_id: eventId,
      p_unit_kind: unit.kind,
      p_unit_id: unit.id,
    });
    if (!found) {
      notOpened();
      if (moveFocus) focusHeading();
      return;
    }
    const [{ rows }, progress] = await Promise.all([
      rpc('judge_list_passes', { p_event_id: eventId }),
      rpc('judge_progress', { p_unit_id: found.id }),
    ]);
    opened(found, rows, progress);
    if (moveFocus) focusHeading();
  }
  return run(load);
}
