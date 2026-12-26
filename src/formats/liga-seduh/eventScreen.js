// Liga Seduh's organiser screen: one hub for the whole event, like Throwdown's. Before the draw it holds the brewers, the
// setup wizard (brewers, rounds, what will happen, start) and the demo loader; after it, the rounds (votes counted per cup),
// the table, late arrivals and withdrawals, and the Final.
//
// Every write goes through ./data.js (the shared outbox), so a tap made on a bad connection is kept and replayed; the
// screen shows the server's counts with the queued taps laid over (withPending). The rules live in the pure modules
// (resolveMatch, schedule, standings, finalists); the database repeats them and is the authority.
import { getSupabase } from '../../core/supabaseClient.js';
import {
  el,
  labeledField,
  revealIfOffScreen,
  setBusyDisabled,
  withFocusKeptInPlace,
} from '../../core/dom.js';
import { findEvent } from '../../core/events.js';
import { DEMO_CLEARED, describeDemoDataError, renderDemoDataCard } from '../../core/demoData.js';
import { confirmDialog } from '../../core/feedback.js';
import { setEntryWithdrawn } from '../../core/registry.js';
import {
  REGISTRATION_LIMITS,
  registerAndLink,
  phoneProblem,
  tooLongProblem,
} from '../../core/registration.js';
import { DEFAULT_COUNTRY } from '../../core/phone.js';
import { phoneCountrySelect, phoneRow } from '../../core/phoneField.js';
import { droppedErrorFor } from '../../core/outbox.js';
import { raceTimeout, DEFAULT_LOAD_TIMEOUT_MS } from '../../core/timeout.js';
import { newSeed } from '../../core/seededShuffle.js';
import { scheduleTour, startTour, tourHelpButton } from '../../core/tour.js';
import {
  loadLiga,
  saveSettings,
  startEvent,
  setVotes,
  setJudgeVote,
  confirmMatch,
  reopenMatch,
  markAbsent,
  setBrought,
  withdrawBrewer,
  addLateBrewer,
  setFinalJudges,
  startFinal,
  confirmFinal,
  undoFinal,
  pendingSnapshot,
  withPending,
  setAfterEnqueueHook,
  clearAfterEnqueueHook,
  LIGA_OPERATIONS,
} from './data.js';
import { loadDemo, clearDemo, describeLoaded, DEMO_INTRO, DEMO_WARNING } from './demo.js';
import { describeLigaError, METHOD_WORDS } from './words.js';
import { publishLigaLive, enqueueLigaLive } from './liveSession.js';
import { buildPublishCard } from './publishCard.js';
import { buildLiveCard } from '../../core/liveCard.js';
import { findActiveLiveEventId } from '../../core/publish.js';

import { PLAY_TOUR_ID, SETUP_TOUR_ID, playTourSteps, setupTourSteps } from './tours.js';
import { buildSchedule, addLateBrewer as planLateBrewer } from './schedule.js';
import { planSetup, planWords, playableRounds, MIN_BREWERS } from './plan.js';
import {
  regularMatches,
  firstOpenRound,
  playedPairsBefore,
  duoCountsBefore,
  toDrawPayload,
  activeBrewerIds,
} from './playState.js';
import { deriveStandings } from './standings.js';
import { pickFinalists, validateSettlement, SETTLEMENT_METHODS, finalField } from './finalists.js';
import { resolveMatch } from './resolveMatch.js';
import { renderMatchCard } from './matchCard.js';
import { renderStandingsCard } from './standingsCard.js';
import { renderBroughtCard } from './broughtCard.js';
import { stageArchiveSnapshotFor } from '../../core/archiveStaging.js';

const TAKE_OVER_WAIT_MS = 8000;
const NOT_SENT_MESSAGE =
  'Not on the displays yet. It is saved on this device and sends when the connection returns.';

const LABELS = { displayName: 'Name', cafe: 'Café or team' };
const blankDraft = () => ({ displayName: '', phone: '', phoneCountry: DEFAULT_COUNTRY, cafe: '' });

