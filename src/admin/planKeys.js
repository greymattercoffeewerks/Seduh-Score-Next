// The Keys section of the Plan panel (spec 3.5, D-G11): every capability the platform can gate, whether it is dark or
// enforced, what turning it on would do BEFORE it is turned on (admin_gating_preview), and the flip itself
// (admin_set_key_enforced, audited). Turning a key on is only offered after its preview and needs the preview's count, so
// it cannot be done blind; turning it off is one confirmed step. This file never flips anything by itself.
import { el, setBusyDisabled } from '../core/dom.js';
import { statusMark } from '../core/vocabulary.js';
import { isGateRefusal } from './gate.js';
import { SLOW_MESSAGE } from './gate.js';
import { describeAdminError } from './adminErrors.js';
import { plural, formatDateTime } from './format.js';
import { tierLabel, keyRuleText, keyName, keyNote, keyGroup, KEY_GROUPS } from './planFormat.js';
import { textInput } from './formParts.js';
import { ask, confirmAction, failureMessage, ALWAYS } from './planParts.js';
import { feedbackRegion, setFeedback } from './screenParts.js';

const PREVIEW_ROWS = 20;
const FLIP_UNKNOWN =
  'We could not confirm whether the key was changed. Reload the page to see its state before trying again.';

function previewList(preview) {
  const orgs = Array.isArray(preview?.organisations) ? preview.organisations : [];
  if (orgs.length === 0) return null;
  const shown = orgs.slice(0, PREVIEW_ROWS);
  const list = el(
    'ul',
    { className: 'adm-members', attrs: { role: 'list' } },
    shown.map((org) =>
      el('li', { className: 'adm-member' }, [
        el('span', { className: 'adm-member-email', text: String(org.name ?? '') }),
        el('span', { className: 'adm-role', text: tierLabel(org.tier) }),
        el('span', { className: 'adm-muted', text: detailText(org.detail) }),
      ]),
    ),
  );
  const more =
    preview.would_lose > shown.length
      ? el('p', {
          className: 'adm-muted',
          text: `Showing ${shown.length} of ${preview.would_lose}.`,
        })
      : null;
  return el('div', {}, [list, more].filter(Boolean));
}

// The documented extras of a preview row, in words; anything else in `detail` is not drawn.
function detailText(detail) {
  const bits = [];
  if (Number.isInteger(detail?.event_grants) && detail.event_grants > 0)
    bits.push(`${plural(detail.event_grants, 'single-event plan')} (not counted here)`);
  if (Number.isInteger(detail?.over_limit_events) && detail.over_limit_events > 0)
    bits.push(`${plural(detail.over_limit_events, 'event')} already over the limit`);
  if (Number.isInteger(detail?.open_events))
    bits.push(`${plural(detail.open_events, 'event')} still open`);
  if (Number.isInteger(detail?.locked_events))
    bits.push(`${plural(detail.locked_events, 'event')} past the end of the Per-event window`);
  return bits.join(' · ');
}

const RECENT_SHOWN = 5;
const RECENT_ASKED = 100;
const KEY_ACTIONS = Object.freeze({
  'gating.key_enforced': 'turned on',
  'gating.key_relaxed': 'turned off',
});

