// The top bar's search (spec 6.2). It finds an organisation by name or link name from the list the console loads
// (once, on first use), and looks an account up by its EXACT email on Enter only, never as you type, so the box cannot
// be used to guess who has an account. `/` focuses it (not while typing in a field). Nothing typed goes in the URL.
// A Seduh number (digits only) is looked up exactly, on Enter only, and opens that person whenever the number belongs to an open
// account (D-A4 as amended 2026-12-28: an exact number only; there is still no list and no search by name). A number nobody
// holds, a closed account and a number with no account get the same answer. A combobox: the field owns focus, options are chosen with the
// arrow keys and Enter, or pressed.
import { el, svgEl } from '../core/dom.js';
import { isEmailShaped } from '../core/email.js';
import { ask } from './panelRequest.js';
import { isGateRefusal } from './gate.js';
import { describeAdminError } from './adminErrors.js';
import { UUID } from './ids.js';
import { plural } from './format.js';

export const PLACEHOLDER = 'Organisation, link name, exact Seduh number or exact email';
export const NUMBER_NOT_FOUND = 'No Seduh ID has that number.';
const MAX_RESULTS = 6;

// Organisations whose name or link name contains the query (case-insensitive), name matches first.
export function matchOrgs(orgs, query, limit = MAX_RESULTS) {
  const wanted = String(query ?? '')
    .trim()
    .toLowerCase();
  if (!wanted || !Array.isArray(orgs)) return [];
  const rows = [];
  for (const org of orgs) {
    if (!UUID.test(String(org?.org_id ?? ''))) continue;
    const name = String(org.name ?? '');
    const slug = String(org.slug ?? '');
    const inName = name.toLowerCase().includes(wanted);
    const inSlug = slug.toLowerCase().includes(wanted);
    if (inName || inSlug) rows.push({ id: org.org_id, name, slug, tier: inName ? 0 : 1 });
  }
  rows.sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name));
  return rows.slice(0, limit);
}