export async function mountLigaEventScreen(
  root,
  { eventId, client = getSupabase(), signal, handlers, audienceLinks = null } = {},
) {
  const state = {
    loading: true,
    loadError: null,
    event: null,
    data: null,
    pending: new Map(),
    startQueued: false,
    isLive: null,
    publishQueued: false,
    publishCard: null,
    busy: false,
    feedback: null,
    demoAction: null,
    addDraft: blankDraft(),
    addError: null,
    rounds: null, // the rounds the organiser chose (null = the default)
    reopenArmed: null,
    roundOpen: new Map(), // round -> the organiser's own open/closed choice (kept across renders)
    broughtOpen: new Set(), // match ids whose "What did they bring?" is open (kept across renders)
    broughtDrafts: new Map(), // typed but not yet saved notes, so a redraw in the middle of typing loses nothing
    finalPick: {
      through: new Set(),
      method: SETTLEMENT_METHODS[0],
      note: '',
      judge1: '',
      judge2: '',
    },
    focusTarget: null,
  };

  const entries = () => state.data.entries;
  const nameOf = (id) => entries().find((e) => e.id === id)?.display_name ?? '';
  const activeEntries = () => entries().filter((e) => !e.withdrawn);
  const orgId = () => state.event.org_id;

  // Queue the live-display publish right after each write that changes what the room sees and BEFORE that write's flush, so
  // it sits behind the write and survives the screen being closed while the connection hangs. A vote tap or a judge's pick
  // changes nothing public until Confirm, so those queue nothing.
  const SILENT = new Set([LIGA_OPERATIONS.setVotes, LIGA_OPERATIONS.judgeVote]);
  if (handlers) {
    const ownHook = async (type) => {
      if (SILENT.has(type) || !state.event) return;
      // only a publish that really was queued excuses act()'s own fallback
      if (await enqueueLigaLive({ event: state.event })) state.publishQueued = true;
    };
    setAfterEnqueueHook(ownHook);
    signal?.addEventListener('abort', () => clearAfterEnqueueHook(ownHook), { once: true });
  }
  const started = () => state.data.matches.length > 0 || state.startQueued;
  const viewMatches = () => state.data.matches.map((m) => withPending(m, state.pending.get(m.id)));

  // ONE polite live region for what a tap did ("Dewi 2 votes", "Result confirmed"): the counter nodes are rebuilt on every
  // render, which a screen reader does not announce, so the words go here instead.
  const announceEl = el('div', {
    className: 'sr-only',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });
  // The region must already be on the page when its words change, or many screen readers stay silent. render() empties
  // `root`, so the region lives BESIDE it, put there once and taken away with the screen. A root with no parent (a bare
  // test node) keeps the old way: the region is added inside the screen on each render.
  const announceBeside = Boolean(root.parentNode);
  if (announceBeside) {
    root.before(announceEl);
    signal?.addEventListener('abort', () => announceEl.remove(), { once: true });
  }
  let announceFlip = false;
  function announce(text) {
    announceFlip = !announceFlip;
    announceEl.textContent = announceFlip ? text : `${text}\u200b`;
  }

  // A tap shows at once: lay it over the server's rows now, so a second quick tap reads the new count (the write is
  // absolute, so two taps on one stale count would otherwise both send the same number and one vote would be lost).
  function layPending(matchId, patch) {
    const m = state.pending.get(matchId) ?? {
      counts: new Map(),
      judge: null,
      decisionQueued: false,
      reopenQueued: false,
    };
    patch(m);
    state.pending.set(matchId, m);
  }

  const feedbackEl = el('div', {
    className: 'screen-feedback',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });

  let tapsInFlight = 0; // taps whose write is not yet queued and flushed (see tapAct)
  let tapChanges = 0; // counts every tap start and settle, so a reload can tell that a tap happened while it ran

  let archiveStaged = false; // staged for the current decided state; reset when the result is undone
  async function refresh() {
    const changesAtStart = tapChanges;
    try {
      let pending = await pendingSnapshot();
      let event;
      let data;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        [event, data] = await raceTimeout(
          Promise.all([findEvent(eventId, client), loadLiga(eventId, client)]),
          DEFAULT_LOAD_TIMEOUT_MS,
        );
        const after = await pendingSnapshot();
        const steady = after.signature === pending.signature;
        pending = after;
        if (steady) break;
      }
      if (signal?.aborted) return;
      // "Live now" is advisory: a failed or slow check says "could not check" and never stops the page.
      state.isLive = await raceTimeout(
        findActiveLiveEventId(event.org_id, client),
        DEFAULT_LOAD_TIMEOUT_MS,
      )
        .then((activeId) => activeId === eventId)
        .catch(() => null);
      // A tap began or settled while this reload ran: what it read may predate the tap's write, and laying it over the screen
      // would put the count back for a moment (the next tap then adds to the old count and a vote is lost, the write being
      // absolute). Drop it: every tap ends by asking for a reload (tapAct), and that one starts after the tap and reads the settled state.
      if (tapsInFlight > 0 || tapChanges !== changesAtStart) return;
      state.event = event;
      state.data = data;
      state.loadError = null;
      // A confirmed Final ends the event by itself: prepare the podium for the archive now, not when someone next opens the
      // dashboard (best-effort and silent; never for a test event).
      const decided =
        handlers && !event.is_test && data.matches?.some((m) => m.isFinal && m.confirmed);
      if (decided && !archiveStaged) void stageArchiveSnapshotFor(event, handlers);
      archiveStaged = Boolean(decided);
      state.pending = pending.matches;
      state.startQueued = pending.startQueued;
    } catch (err) {
      if (state.data) {
        state.feedback = { tone: 'error', text: describeLigaError(err), error: err };
      } else {
        state.loadError = err.timedOut
          ? 'This is taking longer than expected — check your connection and try Retry.'
          : describeLigaError(err);
      }
    }
    state.loading = false;
    render();
  }

  let refreshRun = null;
  let refreshAgain = false;
  function refreshSoon() {
    if (refreshRun) {
      refreshAgain = true;
      return refreshRun;
    }
    refreshRun = (async () => {
      try {
        do {
          refreshAgain = false;
          await refresh();
        } while (refreshAgain);
      } finally {
        refreshRun = null;
      }
    })();
    return refreshRun;
  }

  // A vote tap must never be dropped because another write is in flight: taps queue and the screen reloads once they settle.
  // See refresh(): a tap in flight, or one that began or settled during a reload, makes that reload's picture stale; the
  // reload requested below, once this tap has settled, replaces it.
  async function tapAct(work) {
    if (signal?.aborted) return;
    tapsInFlight += 1;
    tapChanges += 1;
    try {
      const outcome = await work();
      const dropped = outcome ? droppedErrorFor(outcome.result, outcome.operationId) : null;
      state.feedback = dropped
        ? { tone: 'error', text: describeLigaError(dropped), error: dropped }
        : null;
    } catch (err) {
      state.feedback = { tone: 'error', text: describeLigaError(err), error: err };
    } finally {
      tapsInFlight -= 1;
      tapChanges += 1;
    }
    await refreshSoon();
  }

  // A decision (draw, confirm, withdrawal, Final): never two at once.
  async function act(work) {
    if (state.busy || signal?.aborted) return;
    state.busy = true;
    state.feedback = null;
    state.publishQueued = false;
    render();
    try {
      const outcome = await work();
      const dropped = outcome?.result ? droppedErrorFor(outcome.result, outcome.operationId) : null;
      if (dropped)
        state.feedback = { tone: 'error', text: describeLigaError(dropped), error: dropped };
      // Never gated on the cached live flag: a failed or stale "is it live" check would leave a confirmed result unpublished.
      // The intent is onlyIfLive, and the handler re-checks at flush time, so for an event that is not live it is a no-op.
      else if (handlers && !state.publishQueued)
        await publishLigaLive({ event: state.event, takeOver: false }, handlers);
    } catch (err) {
      state.feedback = {
        tone: 'error',
        text: state.demoAction ? describeDemoDataError(err) : describeLigaError(err),
        error: err,
      };
    }
    state.busy = false;
    state.demoAction = null;
    state.reopenArmed = null;
    await refreshSoon();
  }

  function button(
    label,
    onClick,
    { className = 'btn btn-outline tap-target', key, disabled = false, blocked = false } = {},
  ) {
    const b = el('button', {
      className,
      text: label,
      attrs: { type: 'button', 'data-focus-key': key ?? label },
    });
    if (disabled || state.busy) setBusyDisabled(b, true);
    // Not ready yet (something still to fill in) is not "busy": it must not show the busy line or tell a screen reader
    // the button is working. It is just unavailable until the person finishes.
    else if (blocked) b.setAttribute('aria-disabled', 'true');
    b.addEventListener('click', () => {
      if (b.getAttribute('aria-disabled') === 'true') return;
      onClick();
    });
    return b;
  }

  // ---------- demo ----------
  async function handleLoadDemo() {
    if (state.busy) return;
    if (
      (started() || entries().length > 0) &&
      !(await confirmDialog({
        title: 'Replace this test event with the demo?',
        body: DEMO_WARNING,
        confirmLabel: 'Erase and load demo',
        isTest: true,
      }))
    )
      return;
    state.demoAction = 'load';
    await act(async () => {
      const reply = await loadDemo(orgId(), eventId, client);
      state.feedback = { tone: 'success', text: describeLoaded(reply) };
    });
  }
  async function handleClearDemo() {
    if (state.busy) return;
    if (
      !(await confirmDialog({
        title: 'Clear the demo from this test event?',
        body: DEMO_WARNING,
        confirmLabel: 'Erase demo',
        isTest: true,
      }))
    )
      return;
    state.demoAction = 'clear';
    await act(async () => {
      await clearDemo(orgId(), eventId, client);
      state.feedback = { tone: 'success', text: DEMO_CLEARED };
    });
  }
  // Puts this event on the audience displays. The publish is queued then flushed and never throws for a network failure,
  // so the answer is read back: only a live row naming this event is "shown".
  async function takeOver() {
    await raceTimeout(
      publishLigaLive({ event: state.event, takeOver: true }, handlers),
      TAKE_OVER_WAIT_MS,
    ).catch(() => {});
    const live = await raceTimeout(
      findActiveLiveEventId(state.event.org_id, client),
      DEFAULT_LOAD_TIMEOUT_MS,
    ).catch(() => null);
    if (live === eventId) state.isLive = true;
    return live === eventId ? { ok: true } : { ok: false, message: NOT_SENT_MESSAGE };
  }

  const liveCard = () =>
    buildLiveCard({
      isLive: state.isLive,
      surfaces: ['Projector', 'Phone'],
      urls: audienceLinks ?? {},
      takeOver: handlers ? takeOver : null,
    }).element;

  const demoCard = () =>
    el(
      'section',
      { className: 'liga-card', attrs: { 'data-tour': 'liga-demo', 'aria-label': 'Demo data' } },
      [
        renderDemoDataCard({
          idPrefix: 'liga',
          intro: DEMO_INTRO,
          busy: state.busy,
          busyWith: state.demoAction,
          hasData: started() || entries().length > 0,
          onLoad: handleLoadDemo,
          onClear: handleClearDemo,
        }),
      ],
    );

  // ---------- brewers ----------
  function addBrewerForm() {
    const draft = state.addDraft;
    const disabled = state.busy;
    const errorFor = (field) =>
      state.addError?.field === field
        ? [
            el('p', {
              className: 'form-field-error',
              id: 'liga-add-error',
              text: state.addError.message,
            }),
          ]
        : [];
    const input = (field, label, extra = {}) => {
      const attrs = {
        type: extra.type ?? 'text',
        'aria-label': label,
        autocomplete: 'off',
        'data-focus-key': `liga-new-${field}`,
        ...(extra.maxlength ? { maxlength: String(extra.maxlength) } : {}),
        ...(state.addError?.field === field
          ? { 'aria-invalid': 'true', 'aria-describedby': 'liga-add-error' }
          : {}),
      };
      const node = el('input', { className: 'field-input', id: `liga-new-${field}`, attrs });
      node.value = draft[field];
      node.readOnly = disabled;
      setBusyDisabled(node, disabled);
      node.addEventListener('input', () => {
        draft[field] = node.value;
      });
      return node;
    };
    const country = phoneCountrySelect({
      label: 'Phone country',
      value: draft.phoneCountry,
      busy: disabled,
      id: 'liga-new-phoneCountry',
      focusKey: 'liga-new-phoneCountry',
      onChange: (v) => {
        if (state.busy) return render();
        draft.phoneCountry = v;
        return undefined;
      },
    });
    const submit = el('button', {
      className: 'btn btn-primary tap-target',
      text: 'Add brewer',
      attrs: { type: 'submit', 'data-focus-key': 'liga-add-submit' },
    });
    setBusyDisabled(submit, disabled);
    const form = el('form', { className: 'liga-card', attrs: { 'aria-label': 'Add a brewer' } }, [
      labeledField(
        'Name',
        input('displayName', 'Brewer name', { maxlength: REGISTRATION_LIMITS.displayName }),
        errorFor('displayName'),
      ),
      labeledField('Phone', phoneRow(country, input('phone', 'Phone', { type: 'tel' })), [
        ...(state.addError?.field === 'phone'
          ? errorFor('phone')
          : [
              el('p', {
                className: 'form-field-hint',
                text: 'Links their results to their Seduh ID. Never shown to the audience.',
              }),
            ]),
      ]),
      labeledField(
        'Café or team (optional)',
        input('cafe', 'Café or team', { maxlength: REGISTRATION_LIMITS.cafe }),
        errorFor('cafe'),
      ),
      submit,
    ]);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (state.busy) return;
      const problem = validateDraft(draft);
      if (problem) {
        state.addError = problem;
        state.focusTarget = `liga-new-${problem.field}`;
        render();
        return;
      }
      state.addError = null;
      act(async () => {
        const known = new Set(entries().map((x) => x.id));
        const entry = await registerAndLink(
          orgId(),
          eventId,
          {
            displayName: draft.displayName.trim(),
            phone: draft.phone.trim(),
            phoneCountry: draft.phoneCountry ?? DEFAULT_COUNTRY,
            cafe: draft.cafe.trim() || null,
          },
          client,
        );
        state.addDraft = blankDraft();
        state.focusTarget = 'liga-new-displayName';
        state.feedback = {
          tone: 'success',
          text: known.has(entry.id)
            ? `${entry.display_name} is already on the list.`
            : `${entry.display_name} added.`,
        };
      });
    });
    return form;
  }

  function validateDraft(draft) {
    if (!draft.displayName.trim())
      return { field: 'displayName', message: 'Enter the brewer’s name.' };
    if (!draft.phone.trim()) return { field: 'phone', message: 'Enter the brewer’s phone number.' };
    return tooLongProblem(draft, LABELS) ?? phoneProblem(draft.phone, draft.phoneCountry);
  }

  function brewersCard() {
    const playing = started();
    const inDraw = new Map(state.data.brewers.map((b) => [b.entry_id, b]));
    const rows = entries().map((entry) => {
      const brewer = inDraw.get(entry.id);
      const out = playing ? brewer?.withdrawn_after_round != null : entry.withdrawn;
      const actions = [];
      if (!playing)
        actions.push(
          button(
            entry.withdrawn ? 'Restore' : 'Remove',
            () => act(() => setEntryWithdrawn(entry.id, !entry.withdrawn, client)),
            { key: `liga-withdraw-${entry.id}` },
          ),
        );
      else if (brewer && !out)
        actions.push(
          button(
            'Withdraw',
            async () => {
              if (
                !(await confirmDialog({
                  title: `Withdraw ${entry.display_name}?`,
                  body: 'Their finished matches stay in the table. In unplayed rounds a group of three becomes a duo, and a duo partner wins by walkover.',
                  confirmLabel: 'Withdraw',
                }))
              )
                return;
              act(() => withdrawBrewer({ orgId: orgId(), eventId, entryId: entry.id }, handlers));
            },
            { key: `liga-withdraw-${entry.id}` },
          ),
        );
      return el('li', {}, [
        el('span', { text: entry.display_name + (out ? ' (withdrawn)' : '') }),
        ...actions,
      ]);
    });
    return el(
      'section',
      {
        className: 'liga-card',
        attrs: { 'data-tour': 'liga-brewers', 'aria-labelledby': 'liga-brewers-h' },
      },
      [
        el('h2', { id: 'liga-brewers-h', text: `Brewers (${activeEntries().length})` }),
        rows.length
          ? el('ul', { className: 'liga-roster' }, rows)
          : el('p', { className: 'liga-note', text: 'No brewers yet.' }),
      ],
    );
  }

  // ---------- setup wizard (before the draw) ----------
  function currentRounds(n) {
    const playable = playableRounds(n);
    const chosen = state.rounds ?? state.data.settings?.rounds ?? Math.min(3, playable || 1);
    return Math.max(1, Math.min(chosen, Math.max(playable, 1)));
  }

  // redraw: the draw exists but nothing is scored, so brewers and rounds can still change. Saving the rounds does not redraw
  // by itself, so the same button saves them and draws again (a redraw clears any votes already entered).
  function setupCard({ redraw = false } = {}) {
    const n = activeEntries().length;
    const rounds = currentRounds(n);
    const plan = planSetup({ brewers: n, rounds });
    const words = planWords(plan, n);
    const playable = playableRounds(n);
    const step = n < MIN_BREWERS ? 1 : 2;
    const stepItems = [
      ['Add the brewers', n >= MIN_BREWERS ? `${n} added` : 'at least 2'],
      ['Choose the rounds', plan.ok ? `${rounds}` : 'pick a number the field can play'],
      ['Check the plan, then start the draw', ''],
    ].map(([title, detail], i) =>
      el('li', { attrs: i + 1 === step ? { 'aria-current': 'step' } : {} }, [
        el('span', { text: `${i + 1}.` }),
        el('span', { text: detail ? `${title}: ${detail}` : title }),
      ]),
    );
    const select = el('select', {
      className: 'field-select',
      id: 'liga-rounds',
      attrs: { 'data-focus-key': 'liga-rounds' },
    });
    for (let r = 1; r <= Math.max(playable, 1); r += 1)
      select.append(
        el('option', { text: `${r} ${r === 1 ? 'round' : 'rounds'}`, attrs: { value: String(r) } }),
      );
    select.value = String(rounds);
    setBusyDisabled(select, state.busy || n < MIN_BREWERS);
    select.addEventListener('change', () => {
      state.rounds = Number(select.value);
      render();
    });
    const start = button(
      state.startQueued ? 'Starting…' : redraw ? 'Redraw the rounds' : 'Start the draw',
      () => {
        const ids = activeEntries().map((e) => e.id);
        const seed = newSeed();
        const drawn = buildSchedule({ brewerIds: ids, rounds, seed });
        if (!drawn.ok) {
          state.feedback = {
            tone: 'error',
            text: 'No valid draw for that many rounds. Choose fewer rounds.',
          };
          render();
          return;
        }
        act(async () => {
          await saveSettings(orgId(), eventId, { rounds }, client);
          return startEvent(
            { orgId: orgId(), eventId, seed, draw: toDrawPayload(drawn.rounds) },
            handlers,
          );
        });
      },
      { className: 'btn btn-primary tap-target', key: 'liga-start', disabled: !plan.ok },
    );
    return el(
      'section',
      {
        className: 'liga-card',
        attrs: { 'data-tour': 'liga-plan', 'aria-labelledby': 'liga-setup-h' },
      },
      [
        el('h2', {
          id: 'liga-setup-h',
          text: redraw ? 'Add a brewer or change the rounds' : 'Set up the Liga',
        }),
        ...(redraw
          ? [
              el('p', {
                className: 'liga-note',
                text: 'Nothing is scored yet, so you can still add brewers or change the rounds. Redrawing replaces the matches and clears any votes already entered.',
              }),
            ]
          : []),
        el('ol', { className: 'liga-steps' }, stepItems),
        labeledField('Rounds', select),
        el('p', { text: words.headline }),
        ...words.notes.map((t) => el('p', { className: 'liga-note', text: t })),
        el('div', { attrs: { 'data-tour': 'liga-start' } }, [start]),
      ],
    );
  }

  // ---------- play ----------
  const matchHandlers = (m) => ({
    setVotes: (stage, cupEntryId, votes, info) => {
      layPending(m.id, (p) => p.counts.set(`${stage}:${cupEntryId}`, votes));
      // "Dewi: 2 votes. 2 of 3 votes in." (the total is what the organiser needs to hear before Confirm)
      const total = info ? ` ${info.total} of ${info.need} ${info.what ?? 'votes'} in.` : '';
      announce(`${nameOf(cupEntryId)}: ${votes} ${votes === 1 ? 'vote' : 'votes'}.${total}`);
      render();
      return tapAct(() =>
        setVotes({ orgId: orgId(), matchId: m.id, stage, cupEntryId, votes }, handlers),
      );
    },
    pickJudge: (entryId) => {
      layPending(m.id, (p) => {
        p.judge = entryId;
      });
      announce(`The judge picks ${nameOf(entryId)}`);
      render();
      return tapAct(() => setJudgeVote({ orgId: orgId(), matchId: m.id, entryId }, handlers));
    },
    confirmResult: (placements) =>
      act(async () => {
        const out = await (m.isFinal ? confirmFinal : confirmMatch)(
          { orgId: orgId(), matchId: m.id, expectedPlacements: placements },
          handlers,
        );
        if (!droppedErrorFor(out.result, out.operationId)) {
          announce('Result confirmed.');
          state.focusTarget = `m-${m.id}-title`; // the Confirm button is gone: keep focus on the card
        }
        return out;
      }),
    setBrought: (entryId, brewer, filter) => {
      announce(`Noted what ${nameOf(entryId)} brought.`);
      return tapAct(() =>
        setBrought({ orgId: orgId(), matchId: m.id, entryId, brewer, filter }, handlers),
      );
    },
    toggleBrought: (open) => {
      if (open) state.broughtOpen.add(m.id);
      else state.broughtOpen.delete(m.id);
    },
    markAbsent: (entryId, absent) =>
      act(async () => {
        const out = await markAbsent({ orgId: orgId(), matchId: m.id, entryId, absent }, handlers);
        if (!droppedErrorFor(out.result, out.operationId))
          announce(
            absent
              ? `${nameOf(entryId)} marked as not coming to this match.`
              : `${nameOf(entryId)} is back in this match.`,
          );
        return out;
      }),
    reopen: (placements) => {
      if (state.reopenArmed !== m.id) {
        state.reopenArmed = m.id;
        render();
        return;
      }
      act(async () => {
        const out = await reopenMatch(
          { orgId: orgId(), matchId: m.id, expectedPlacements: placements },
          handlers,
        );
        if (!droppedErrorFor(out.result, out.operationId)) {
          announce('Result undone.');
          state.focusTarget = `m-${m.id}-title`;
        }
        return out;
      });
    },
  });

  function roundsSection(matches, finalStarted) {
    const byRound = Map.groupBy(regularMatches(matches), (m) => m.round);
    const open = firstOpenOrCurrent(matches);
    return [...byRound.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([round, list]) => {
        const done = list.every((m) => m.confirmed || m.type === 'rest');
        const details = el('details', {
          className: 'liga-card',
          attrs: { 'data-tour': 'liga-round' },
        });
        details.open = state.roundOpen.has(round) ? state.roundOpen.get(round) : round === open;
        details.addEventListener('toggle', () => state.roundOpen.set(round, details.open));
        details.append(
          el('summary', { text: `Round ${round}${done ? ' (done)' : ''}` }),
          ...list.map((m) =>
            renderMatchCard(m, {
              nameOf,
              busy: state.busy,
              locked: finalStarted,
              reopenArmed: state.reopenArmed === m.id,
              broughtOpen: state.broughtOpen.has(m.id),
              broughtDrafts: state.broughtDrafts,
              handlers: matchHandlers(m),
            }),
          ),
        );
        return details;
      });
  }
  // The round the organiser is on: the first with an unconfirmed match.
  function firstOpenOrCurrent(matches) {
    const regular = regularMatches(matches).sort((a, b) => a.round - b.round);
    return regular.find((m) => !m.confirmed && m.type !== 'rest')?.round ?? null;
  }

  function lateArrivalCard(matches) {
    const open0 = firstOpenRound(matches);
    if (open0 === null) return null;
    const inDraw = new Set(state.data.brewers.map((b) => b.entry_id));
    const candidates = activeEntries().filter((e) => !inDraw.has(e.id));
    if (!candidates.length)
      return el('section', { className: 'liga-card' }, [
        el('h2', { text: 'Late arrival' }),
        el('p', {
          className: 'liga-note',
          text: 'To add a brewer who arrived late, first add them below, then join them to the draw here. They play the rounds not yet started; earlier rounds count as 0.',
        }),
        addBrewerForm(),
      ]);
    return el('section', { className: 'liga-card' }, [
      el('h2', { text: 'Late arrival' }),
      el('p', {
        className: 'liga-note',
        text: `They join from round ${open0 + 1}. Earlier rounds count as 0 points. A round with no room for them is a rest.`,
      }),
      ...candidates.map((e) =>
        button(
          `Join ${e.display_name} from round ${open0 + 1}`,
          () => {
            const ids = activeBrewerIds(state.data.brewers);
            const total = Math.max(...regularMatches(matches).map((m) => m.round));
            const plan = planLateBrewer({
              brewerIds: ids,
              newBrewerId: e.id,
              remainingRounds: total - open0,
              seed: newSeed(),
              playedPairs: playedPairsBefore(matches, open0),
              duoCounts: duoCountsBefore(matches, open0),
            });
            if (!plan.ok) {
              state.feedback = {
                tone: 'error',
                text: 'There is no valid draw with that brewer added.',
              };
              render();
              return;
            }
            act(() =>
              addLateBrewer(
                {
                  orgId: orgId(),
                  eventId,
                  entryId: e.id,
                  fromRound: open0 + 1,
                  draw: toDrawPayload(plan.rounds, 0).map((r, i) => ({
                    ...r,
                    round: open0 + 1 + i,
                  })),
                },
                handlers,
              ),
            );
          },
          { key: `liga-late-${e.id}` },
        ),
      ),
      addBrewerForm(),
    ]);
  }

  function standingsRows(matches) {
    return deriveStandings(
      state.data.brewers.map((b) => ({
        id: b.entry_id,
        withdrawnAfterRound: b.withdrawn_after_round,
      })),
      matches.filter((m) => !m.isFinal),
    );
  }

  function finalSection(matches, rows) {
    const finalMatch = matches.find((m) => m.isFinal);
    const regular = regularMatches(matches).filter((m) => m.type !== 'rest');
    const allDone = regular.length > 0 && regular.every((m) => m.confirmed);
    if (finalMatch) {
      const card = renderMatchCard(finalMatch, {
        nameOf,
        busy: state.busy,
        reopenArmed: false,
        label: 'Final',
        broughtOpen: state.broughtOpen.has(finalMatch.id),
        broughtDrafts: state.broughtDrafts,
        handlers: matchHandlers(finalMatch),
      });
      const wrap = el(
        'section',
        {
          className: 'liga-card',
          attrs: { 'aria-labelledby': 'liga-final-h', 'data-tour': 'liga-final' },
        },
        [
          el('h2', { id: 'liga-final-h', text: 'The Final' }),
          el('p', {
            className: 'liga-note',
            text: `Two external judges vote with the brewers: ${
              state.data.judges
                .map((j) => j.name)
                .filter(Boolean)
                .join(' and ') || 'names not set'
            }. Five votes in all.`,
          }),
          card,
        ],
      );
      if (finalMatch.confirmed) {
        const r = resolveMatch(finalMatch);
        if (r)
          wrap.append(
            el('p', { className: 'liga-champion', text: `Champion: ${nameOf(r.placements[0])}` }),
          );
      }
      wrap.append(
        button(
          'Undo the Final',
          async () => {
            if (
              !(await confirmDialog({
                title: 'Undo the Final?',
                body: 'The Final’s votes are erased. Earlier matches can be changed again.',
                confirmLabel: 'Undo the Final',
              }))
            )
              return;
            act(() => undoFinal({ orgId: orgId(), eventId }, handlers));
          },
          { key: 'liga-undo-final' },
        ),
      );
      return wrap;
    }
    if (!allDone) return null;
    const pick = pickFinalists(rows);
    const fp = state.finalPick;
    const section = el(
      'section',
      {
        className: 'liga-card',
        attrs: { 'aria-labelledby': 'liga-final-h', 'data-tour': 'liga-final' },
      },
      [
        el('h2', { id: 'liga-final-h', text: 'The Final' }),
        el('p', {
          text: pick.locked.length
            ? `Through: ${pick.locked.map(nameOf).join(', ')}.`
            : 'No one is clearly through yet.',
        }),
      ],
    );
    let settlement = null;
    if (!pick.settled) {
      section.append(
        el('p', {
          text: `${pick.contested.map(nameOf).join(', ')} are level at the cut, for ${pick.places} ${pick.places === 1 ? 'place' : 'places'}. Choose who goes through and how you settled it.`,
        }),
      );
      const box = el('div', { className: 'liga-final-pick' });
      for (const id of pick.contested) {
        const cb = el('input', {
          attrs: {
            type: 'checkbox',
            id: `liga-through-${id}`,
            'data-focus-key': `liga-through-${id}`,
          },
        });
        cb.checked = fp.through.has(id);
        cb.addEventListener('change', () => {
          if (cb.checked) fp.through.add(id);
          else fp.through.delete(id);
          render();
        });
        box.append(
          el('label', { attrs: { for: `liga-through-${id}` } }, [
            cb,
            el('span', { text: ` ${nameOf(id)}` }),
          ]),
        );
      }
      const method = el('select', { className: 'field-select', id: 'liga-method' });
      for (const m of SETTLEMENT_METHODS)
        method.append(el('option', { text: METHOD_WORDS[m], attrs: { value: m } }));
      method.value = fp.method;
      method.addEventListener('change', () => {
        fp.method = method.value;
      });
      const note = el('input', {
        className: 'field-input',
        id: 'liga-note',
        attrs: { type: 'text', maxlength: '200' },
      });
      note.value = fp.note;
      note.addEventListener('input', () => {
        fp.note = note.value;
      });
      box.append(labeledField('How it was settled', method), labeledField('Note (optional)', note));
      section.append(box);
      settlement = { method: fp.method, wentThrough: [...fp.through], recordedBy: 'organiser' };
    }
    const j1 = el('input', {
      className: 'field-input',
      id: 'liga-j1',
      attrs: { type: 'text', maxlength: '60', autocomplete: 'off' },
    });
    const j2 = el('input', {
      className: 'field-input',
      id: 'liga-j2',
      attrs: { type: 'text', maxlength: '60', autocomplete: 'off' },
    });
    // the names saved at setup (the demo saves two) pre-fill the boxes, until the organiser types their own
    const savedJudge = (slot) => (state.data.judges ?? []).find((j) => j.slot === slot)?.name ?? '';
    if (!fp.judge1) fp.judge1 = savedJudge(1);
    if (!fp.judge2) fp.judge2 = savedJudge(2);
    j1.value = fp.judge1;
    j2.value = fp.judge2;
    section.append(labeledField('External judge 1', j1), labeledField('External judge 2', j2));
    const problems = settlement ? validateSettlement(pick, settlement) : [];
    const field = finalField(rows, pick, settlement);
    const fieldReady = problems.length === 0 && field.length >= 2;
    const ready = () => Boolean(fieldReady && fp.judge1.trim() && fp.judge2.trim());
    let startButton = null;
    // Typing must not redraw the screen (that would lose the caret), so the button is switched here as the names change.
    const followNames = () => {
      if (!startButton || state.busy) return;
      if (ready()) setBusyDisabled(startButton, false);
      else startButton.setAttribute('aria-disabled', 'true');
    };
    j1.addEventListener('input', () => {
      fp.judge1 = j1.value;
      followNames();
    });
    j2.addEventListener('input', () => {
      fp.judge2 = j2.value;
      followNames();
    });
    if (pick.short)
      section.append(
        el('p', {
          className: 'liga-note',
          text: 'Fewer than 3 brewers are left, so the Final is between two (4 votes; a 2-2 split goes to the tiebreaker judge).',
        }),
      );
    startButton = button(
      'Start the Final',
      () =>
        act(async () => {
          const named = await setFinalJudges(
            { orgId: orgId(), eventId, judge1: fp.judge1.trim(), judge2: fp.judge2.trim() },
            handlers,
          );
          if (droppedErrorFor(named.result, named.operationId)) return named; // do not start a Final with no judges named
          return startFinal(
            {
              orgId: orgId(),
              eventId,
              entryIds: field,
              settlement: settlement
                ? {
                    method: settlement.method,
                    tied_entry_ids: pick.contested,
                    through_entry_ids: settlement.wentThrough,
                    note: fp.note.trim() || null,
                  }
                : null,
            },
            handlers,
          );
        }),
      { className: 'btn btn-primary tap-target', key: 'liga-start-final', blocked: !ready() },
    );
    section.append(startButton);
    return section;
  }

  // ---------- render ----------
  function render() {
    if (signal?.aborted) return;
    withFocusKeptInPlace(root, () => {
      root.innerHTML = '';
      const container = el('section', { className: 'screen-container liga-screen' });
      if (state.loading || state.loadError) {
        container.append(el('h1', { text: 'Event' }));
        const fb = el('div', {
          className: 'screen-feedback',
          text: state.loading ? 'Loading event…' : state.loadError,
          attrs: { role: 'status', 'aria-live': 'polite' },
        });
        if (state.loadError) fb.dataset.tone = 'error';
        container.append(fb);
        if (state.loadError)
          container.append(
            button(
              'Retry',
              () => {
                state.loading = true;
                render();
                refresh();
              },
              { key: 'liga-retry' },
            ),
          );
        root.appendChild(container);
        return false;
      }
      if (state.event.is_test)
        container.append(
          el('div', { className: 'is-test-banner', text: 'Test Data — Not a Live Event' }),
        );
      container.append(
        el('h1', { id: 'liga-heading', text: state.event.name, attrs: { tabindex: '-1' } }),
      );
      container.append(
        tourHelpButton({
          onClick: () =>
            started()
              ? startTour({ id: PLAY_TOUR_ID, steps: playTourSteps, signal })
              : startTour({ id: SETUP_TOUR_ID, steps: setupTourSteps, signal }),
        }),
      );
      feedbackEl.textContent = state.feedback?.text ?? '';
      if (state.feedback?.tone) feedbackEl.dataset.tone = state.feedback.tone;
      else delete feedbackEl.dataset.tone;
      container.append(feedbackEl);
      if (!announceBeside) container.append(announceEl);
      container.append(liveCard());

      if (!started()) {
        container.append(brewersCard(), addBrewerForm(), setupCard());
        if (state.event.is_test) container.append(demoCard());
      } else {
        const matches = viewMatches();
        const rows = standingsRows(matches);
        const pick = pickFinalists(rows);
        const finalMatch = matches.find((m) => m.isFinal);
        container.append(...roundsSection(matches, Boolean(finalMatch)));
        container.append(
          el(
            'section',
            {
              className: 'liga-card',
              attrs: { 'aria-labelledby': 'liga-table-h', 'data-tour': 'liga-table' },
            },
            [
              el('h2', { id: 'liga-table-h', text: 'Standings' }),
              renderStandingsCard(rows, {
                nameOf,
                contested: pick.settled ? null : pick.contested,
              }),
            ],
          ),
        );
        const brought = renderBroughtCard(matches);
        if (brought) container.append(brought);
        const fin = finalSection(matches, rows);
        if (fin) container.append(fin);
        // Public results: offered once the Final is decided. One card instance is kept across renders (it owns its own state).
        if (finalMatch?.confirmed && !state.publishCard) {
          state.publishCard = buildPublishCard({
            event: state.event,
            data: state.data,
            client,
            signal,
          });
        }
        // Kept after a Final is undone, so an organiser who already published can still Unpublish (the card then says the
        // Final is no longer decided); it is only dropped when nothing was ever published from it.
        if (state.publishCard) {
          state.publishCard.setData(state.data);
          state.publishCard.card.dataset.tour = 'liga-publish';
          container.append(state.publishCard.card);
        }
        // Before anything is scored a newcomer or a change of rounds is a redraw (the database refuses a late arrival then);
        // once a match is confirmed it is a late arrival into the rounds not yet started.
        const scoring = matches.some((m) => !m.isFinal && m.confirmed);
        const late = finalMatch || !scoring ? null : lateArrivalCard(matches);
        container.append(brewersCard());
        if (!finalMatch && !scoring) container.append(addBrewerForm(), setupCard({ redraw: true }));
        if (late) container.append(late);
        if (state.event.is_test) container.append(demoCard());
      }
      root.appendChild(container);
      if (state.focusTarget) {
        const target = root.querySelector(`#${state.focusTarget}`);
        state.focusTarget = null;
        if (target) {
          target.focus();
          return true;
        }
      }
      // A refused save puts its message at the top; bring it into view the first time it appears (not on every redraw).
      if (state.feedback?.tone === 'error' && state.feedback !== state.feedbackRevealed) {
        state.feedbackRevealed = state.feedback;
        revealIfOffScreen(feedbackEl);
      }
      return false;
    });
  }

  const onOnline = () => {
    if (!signal?.aborted) refreshSoon();
  };
  globalThis.addEventListener?.('online', onOnline);
  signal?.addEventListener('abort', () => globalThis.removeEventListener?.('online', onOnline));

  render();
  await refresh();
  if (state.data) {
    if (started()) scheduleTour({ id: PLAY_TOUR_ID, steps: playTourSteps, signal });
    else scheduleTour({ id: SETUP_TOUR_ID, steps: setupTourSteps, signal });
  }
  return {
    unmount() {
      globalThis.removeEventListener?.('online', onOnline);
    },
  };
}
