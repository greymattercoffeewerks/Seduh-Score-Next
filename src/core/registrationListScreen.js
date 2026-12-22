// The organiser's Registrations list (#/events/<id>/registration): who has registered, the fee tick with its date
// (the organiser's own note: Seduh Score takes no payment), withdraw and restore, send the email again. A row's
// status is DERIVED (core/registrationGate.js), never stored: ready, awaiting payment, lapsed, on roster, withdrawn.
// Only a ready registration may be seeded onto the roster; the seeding itself is format-specific, so the composition
// root passes `seedRegistration(row, event)` and the button shows only when it is given.
import { el, setFeedback, setBusyDisabled, withFocusPreservation } from './dom.js';
import { getSupabase } from './supabaseClient.js';
import { findEvent } from './events.js';
import { renderStatusBand } from './statusBand.js';
import { countryName } from './country.js';
import { normaliseReference } from './registrationRef.js';
import { statusMark } from './vocabulary.js';
import { canSeedToRoster } from './registrationGate.js';
import { buildCsv, downloadCsv } from './export.js';
import { buildRegistrationsTable } from './registrationExport.js';
import { appendPlansLink } from './plansLink.js';
import {
  loadRegistrationSettings,
  listRegistrations,
  setRegistrationFee,
  setRegistrationWithdrawn,
  renameRegistration,
  resendRegistrationEmail,
  describeRegistrationError,
  registrantName,
  holdsPlace,
  statusOf,
  STATUS_LABEL,
  registrationFormUrl,
} from './registrationApi.js';

// Pure. Rows matching a search box (reference, name, team, email) and a status filter ('' = all).
export function filterRows(
  rows,
  settings,
  { query = '', status = '' },
  now = Date.now(),
  titleKey = 'name',
) {
  const q = query.trim().toLowerCase();
  const ref = normaliseReference(query);
  return rows.filter((r) => {
    if (status && statusOf(r, settings, now).status !== status) return false;
    if (!q) return true;
    if (ref && r.reference === ref) return true;
    return [
      r.reference.toLowerCase(),
      registrantName(r, titleKey).toLowerCase(),
      (r.email ?? '').toLowerCase(),
    ].some((s) => s.includes(q));
  });
}