// A Seduh number as typed: digits only, a whole number the database can take (it is an integer).
export function seduhNumberOf(text) {
  const t = String(text ?? '').trim();
  if (!/^\d{1,9}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 ? n : null;
}

export function isTypingTarget(target) {
  const tag = target?.tagName;
  return (
    tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable === true
  );
}

export function mountSearch({ ctx, navigate = (hash) => (window.location.hash = hash) }) {
  const input = el('input', {
    className: 'field-input adm-search-input',
    attrs: {
      type: 'search',
      id: 'adm-search',
      role: 'combobox',
      'aria-label': 'Search',
      'aria-autocomplete': 'list',
      'aria-expanded': 'false',
      'aria-controls': 'adm-search-list',
      autocomplete: 'off',
      spellcheck: 'false',
      placeholder: PLACEHOLDER,
    },
  });
  const list = el('ul', {
    className: 'adm-search-list',
    id: 'adm-search-list',
    attrs: { role: 'listbox', 'aria-label': 'Search results' },
  });
  // What is drawn; the announcer below is what is read out.
  const note = el('p', { className: 'adm-search-note' });
  // The words are also in a live region that is always in the page: one that appears already holding its text is
  // often not announced.
  const announcer = el('p', {
    className: 'sr-only',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });
  const popup = el('div', { className: 'adm-search-popup' }, [list, note]);
  popup.hidden = true;
  const icon = svgEl('svg', {
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.6',
    class: 'adm-search-icon',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  icon.append(
    svgEl('circle', { cx: '7', cy: '7', r: '5' }),
    svgEl('path', { d: 'm11 11 3.5 3.5' }),
  );
  const node = el('div', { className: 'adm-search', attrs: { role: 'search' } }, [
    icon,
    input,
    el('span', { className: 'adm-search-kbd', text: '/', attrs: { 'aria-hidden': 'true' } }),
    popup,
    announcer,
  ]);

  let orgs = null; // null: not asked yet; false: failed; array: loaded
  let loading = null;
  let results = [];
  let active = -1;
  let seq = 0;
  let moved = false; // the operator chose a result with the arrow keys

  async function loadOrgs() {
    if (Array.isArray(orgs)) return;
    if (!loading) {
      loading = ask(ctx, 'admin_list_orgs').then(({ data, error }) => {
        loading = null;
        if (error) {
          if (isGateRefusal(error)) return;
          orgs = false;
          return;
        }
        orgs = Array.isArray(data) ? data : [];
      });
    }
    await loading;
  }

  function setActive(index) {
    active = index;
    [...list.children].forEach((item, i) =>
      item.setAttribute('aria-selected', String(i === index)),
    );
    if (index >= 0) input.setAttribute('aria-activedescendant', list.children[index].id);
    else input.removeAttribute('aria-activedescendant');
  }

  function render() {
    list.replaceChildren(
      ...results.map((row, i) => {
        const item = el(
          'li',
          {
            className: 'adm-search-option',
            id: `adm-search-opt-${i}`,
            attrs: { role: 'option', 'aria-selected': 'false' },
          },
          [
            el('span', { className: 'adm-search-name', text: row.name }),
            el('code', { className: 'adm-search-slug', text: row.slug }),
          ],
        );
        // mousedown, not click: the field must not lose focus (and close the list) before the press lands
        item.addEventListener('mousedown', (event) => event.preventDefault());
        item.addEventListener('click', () => open(row));
        return item;
      }),
    );
    popup.hidden = results.length === 0 && !note.textContent;
    input.setAttribute('aria-expanded', String(results.length > 0));
    setActive(results.length > 0 ? 0 : -1);
  }

  function say(message) {
    note.textContent = message;
    announcer.textContent = message;
    popup.hidden = results.length === 0 && !message;
  }

  function close() {
    seq += 1;
    results = [];
    list.replaceChildren();
    note.textContent = '';
    announcer.textContent = '';
    popup.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function open(row) {
    navigate(`#/orgs/${row.id}`);
    input.value = '';
    close();
    input.blur();
  }

  async function onInput() {
    const mine = (seq += 1);
    moved = false;
    note.textContent = '';
    if (!input.value.trim()) return close();
    await loadOrgs();
    if (mine !== seq) return;
    if (orgs === false) {
      results = [];
      render();
      say('Could not load organisations to search.');
      return;
    }
    results = matchOrgs(orgs, input.value);
    render();
    if (results.length === 0)
      say(
        isEmailShaped(input.value.trim())
          ? 'Press Enter to look up this email.'
          : seduhNumberOf(input.value) !== null
            ? 'Press Enter to look up this Seduh number.'
            : 'No organisation matches.',
      );
  }

  async function lookUpEmail() {
    const email = input.value.trim();
    const mine = (seq += 1);
    say('Looking up…');
    const answer = await ask(ctx, 'admin_find_user', { p_email: email });
    if (mine !== seq) return;
    results = [];
    render();
    if (answer.error) {
      if (isGateRefusal(answer.error)) return close();
      say(answer.error.timedOut ? 'Taking too long. Try again.' : describeAdminError(answer.error));
      return;
    }
    const row = Array.isArray(answer.data) ? answer.data[0] : null;
    if (!row) return say('No active account matches that. Check the email.');
    const count = Number.isInteger(row.org_count) ? row.org_count : 0;
    say(
      `Account ${String(row.email ?? email)}: ${count > 0 ? `in ${plural(count, 'organisation')}` : 'not in any organisation yet'}.`,
    );
  }

  async function lookUpNumber(number) {
    const mine = (seq += 1);
    say('Looking up…');
    const answer = await ask(ctx, 'admin_identity_find_number', { p_number: number });
    if (mine !== seq) return;
    results = [];
    render();
    if (answer.error) {
      if (isGateRefusal(answer.error)) return close();
      say(answer.error.timedOut ? 'Taking too long. Try again.' : describeAdminError(answer.error));
      return;
    }
    const id = Array.isArray(answer.data) ? answer.data[0]?.identity_id : null;
    if (!UUID.test(String(id ?? ''))) return say(NUMBER_NOT_FOUND);
    navigate(`#/seduh-id/person/${id}`);
    input.value = '';
    close();
    input.blur();
  }

  input.addEventListener('focus', () => {
    loadOrgs();
  });
  input.addEventListener('input', onInput);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' && results.length > 0) {
      event.preventDefault();
      moved = true;
      setActive((active + 1) % results.length);
    } else if (event.key === 'ArrowUp' && results.length > 0) {
      event.preventDefault();
      moved = true;
      setActive((active - 1 + results.length) % results.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      // digits are a Seduh number unless the operator picked an organisation with the arrow keys
      if (seduhNumberOf(input.value) !== null && !moved) lookUpNumber(seduhNumberOf(input.value));
      else if (active >= 0 && results[active]) open(results[active]);
      else if (isEmailShaped(input.value.trim())) lookUpEmail();
    } else if (event.key === 'Escape' && !popup.hidden) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  input.addEventListener('blur', () => close());

  function onSlash(event) {
    if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
    if (isTypingTarget(event.target)) return;
    event.preventDefault();
    input.focus();
  }
  document.addEventListener('keydown', onSlash);

  return {
    node,
    input,
    destroy() {
      seq += 1;
      document.removeEventListener('keydown', onSlash);
    },
  };
}