export function keysSection({ ctx, onGateRefused, mayTakeFocus, reload, writes = ALWAYS }) {
  const feedback = feedbackRegion();
  const body = el('div', { className: 'adm-panel-body' });
  const node = el('section', { className: 'adm-section' }, [
    el('h2', { text: 'Keys' }),
    el('p', {
      className: 'adm-muted',
      text: 'A key is a rule that says which plan can do what. A rule that is off changes nothing: everyone keeps today’s behaviour. To turn one on, check who it would affect first, then confirm.',
    }),
    feedback,
    body,
  ]);

  function keyCard(key) {
    const enforced = key.enforced === true;
    const name = keyName(key.key);
    // what a preview row costs an organisation: a limit it would hit, or access it would lose
    const costWords = key.kind === 'cap' ? 'be held to the limit' : 'lose access';
    const status = el('p', { className: 'adm-key-status' }, [
      statusMark(
        enforced ? 'live' : 'queued',
        enforced ? 'On: the rule applies' : 'Off: nothing changes yet',
        { className: 'adm-badge' },
      ),
      el('span', { className: 'adm-muted', text: keyRuleText(key) }),
    ]);
    const preview = el('div', { className: 'adm-key-preview', attrs: { 'aria-live': 'polite' } });
    const actions = el('div', { className: 'adm-actions' });
    const card = el(
      'li',
      { className: 'card adm-key' },
      [
        el('h4', { text: name }),
        name === String(key.key ?? '')
          ? null
          : el('p', { className: 'adm-muted adm-key-id', text: String(key.key ?? '') }),
        status,
        key.note ? el('p', { className: 'adm-muted', text: keyNote(key.note) }) : null,
        actions,
        preview,
      ].filter(Boolean),
    );

    const flip = (enforcedNext, count) =>
      ask(ctx, 'admin_set_key_enforced', {
        p_key: key.key,
        p_enforced: enforcedNext,
        p_confirm: count,
      });

    if (enforced) {
      actions.appendChild(
        confirmAction({
          label: 'Turn off',
          subject: name,
          question: `Turn off “${name}”? Everyone keeps today’s behaviour again at once.`,
          confirmLabel: 'Turn off',
          workingLabel: 'Turning off…',
          unknown: FLIP_UNKNOWN,
          run: () => flip(false, null),
          onDone: reload,
          onGateRefused,
          mayTakeFocus,
          writes,
          successMessage: `“${name}” is turned off.`,
        }),
      );
      return card;
    }

    const previewButton = el('button', {
      className: 'btn btn-outline tap-target',
      text: 'Check who it would affect',
      attrs: { type: 'button', 'aria-label': `Check who it would affect: ${name}` },
    });
    let busy = false;
    previewButton.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      setBusyDisabled(previewButton, true);
      previewButton.textContent = 'Checking…';
      previewButton.setAttribute('aria-label', `Checking: ${name}`);
      const answer = await ask(ctx, 'admin_gating_preview', { p_key: key.key });
      if (!card.isConnected) return;
      busy = false;
      setBusyDisabled(previewButton, false);
      previewButton.textContent = 'Check who it would affect';
      previewButton.setAttribute('aria-label', `Check who it would affect: ${name}`);
      if (answer.error) {
        if (isGateRefusal(answer.error)) return onGateRefused();
        preview.replaceChildren(
          el('p', {
            className: 'form-field-error',
            text: answer.error.timedOut ? SLOW_MESSAGE : describeAdminError(answer.error),
          }),
        );
        return;
      }
      const count = Number.isInteger(answer.data?.would_lose) ? answer.data.would_lose : null;
      if (count === null) {
        preview.replaceChildren(
          el('p', { className: 'form-field-error', text: describeAdminError({}) }),
        );
        return;
      }
      const summary = el('p', {
        text:
          count === 0
            ? 'If you turned this on now, nobody would lose anything.'
            : `If you turned this on now, ${plural(count, 'organisation')} would ${costWords}.`,
        attrs: { tabindex: '-1' },
      });
      const turnOn = confirmAction({
        label: 'Turn on',
        subject: name,
        question: `Turn on “${name}” now? ${keyRuleText(key)}. ${count === 0 ? 'Nobody loses anything today.' : `${plural(count, 'organisation')} would ${costWords} today.`}`,
        confirmLabel: 'Turn on',
        workingLabel: 'Turning on…',
        unknown: FLIP_UNKNOWN,
        // the count is the one the preview showed: if the world moved since, the database refuses (confirm_mismatch)
        run: () => flip(true, count),
        onDone: reload,
        onGateRefused,
        mayTakeFocus,
        writes,
        successMessage: `“${name}” is turned on.`,
        className: 'btn btn-primary tap-target',
      });
      preview.replaceChildren(
        summary,
        previewList(answer.data) ?? document.createDocumentFragment(),
        turnOn,
      );
      if (mayTakeFocus()) summary.focus();
    });
    actions.appendChild(previewButton);
    return card;
  }

  // The last few key changes from the audit log (an existing audited read; this panel adds no function), newest first. A key
  // that is on, whose latest change was turning it on, can be turned off again here: the same one confirmed step as on its
  // card (admin_set_key_enforced), so this is a shortcut, not a new power. If the log cannot be read the strip says so and
  // the keys still work.
  async function recentStrip(keys) {
    const section = el('section', { className: 'adm-section adm-key-recent' }, [
      el('h3', { text: 'Recently changed' }),
    ]);
    const answer = await ask(ctx, 'admin_list_audit', { p_limit: RECENT_ASKED });
    if (answer.error) {
      if (isGateRefusal(answer.error)) {
        onGateRefused();
        return document.createDocumentFragment();
      }
      section.append(
        el('p', { className: 'adm-muted', text: 'The change history could not be loaded.' }),
      );
      return section;
    }
    const byId = new Map(keys.map((k) => [k.key, k]));
    const changes = (Array.isArray(answer.data) ? answer.data : [])
      .filter(
        (e) =>
          Object.hasOwn(KEY_ACTIONS, e?.action) &&
          typeof e?.detail?.key === 'string' &&
          byId.has(e.detail.key),
      )
      .slice(0, RECENT_SHOWN);
    if (changes.length === 0) {
      section.append(
        el('p', { className: 'adm-muted', text: 'No key change in the latest 100 audit entries.' }),
      );
      return section;
    }
    const latest = new Set();
    const list = el(
      'ul',
      { className: 'adm-org-list', attrs: { role: 'list' } },
      changes.map((entry) => {
        const id = entry.detail.key;
        const key = byId.get(id);
        const name = keyName(id);
        const first = !latest.has(id);
        latest.add(id);
        const by = entry.actor_email ? ` · by ${entry.actor_email}` : '';
        const row = el('li', { className: 'adm-member' }, [
          el('span', {
            className: 'adm-member-email',
            text: `${name} ${KEY_ACTIONS[entry.action]}`,
          }),
          el('span', { className: 'adm-muted', text: `${formatDateTime(entry.at)}${by}` }),
        ]);
        if (first && entry.action === 'gating.key_enforced' && key.enforced === true) {
          row.append(
            confirmAction({
              label: 'Undo',
              subject: name,
              question: `Undo: turn “${name}” off again? Everyone keeps today’s behaviour again at once.`,
              confirmLabel: 'Turn off',
              workingLabel: 'Turning off…',
              unknown: FLIP_UNKNOWN,
              run: () =>
                ask(ctx, 'admin_set_key_enforced', {
                  p_key: id,
                  p_enforced: false,
                  p_confirm: null,
                }),
              onDone: reload,
              onGateRefused,
              mayTakeFocus,
              writes,
              successMessage: `“${name}” is turned off.`,
            }),
          );
        }
        return row;
      }),
    );
    section.append(list);
    return section;
  }

  async function load() {
    setFeedback(feedback, '');
    body.replaceChildren(el('p', { className: 'adm-muted', text: 'Loading the keys…' }));
    const answer = await ask(ctx, 'admin_list_keys');
    if (!node.isConnected && !body.isConnected) return;
    if (answer.error) {
      if (isGateRefusal(answer.error)) return onGateRefused();
      body.replaceChildren();
      setFeedback(
        feedback,
        failureMessage(answer.error, answer.error.timedOut ? SLOW_MESSAGE : describeAdminError({})),
        'error',
        {
          focus: false,
        },
      );
      return;
    }
    const keys = Array.isArray(answer.data) ? answer.data : [];
    const recent = await recentStrip(keys);
    if (!node.isConnected && !body.isConnected) return;
    const entries = keys.map((key) => ({
      card: keyCard(key),
      haystack: `${keyName(key.key)} ${key.key ?? ''} ${keyNote(key.note)}`.toLowerCase(),
    }));
    const groups = KEY_GROUPS.map((title) => {
      const mine = keys
        .map((key, i) => (keyGroup(key.key) === title ? entries[i] : null))
        .filter(Boolean);
      if (mine.length === 0) return null;
      const list = el(
        'ul',
        { className: 'adm-org-list', attrs: { role: 'list' } },
        mine.map((e) => e.card),
      );
      return {
        section: el('section', { className: 'adm-key-group' }, [el('h3', { text: title }), list]),
        mine,
      };
    }).filter(Boolean);
    const searchInput = textInput('adm-key-search');
    const count = el('p', {
      className: 'adm-muted',
      attrs: { role: 'status', 'aria-live': 'polite' },
    });
    function applyFilter() {
      const q = searchInput.value.trim().toLowerCase();
      let shown = 0;
      for (const entry of entries) {
        const hit = !q || entry.haystack.includes(q);
        entry.card.hidden = !hit;
        if (hit) shown += 1;
      }
      for (const g of groups) g.section.hidden = g.mine.every((e) => e.card.hidden);
      count.textContent = !q
        ? ''
        : shown === 0
          ? 'No key matches that. Clear the search to see them all.'
          : `Showing ${shown} of ${entries.length} keys.`;
    }
    searchInput.addEventListener('input', applyFilter);
    body.replaceChildren(
      el('div', { className: 'form-field' }, [
        el('label', {
          className: 'form-field-label',
          text: 'Find a key',
          attrs: { for: 'adm-key-search' },
        }),
        searchInput,
      ]),
      count,
      recent,
      ...groups.map((g) => g.section),
    );
  }

  return { node, load };
}