// Today on the organiser's own clock as YYYY-MM-DD (not UTC: in Brunei, before 8 am UTC is still yesterday).
export function todayLocal(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

// The vocabulary's mark for each derived status (shape and label, never colour alone).
const MARK = {
  ready: 'done',
  on_roster: 'done',
  awaiting_payment: 'queued',
  lapsed: 'attention',
  withdrawn: 'offline',
};

function statusText(s) {
  if (s.status === 'awaiting_payment' && s.hoursLeft != null)
    return `${STATUS_LABEL.awaiting_payment}, ${s.hoursLeft}h left`;
  return STATUS_LABEL[s.status];
}

export async function mountRegistrationListScreen(
  root,
  {
    eventId,
    orgSlug,
    specFor = () => null,
    seedRegistration = null,
    client = getSupabase(),
    signal,
    now = () => Date.now(),
  } = {},
) {
  root.replaceChildren();
  const page = el('main', { className: 'screen-container reg-list' });
  root.appendChild(page);
  page.appendChild(el('p', { text: 'Loading…', attrs: { role: 'status' } }));

  let event;
  let settings = null;
  let rows = [];
  const view = { query: '', status: '' };
  let renameOpen = null; // the id of the registration whose rename form is open
  const feedback = el('p', { className: 'screen-feedback', attrs: { role: 'status' } });

  async function reload() {
    [settings, rows] = await Promise.all([
      loadRegistrationSettings(client, eventId),
      listRegistrations(client, eventId),
    ]);
  }
  try {
    event = await findEvent(eventId, client);
    await reload();
  } catch {
    page.replaceChildren(
      el('p', {
        className: 'screen-feedback',
        text: 'Could not load registrations. Refresh and try again.',
        attrs: { role: 'alert' },
      }),
    );
    return { unmount() {} };
  }
  if (signal?.aborted) return { unmount() {} };
  // What the event's field list says names a registration, and which member field to show (format-driven).
  const spec = specFor(event.format);
  const titleKey = spec?.titleKey ?? 'name';
  const memberKey = spec?.members?.fields.find((f) => f.type === 'text')?.key ?? 'name';

  async function act(button, work, done) {
    if (button.getAttribute('aria-busy') === 'true') return;
    setBusyDisabled(button, true);
    setFeedback(feedback, 'Working…');
    try {
      await work();
      await reload();
      setFeedback(feedback, done, 'success');
      draw();
    } catch (err) {
      setFeedback(feedback, describeRegistrationError(err), 'error');
      appendPlansLink(feedback, err);
      // put the screen back to what is stored (a tick that did not save must not stay ticked), keeping focus
      draw();
    }
  }

  function card(row) {
    const s = statusOf(row, settings, now());
    const paid = Boolean(row.fee_received_on);
    const members = Array.isArray(row.members)
      ? row.members.map((m) => m[memberKey]).filter(Boolean)
      : [];
    const feeBox = el('input', {
      attrs: {
        type: 'checkbox',
        id: `fee-${row.id}`,
        'aria-label': `Fee received from ${registrantName(row, titleKey)}`,
        'data-focus-key': `${row.id}:fee`,
      },
    });
    feeBox.checked = paid;
    const date = el('input', {
      className: 'field-input reg-date',
      attrs: {
        type: 'date',
        'aria-label': `Date fee received from ${registrantName(row, titleKey)}`,
        max: todayLocal(),
        'data-focus-key': `${row.id}:date`,
      },
    });
    date.value = row.fee_received_on ?? todayLocal();
    feeBox.addEventListener('change', () =>
      act(
        feeBox,
        () =>
          setRegistrationFee(
            client,
            event.org_id,
            row.id,
            feeBox.checked ? date.value || todayLocal() : null,
          ),
        feeBox.checked ? 'Fee marked received.' : 'Fee tick removed.',
      ),
    );
    date.addEventListener('change', () => {
      if (feeBox.checked && date.value)
        act(
          date,
          () => setRegistrationFee(client, event.org_id, row.id, date.value),
          'Date saved.',
        );
    });
    const withdrawn = Boolean(row.withdrawn_at);
    const withdraw = el('button', {
      className: 'btn btn-outline',
      text: withdrawn ? 'Restore' : 'Withdraw',
      attrs: { type: 'button', 'data-focus-key': `${row.id}:withdraw` },
    });
    withdraw.addEventListener('click', () =>
      act(
        withdraw,
        () => setRegistrationWithdrawn(client, event.org_id, row.id, !withdrawn),
        withdrawn ? 'Restored.' : 'Withdrawn.',
      ),
    );
    const resend = el('button', {
      className: 'btn btn-outline',
      text: 'Send email again',
      attrs: { type: 'button', 'data-focus-key': `${row.id}:resend` },
    });
    resend.addEventListener('click', async () => {
      if (resend.getAttribute('aria-busy') === 'true') return;
      setBusyDisabled(resend, true);
      const r = await resendRegistrationEmail(client, event.org_id, row.id);
      setBusyDisabled(resend, false);
      setFeedback(feedback, r.ok ? 'Email sent again.' : r.message, r.ok ? 'success' : 'error');
    });
    const actions = [withdraw, resend];
    if (!row.on_roster_at) {
      const rename = el('button', {
        className: 'btn btn-outline',
        text: 'Rename',
        attrs: {
          type: 'button',
          'aria-label': `Rename ${registrantName(row, titleKey)}`,
          'data-focus-key': `${row.id}:rename`,
        },
      });
      rename.addEventListener('click', () => {
        renameOpen = row.id;
        draw();
        list.querySelector(`[data-focus-key="${row.id}:rename-input"]`)?.focus();
      });
      actions.push(rename);
    }
    if (seedRegistration && canSeedToRoster(s.status)) {
      const seed = el('button', {
        className: 'btn btn-primary',
        text: 'Seed to roster',
        attrs: { type: 'button', 'data-focus-key': `${row.id}:seed` },
      });
      seed.addEventListener('click', () =>
        act(seed, () => seedRegistration(row, event), 'Added to the roster.'),
      );
      actions.unshift(seed);
    }
    const renameBox = renameOpen === row.id && !row.on_roster_at ? renameForm(row) : null;
    return el('li', { className: 'card reg-row', attrs: { 'data-status': s.status } }, [
      el('div', { className: 'reg-row-head' }, [
        el('strong', { className: 'reg-ref-code', text: row.reference }),
        statusMark(MARK[s.status], statusText(s), { light: true }),
      ]),
      el('p', { className: 'reg-name', text: registrantName(row, titleKey) }),
      el('p', {
        className: 'form-field-hint',
        text: [
          countryName(row.contact?.country),
          row.email,
          members.length ? members.join(', ') : null,
        ]
          .filter(Boolean)
          .join(' · '),
      }),
      el('div', { className: 'reg-fee-row' }, [
        el('label', { className: 'reg-fee-label', attrs: { for: feeBox.id } }, [
          feeBox,
          el('span', { text: 'Fee received' }),
        ]),
        date,
      ]),
      ...(renameBox ? [renameBox] : []),
      el('div', { className: 'reg-actions' }, actions),
    ]);
  }

  // The inline "Rename" form: the name a registration is known by (the team name for BTC), e.g. to fix a clash.
  function renameForm(row) {
    const input = el('input', {
      className: 'field-input',
      attrs: {
        type: 'text',
        maxlength: '200',
        'aria-label': `New name for ${registrantName(row, titleKey)}`,
        'data-focus-key': `${row.id}:rename-input`,
      },
    });
    input.value = registrantName(row, titleKey);
    const save = el('button', {
      className: 'btn btn-primary',
      text: 'Save name',
      attrs: { type: 'submit', 'data-focus-key': `${row.id}:rename-save` },
    });
    const cancel = el('button', {
      className: 'btn btn-outline',
      text: 'Cancel',
      attrs: { type: 'button', 'data-focus-key': `${row.id}:rename-cancel` },
    });
    cancel.addEventListener('click', () => {
      renameOpen = null;
      draw();
    });
    const form = el('form', { className: 'reg-rename', attrs: { 'aria-label': 'Rename' } }, [
      input,
      el('div', { className: 'reg-actions' }, [save, cancel]),
    ]);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) {
        setFeedback(feedback, 'Type a name first.', 'error');
        return;
      }
      if (save.getAttribute('aria-busy') === 'true') return;
      setBusyDisabled(save, true);
      setFeedback(feedback, 'Working…');
      try {
        await renameRegistration(client, event.org_id, row.id, name);
        renameOpen = null;
        await reload();
        setFeedback(feedback, 'Name changed. You can seed it now.', 'success');
        draw();
      } catch (err) {
        // keep the form (and what was typed) on screen so the organiser can edit and try again
        setBusyDisabled(save, false);
        setFeedback(feedback, describeRegistrationError(err), 'error');
        appendPlansLink(feedback, err);
      }
    });
    return form;
  }

  const list = el('ul', { className: 'reg-cards' });
  const heading = el('h1', { text: 'Registrations', attrs: { tabindex: '-1' } });
  const count = el('p');
  const search = el('input', {
    className: 'field-input',
    attrs: {
      type: 'search',
      'aria-label': 'Search by reference, name or email',
      placeholder: 'Search by reference, name or email',
    },
  });
  const statusSel = el(
    'select',
    { className: 'field-input', attrs: { 'aria-label': 'Filter by status' } },
    [
      el('option', { text: 'All statuses', attrs: { value: '' } }),
      ...Object.entries(STATUS_LABEL).map(([v, l]) =>
        el('option', { text: l, attrs: { value: v } }),
      ),
    ],
  );
  function drawNow() {
    const shown = filterRows(rows, settings, view, now(), titleKey);
    const holding = rows.filter((r) => holdsPlace(r, settings, now())).length;
    count.textContent = settings?.place_limit
      ? `${holding} of ${settings.place_limit} places taken`
      : `${rows.length} registered`;
    list.replaceChildren(
      ...(shown.length
        ? shown.map(card)
        : [
            el('li', { text: rows.length ? 'Nobody matches that.' : 'Nobody has registered yet.' }),
          ]),
    );
  }
  // Every redraw keeps keyboard focus on the same control (matched by data-focus-key), as the other screens do.
  function draw() {
    withFocusPreservation(list, drawNow);
  }
  search.addEventListener('input', () => {
    view.query = search.value;
    draw();
  });
  statusSel.addEventListener('change', () => {
    view.status = statusSel.value;
    draw();
  });

  const copy = el('button', {
    className: 'btn btn-outline',
    text: 'Copy form link',
    attrs: { type: 'button' },
  });
  copy.addEventListener('click', async () => {
    const link = registrationFormUrl(orgSlug, eventId);
    try {
      await navigator.clipboard.writeText(link);
      setFeedback(feedback, 'Link copied.', 'success');
    } catch {
      setFeedback(feedback, `Copy this link: ${link}`);
    }
  });
  // Seed every ready registration, one after another, by the same rule as the single button (the database refuses a
  // registration that is not ready or whose name is taken). A refusal skips that registration and the rest go on; the
  // summary names each one skipped and why, so a clash can be fixed with Rename and seeded again.
  const seedAll = seedRegistration
    ? el('button', {
        className: 'btn btn-primary',
        text: 'Seed all ready',
        attrs: { type: 'button' },
      })
    : null;
  seedAll?.addEventListener('click', async () => {
    if (seedAll.getAttribute('aria-busy') === 'true') return;
    const ready = rows.filter((r) => canSeedToRoster(statusOf(r, settings, now()).status));
    if (!ready.length) {
      setFeedback(feedback, 'Nothing is ready to seed.');
      return;
    }
    setBusyDisabled(seedAll, true);
    let added = 0;
    const skipped = [];
    for (const row of ready) {
      setFeedback(feedback, `Seeding ${added + skipped.length + 1} of ${ready.length}…`);
      try {
        await seedRegistration(row, event);
        added += 1;
      } catch (err) {
        skipped.push(
          `${registrantName(row, titleKey)} (${row.reference}): ${describeRegistrationError(err)}`,
        );
      }
    }
    try {
      await reload();
    } catch {
      // the list is stale until a refresh; the summary below still says what happened
    }
    setBusyDisabled(seedAll, false);
    const done = `Added ${added} of ${ready.length} to the roster.`;
    setFeedback(
      feedback,
      skipped.length ? `${done} Skipped ${skipped.length}: ${skipped.join(' ')}` : done,
      skipped.length ? 'error' : 'success',
    );
    draw();
  });
  const exportBtn = el('button', {
    className: 'btn btn-outline',
    text: 'Download CSV',
    attrs: { type: 'button' },
  });
  exportBtn.addEventListener('click', () => {
    if (!spec) return;
    try {
      const table = buildRegistrationsTable(rows, settings, spec, now(), {
        isTest: event.is_test === true,
      });
      const slug = String(event.name ?? 'event')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40);
      downloadCsv(
        `${event.is_test === true ? 'TEST-' : ''}registrations-${slug || 'event'}.csv`,
        buildCsv(table),
      );
      setFeedback(
        feedback,
        `Downloaded ${rows.length} registration${rows.length === 1 ? '' : 's'}.`,
        'success',
      );
    } catch {
      setFeedback(feedback, 'Could not make the file. Try again.', 'error');
    }
  });
  const band = renderStatusBand(event);
  page.replaceChildren(
    ...(band ? [band] : []),
    heading,
    el('p', { text: event.name }),
    count,
    el(
      'div',
      { className: 'reg-toolbar' },
      [
        el('a', {
          className: 'btn btn-outline',
          text: settings ? 'Registration setup' : 'Set up registration',
          attrs: { href: `#/events/${eventId}/registration/setup` },
        }),
        seedAll,
        copy,
        spec ? exportBtn : null,
      ].filter(Boolean),
    ),
    el('div', { className: 'reg-toolbar' }, [search, statusSel]),
    feedback,
    list,
    el('p', {
      className: 'form-field-hint',
      text: 'Fee received is your own note: tick it and set the date when your bank or QR shows the payment. Seduh Score never sees or moves the money. A registration is only ready to seed once it has no fee or the fee is ticked.',
    }),
  );
  draw();
  return { unmount() {} };
}
