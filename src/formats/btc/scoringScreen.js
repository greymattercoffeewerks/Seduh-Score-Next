// BTC match scoring screen (Phase T-BTC.2, scoring sub-step). Each cup holds exactly
// 3 tokens: the scorer taps one of 4 buttons (0/1/2/3) to set team1's share, and
// team2's share is always shown as the balance. A fifth button marks the cup VOID (both
// teams 0: both failed to submit, or both submitted the wrong cup). Judges are listed for the record
// (assigned via matches.js, not tied to a vote) but play no part in the vote UI. On
// Confirm the whole match goes to the database as ONE outbox operation (see
// scoring.js's header for the write model and the per-cup-token design correction).
//
// Unlike the roster/match screens this one updates the DOM IN PLACE after the first
// render rather than rebuilding it on every action. A scorer taps through 15-20 cups
// in a row; a full rebuild per tap would collapse the page height and jump the scroll
// position back to the top mid-scoring. Full renders happen only for loading, a
// failed load, and the initial build.
//
// Confirming is a small state machine, because the outbox can outlive this screen:
//   idle -> (Confirm) -> confirmed          the ledger has the operation id
//                     -> pending            still queued / result unknown; editing locks
//                     -> dropped            the server refused it; back to editing, or
//                                           (a version conflict) stale, discard-only
// The operation id is written into the local draft BEFORE it is enqueued, so a reload
// can always ask the server's own ledger what became of that exact operation.
import { getSupabase } from '../../core/supabaseClient.js';
import { el, setBusyDisabled, withFocusKeptInPlace } from '../../core/dom.js';
import { describeError } from '../../core/errors.js';
import { findEvent } from '../../core/events.js';
import { findLiveElsewhere, takeOverWarning } from '../../core/publish.js';
import { droppedErrorFor } from '../../core/outbox.js';
import { formatDuration } from '../../core/duration.js';
import { enqueueBtcLive } from './liveSession.js';
import { raceTimeout, DEFAULT_LOAD_TIMEOUT_MS } from '../../core/timeout.js';
import { listTeams } from './teams.js';
import { listJudges } from './judges.js';
import { btcLinks } from './runSheet.js';
import { statusMark } from '../../core/vocabulary.js';
import { findMatchById, listJudgeIdsForMatch } from './matches.js';
import { stageArchiveSnapshotFor } from '../../core/archiveStaging.js';
import {
  JUDGES_PER_MATCH,
  blankDraft,
  buildConfirmParams,
  checkFinishTime,
  clearDraft,
  computeScores,
  cupTokens,
  cupsForRound,
  describeConfirmError,
  finishTimeMessage,
  finishTimeProblems,
  firstMissingCup,
  flushPending,
  isMatchComplete,
  isOperationQueued,
  loadConfirmedDraft,
  loadDraft,
  maxTimeSecsForRound,
  missingCupCount,
  roundLabel,
  saveDraft,
  team2Share,
  submitConfirmMatch,
  wasOperationProcessed,
  voidCupCount,
  withCupTokens,
  withCupVoid,
} from './scoring.js';

const STALE_MESSAGE =
  'This match was changed after you started scoring it. Discard your edits to load the latest scores, then enter your changes again.';
const SAVE_FAILED_MESSAGE =
  'Scores are not saved on this device. Do not reload: you would lose what you entered.';
const NOT_APPLIED_MESSAGE =
  'The last confirm did not go through. Your scores are still here. Check them and confirm again.';
const TOKEN_OPTIONS = [0, 1, 2, 3];

export async function mountScoringScreen(
  root,
  { matchId, client = getSupabase(), signal, handlers } = {},
) {
  const state = {
    loading: true,
    loadFailedMessage: null,
    data: null, // { event, match, teams, judges, judgeIds }
    draft: blankDraft(),
    confirmInFlight: false,
    saveFailed: false,
    // 'pending' (confirmation saved, waiting to sync) | 'reload' (confirmed, but the
    // match could not be re-read) | null
    lockReason: null,
    staleMessage: null, // set when edits can only be discarded
    info: null, // a plain notice, e.g. NOT_APPLIED_MESSAGE
    syncNote: false, // a manual sync check found the confirmation still queued
  };
  // Live nodes updated in place after the initial build.
  let ui = null;

  function locked() {
    return state.confirmInFlight || state.lockReason !== null || state.staleMessage !== null;
  }

  function teamLabel(which) {
    const { match, teams } = state.data;
    const id = which === 'team1' ? match.team1_id : match.team2_id;
    return teams.find((team) => team.id === id)?.name ?? (which === 'team1' ? 'Team 1' : 'Team 2');
  }

  function judgeLabel(judgeId) {
    return state.data.judges.find((judge) => judge.id === judgeId)?.name ?? 'Judge';
  }

  async function loadPersisted() {
    const match = await findMatchById(matchId, client);
    const [event, teams, judges, judgeIds] = await Promise.all([
      findEvent(match.event_id, client),
      listTeams(match.event_id, client),
      listJudges(match.event_id, client),
      listJudgeIdsForMatch(matchId, client),
    ]);
    // Confirming a match publishes this event to the venue screens, replacing another live event of the
    // organisation. Said up front on the confirm card (not a second tap: the confirm flow is already a
    // deliberate end-of-match step). Fails open, and is not asked for a match that is already confirmed.
    const liveElsewhere =
      match.status === 'confirmed' ? null : await findLiveElsewhere(event.org_id, event.id, client);
    const data = { event, match, teams, judges, judgeIds, liveElsewhere };
    const stored = await loadDraft(matchId);
    const fresh = async () =>
      match.status === 'confirmed'
        ? loadConfirmedDraft(match, client)
        : { ...blankDraft(), baseUpdatedAt: match.updated_at };
    const result = {
      data,
      draft: null,
      lockReason: null,
      staleMessage: null,
      info: null,
      saveFailed: false,
    };
    // Tidying the local draft must never turn a successful load into a Retry screen: the
    // resolution below does not depend on the write landing.
    const tryWrite = async (write) => {
      try {
        await write();
      } catch {
        result.saveFailed = true;
      }
    };

    if (stored?.confirmOpId) {
      // A confirmation was submitted from this draft. The server's ledger is the only
      // authority on what became of it. The queue is read BEFORE the ledger: the outbox
      // removes an operation only after its RPC has committed, so this order can never
      // see "gone from the queue" without also seeing the ledger row.
      const queued = await isOperationQueued(stored.confirmOpId);
      if (await wasOperationProcessed(stored.confirmOpId, client)) {
        await tryWrite(() => clearDraft(matchId));
        result.draft = await fresh();
      } else if (queued) {
        result.draft = stored;
        result.lockReason = 'pending';
      } else {
        result.draft = { ...stored, confirmOpId: null };
        result.info = NOT_APPLIED_MESSAGE;
        await tryWrite(() => saveDraft(matchId, result.draft));
      }
    } else if (stored) {
      result.draft = stored;
    } else {
      result.draft = await fresh();
    }

    // A draft built on an older version of the match would sail through the server's
    // version check if it were sent with the CURRENT version, so it is never sent.
    if (
      result.lockReason === null &&
      result.draft.baseUpdatedAt &&
      result.draft.baseUpdatedAt !== match.updated_at
    ) {
      result.staleMessage = STALE_MESSAGE;
    }
    return result;
  }

  async function attemptLoad(note = null) {
    state.loading = true;
    render();
    try {
      const loaded = await raceTimeout(loadPersisted(), DEFAULT_LOAD_TIMEOUT_MS);
      state.data = loaded.data;
      state.draft = loaded.draft;
      state.lockReason = loaded.lockReason;
      state.staleMessage = loaded.staleMessage;
      state.info = loaded.info ?? note;
      state.syncNote = false;
      if (loaded.saveFailed) state.saveFailed = true;
      state.loadFailedMessage = null;
    } catch (err) {
      state.loadFailedMessage = err.timedOut
        ? 'Still loading. Check the connection, then press Retry.'
        : describeError(err);
    }
    state.loading = false;
    render();
    if (state.data && !state.loadFailedMessage) ui?.heading.focus();
  }

  function persistDraft() {
    // Once a save has failed the notice stays for the session: a later success does
    // not prove the earlier scores are safe, and a quietly vanishing warning is worse
    // than one that lingers.
    saveDraft(matchId, state.draft).catch(() => setSaveFailed());
  }

  function setSaveFailed() {
    state.saveFailed = true;
    if (ui?.saveNotice) ui.saveNotice.textContent = SAVE_FAILED_MESSAGE;
  }

  function setFeedback(message, tone) {
    ui.feedback.textContent = message ?? '';
    if (tone) ui.feedback.dataset.tone = tone;
    else delete ui.feedback.dataset.tone;
    ui.gotoMissing.hidden = true;
  }

  // ---------- in-place updates ----------

  function updateCupControl(cup) {
    const { match } = state.data;
    const row = ui.cupRows.get(cup);
    const tokens = cupTokens(state.draft, cup, match.round);
    for (const button of row.buttons) {
      const selected =
        button.dataset.value === 'void'
          ? tokens?.voided === true
          : tokens != null && !tokens.voided && tokens.team1 === Number(button.dataset.value);
      button.setAttribute('aria-pressed', String(selected));
    }
    row.team2Value.textContent = tokens ? String(tokens.team2) : '–';
    // A cup with no score is the thing a scorer is looking for: a stripe and a word, never colour alone.
    row.root.dataset.state = tokens ? 'done' : 'todo';
    row.status.textContent = tokens ? 'Scored' : 'Not scored';
    row.status.dataset.state = tokens ? 'done' : 'attention';
    // The word is the cue; colour only backs it up.
    row.voidTag.hidden = !(tokens?.voided === true);
    if (tokens?.voided) row.root.dataset.void = 'true';
    else delete row.root.dataset.void;
  }

  function updateTotals() {
    const { match } = state.data;
    const scores = computeScores(state.draft, match.round);
    ui.totals.team1.textContent = `${scores.team1Total} points (${scores.team1Tokens} tokens)`;
    ui.totals.team2.textContent = `${scores.team2Total} points (${scores.team2Tokens} tokens)`;
    const voided = voidCupCount(state.draft, state.data.match.round);
    ui.voidNote.hidden = voided === 0;
    ui.voidNote.textContent =
      voided === 0
        ? ''
        : `${voided} void cup${voided === 1 ? '' : 's'}: no tokens to either team. The bonuses still count.`;
  }

  function timeProblemText({ which, status }) {
    if (status === 'empty') return `${teamLabel(which)} needs a finish time.`;
    if (status === 'zero') return `${teamLabel(which)}'s finish time must be longer than 0:00.`;
    return `${teamLabel(which)}'s finish time needs minutes and seconds, like 8:42.`;
  }

  // Judges a box's text for the round, tidies a valid value ("08:42" -> "8:42", an over-limit one to the
  // limit) in the draft and the box, and words what is left under the box. Runs on blur and again at Confirm.
  // The message sits in a region that is always in the page (only its text changes), never moves focus, and
  // typing clears it, so it never describes text the scorer has already changed.
  function commitTime(which) {
    const { match } = state.data;
    const field = ui.timeFields.find((f) => f.which === which);
    const result = checkFinishTime(state.draft.times[which], match.round);
    if (result.status !== 'invalid' && result.status !== 'zero') {
      if (result.text !== state.draft.times[which]) {
        state.draft = { ...state.draft, times: { ...state.draft.times, [which]: result.text } };
        field.node.value = result.text;
        persistDraft();
      }
    }
    showTimeMessage(field, finishTimeMessage(result, match.round), {
      invalid:
        result.status === 'invalid' ||
        result.status === 'zero' ||
        (result.status === 'empty' && match.round === 'preliminary'),
    });
    updateConfirm();
  }

  function showTimeMessage(field, message, { invalid }) {
    field.message.textContent = message ?? '';
    if (invalid) field.node.setAttribute('aria-invalid', 'true');
    else field.node.removeAttribute('aria-invalid');
  }

  // The sticky strip: how many cups have a score, and a jump to the first one that does not.
  function updateStrip() {
    const { match } = state.data;
    const total = cupsForRound(match.round);
    const missing = missingCupCount(state.draft, match.round);
    const next = firstMissingCup(state.draft, match.round);
    ui.stripCount.textContent = `${total - missing} of ${total} scored`;
    ui.stripBar.style.width = `${Math.round(((total - missing) / total) * 100)}%`;
    ui.stripNext.hidden = next == null;
    if (next != null) {
      ui.stripNext.textContent = `Next: cup ${next}`;
      ui.stripNext.dataset.cup = String(next);
    }
  }

  function updateConfirm() {
    updateStrip();
    const { match, judgeIds } = state.data;
    const cupsComplete = isMatchComplete(state.draft, judgeIds.length, match.round);
    const missing = cupsComplete ? 0 : missingCupCount(state.draft, match.round);
    const timeProblems = finishTimeProblems(state.draft, match.round);
    const isComplete = cupsComplete && timeProblems.length === 0;
    ui.confirmButton.textContent = state.confirmInFlight
      ? 'Confirming…'
      : match.status === 'confirmed'
        ? 'Re-confirm match'
        : 'Confirm match';
    setBusyDisabled(ui.confirmButton, locked() || !isComplete);
    // What the button is described by: the take-over warning while it applies (so a screen-reader user who
    // goes straight to the button hears it), then the "still missing" hint while the match is incomplete.
    const describedBy = [
      ui.takeOverWarning && !ui.takeOverWarning.hidden ? ui.takeOverWarning.id : null,
      isComplete ? null : ui.confirmHint.id,
    ].filter(Boolean);
    if (describedBy.length)
      ui.confirmButton.setAttribute('aria-describedby', describedBy.join(' '));
    else ui.confirmButton.removeAttribute('aria-describedby');
    if (isComplete) {
      ui.confirmHint.hidden = true;
    } else {
      const parts = [];
      if (!cupsComplete) {
        parts.push(
          `Confirm unlocks once every cup has a score. ${missing} cup${missing === 1 ? '' : 's'} still missing.`,
        );
      }
      for (const problem of timeProblems) parts.push(timeProblemText(problem));
      ui.confirmHint.textContent = parts.join(' ');
      ui.confirmHint.hidden = false;
    }
    ui.statusNote.textContent =
      match.status === 'confirmed'
        ? 'This match is confirmed. Changing scores and re-confirming replaces the recorded result.'
        : 'Not confirmed yet.';
  }

  // Keeps every input in step with `locked()` and with the draft: a change that arrives
  // while locked is reverted here rather than silently accepted.
  function updateControls() {
    const isLocked = locked();
    for (const row of ui.cupRows.values()) {
      for (const button of row.buttons) setBusyDisabled(button, isLocked);
    }
    for (const control of ui.controls) control.disabled = isLocked;
    for (const radio of ui.radios) {
      radio.node.checked = (state.draft.fastest ?? 'none') === radio.value;
    }
    for (const box of ui.boxes) box.node.checked = state.draft.signature[box.which];
    for (const field of ui.timeFields) field.node.value = state.draft.times[field.which];
  }

  function updateNotice() {
    let message = null;
    if (state.lockReason === 'pending') {
      message = 'Confirm saved on this device, not sent yet. Editing is locked until it sends.';
      if (state.syncNote) message += ' Still not sent. Check the connection.';
    } else if (state.lockReason === 'reload') {
      message = 'This match was confirmed. Reload this page before editing it again.';
    } else if (state.staleMessage) {
      message = state.staleMessage;
    } else if (state.info) {
      message = state.info;
    }
    ui.notice.textContent = message ?? '';
    ui.checkSyncButton.hidden = state.lockReason !== 'pending';
    ui.discardButton.hidden = state.staleMessage === null;
  }

  function refreshAll() {
    const { match } = state.data;
    for (let cup = 1; cup <= cupsForRound(match.round); cup += 1) updateCupControl(cup);
    updateTotals();
    updateConfirm();
    updateControls();
    updateNotice();
  }

  // ---------- actions ----------

  function onCupTap(cup, team1Tokens) {
    if (locked()) return;
    state.draft =
      team1Tokens === 'void'
        ? withCupVoid(state.draft, cup)
        : withCupTokens(state.draft, cup, team1Tokens);
    // An earlier message ("first missing: cup 3", "Match confirmed.") is out of date now.
    if (ui.feedback.textContent) setFeedback(null);
    updateCupControl(cup);
    updateTotals();
    updateConfirm();
    persistDraft();
    // Sighted scorers see the buttons change; this is what a screen reader hears.
    ui.announce.textContent =
      team1Tokens === 'void'
        ? `Cup ${cup}: void. No tokens for ${teamLabel('team1')} or ${teamLabel('team2')}`
        : `Cup ${cup}: ${team1Tokens} for ${teamLabel('team1')}, ${team2Share(team1Tokens, false)} for ${teamLabel('team2')}`;
  }

  function discardEdits() {
    clearDraft(matchId)
      .catch(() => {
        // The reload below re-resolves whatever draft is left; only tell the scorer.
        state.saveFailed = true;
      })
      .then(() => attemptLoad('Your edits were discarded and the latest scores were loaded.'));
  }

  // What became of an operation this screen submitted: 'confirmed', 'pending' or
  // 'dropped' (with the reason). A read failure is "cannot tell", never "did not happen".
  // Queue first, ledger second (see loadPersisted for why the order matters). This does
  // NOT depend on the result of a flush this screen just ran: the shared outbox may have
  // been drained, and the operation dropped, by another caller (main.js's reconnect flush).
  async function resolveOperation(operationId, flushError) {
    const queued = await isOperationQueued(operationId).catch(() => null);
    const processed = await wasOperationProcessed(operationId, client).catch(() => null);
    if (processed === true) return { outcome: 'confirmed', error: null };
    if (processed === null || queued !== false) return { outcome: 'pending', error: null };
    // Not applied and no longer queued: the server refused it. A flush error may belong to
    // a different operation, so a moved match version is the primary evidence of a conflict.
    const fresh = await findMatchById(matchId, client).catch(() => null);
    const base = state.draft.baseUpdatedAt;
    const conflict = fresh && base && fresh.updated_at !== base;
    return { outcome: 'dropped', error: conflict ? { code: 'P0002' } : flushError };
  }

  // The audience display follows every confirm (liveSession.js). Its intent is queued RIGHT BEHIND the confirm,
  // before the flush (submitConfirmMatch's afterEnqueue), so it is durable even if the scorer leaves this
  // screen or the tab dies before the flush returns, and the one flush then sends the confirm and the publish.
  // A failure to queue it is logged and never stops the confirm. If the confirm is later refused the publish
  // still runs and simply republishes the true state.
  // Only when the composed outbox map was given (main.js always does): a flush without it could not run the
  // publish and would leave it stuck at the head of the shared queue.
  async function enqueueLivePublish(event) {
    if (!handlers) return;
    try {
      await enqueueBtcLive({ event, takeOver: true });
    } catch (error) {
      console.error('btc scoringScreen: could not queue the live-display publish', error);
    }
  }

  async function finishConfirmed() {
    const fresh = await findMatchById(matchId, client).catch(() => null);
    // The last confirm can complete the podium: prepare it for the archive now, so it does not depend on anyone opening the
    // dashboard afterwards (best-effort and silent; the builder stages nothing for a test event or an open podium).
    const staged = state.data?.event;
    if (handlers && staged && !staged.is_test) void stageArchiveSnapshotFor(staged, handlers);
    try {
      await clearDraft(matchId);
    } catch {
      // Harmless to correctness (the next load resolves the operation id against the
      // ledger), but the scorer should know the draft was not tidied away.
      setSaveFailed();
    }
    state.confirmInFlight = false;
    state.lockReason = null;
    state.staleMessage = null;
    state.info = null;
    // The confirm has published this event, so "this will replace another event" no longer applies.
    if (ui?.takeOverWarning) ui.takeOverWarning.hidden = true;
    if (fresh) {
      state.data = { ...state.data, match: fresh };
      state.draft = { ...state.draft, confirmOpId: null, baseUpdatedAt: fresh.updated_at };
      setFeedback('Match confirmed.', 'success');
    } else {
      state.data = { ...state.data, match: { ...state.data.match, status: 'confirmed' } };
      state.draft = { ...state.draft, confirmOpId: null };
      state.lockReason = 'reload';
      setFeedback('Match confirmed.', 'success');
    }
  }

  function applyOutcome(outcome, error) {
    state.confirmInFlight = false;
    if (outcome === 'pending') {
      state.lockReason = 'pending';
      setFeedback(null);
      // The confirm is queued and the screen no longer offers another one, so "this will replace another event" would
      // describe an action that is not available. The button's description follows.
      if (ui?.takeOverWarning) ui.takeOverWarning.hidden = true;
      updateConfirm();
      return;
    }
    // Dropped: the server refused it. A version conflict can only be resolved by
    // discarding; anything else can be fixed and re-confirmed.
    state.draft = { ...state.draft, confirmOpId: null };
    persistDraft();
    if (error?.code === 'P0002') {
      state.staleMessage = STALE_MESSAGE;
      setFeedback(null);
    } else if (error) {
      setFeedback(describeConfirmError(error) ?? describeError(error), 'error');
    } else {
      setFeedback(NOT_APPLIED_MESSAGE, 'error');
    }
  }

  // After a confirm attempt the scorer's focus button may be gone or scrolled away, and
  // the resolving controls (Discard, Check sync) live in the summary card at the top: go
  // to the notice when it holds the news, otherwise to the confirm feedback beside the
  // button.
  function focusResult() {
    if (state.staleMessage !== null || state.lockReason === 'pending') {
      ui.notice.scrollIntoView?.({ block: 'center' });
      ui.notice.focus();
    } else {
      ui.feedback.focus();
    }
  }

  async function handleConfirm() {
    if (locked()) return;
    const { match, judgeIds, event } = state.data;
    // Tidy and word both time boxes first, so what is sent is what the boxes show.
    commitTime('team1');
    commitTime('team2');
    const missing = firstMissingCup(state.draft, match.round);
    if (missing || judgeIds.length !== JUDGES_PER_MATCH) {
      setFeedback(
        missing
          ? `Every cup needs a score. First missing: cup ${missing}.`
          : `This match needs exactly ${JUDGES_PER_MATCH} judges.`,
        'error',
      );
      if (missing) {
        ui.gotoMissing.hidden = false;
        ui.gotoMissing.dataset.cup = String(missing);
      }
      ui.feedback.focus();
      return;
    }
    const timeProblems = finishTimeProblems(state.draft, match.round);
    if (timeProblems.length) {
      setFeedback(timeProblems.map(timeProblemText).join(' '), 'error');
      ui.timeFields.find((f) => f.which === timeProblems[0].which).node.focus();
      return;
    }
    state.info = null;
    updateNotice();
    const operationId = crypto.randomUUID();
    const baseUpdatedAt = state.draft.baseUpdatedAt ?? match.updated_at;
    state.draft = { ...state.draft, baseUpdatedAt, confirmOpId: operationId };
    state.confirmInFlight = true;
    updateConfirm();
    updateControls();
    setFeedback(null);
    try {
      // Persisted BEFORE it is enqueued, so a crash between the two can still be
      // resolved on reload; if it cannot be saved, nothing is submitted.
      await saveDraft(matchId, state.draft);
    } catch {
      state.draft = { ...state.draft, confirmOpId: null };
      state.confirmInFlight = false;
      setSaveFailed();
      setFeedback('Could not save on this device, so nothing was submitted. Try again.', 'error');
      updateConfirm();
      updateControls();
      ui.feedback.focus();
      return;
    }
    let flushError = null;
    try {
      const params = buildConfirmParams(match, state.draft, match.round);
      const { result } = await submitConfirmMatch(
        match,
        event.org_id,
        baseUpdatedAt,
        params,
        client,
        handlers,
        operationId,
        () => enqueueLivePublish(event),
      );
      // THIS confirm's own refusal, not whichever error the flush happened to end on: the display publish
      // queued behind it can fail or be dropped after the confirm was refused.
      flushError = droppedErrorFor(result, operationId) ?? result?.error ?? null;
    } catch (err) {
      flushError = err;
    }
    if (signal?.aborted) return;
    const { outcome, error } = await resolveOperation(operationId, flushError);
    if (signal?.aborted) return;
    if (outcome === 'confirmed') await finishConfirmed();
    else applyOutcome(outcome, error);
    updateConfirm();
    updateControls();
    updateNotice();
    focusResult();
  }

  async function handleCheckSync() {
    const operationId = state.draft.confirmOpId;
    if (!operationId || state.confirmInFlight) return;
    state.confirmInFlight = true;
    setBusyDisabled(ui.checkSyncButton, true);
    let flushError = null;
    try {
      const result = await flushPending(client, handlers);
      flushError = droppedErrorFor(result, operationId) ?? result?.error ?? null;
    } catch (err) {
      flushError = err;
    }
    const { outcome, error } = await resolveOperation(operationId, flushError);
    if (signal?.aborted) return;
    state.lockReason = null;
    state.syncNote = false;
    if (outcome === 'confirmed') await finishConfirmed();
    else applyOutcome(outcome, error);
    state.syncNote = outcome === 'pending';
    setBusyDisabled(ui.checkSyncButton, false);
    updateConfirm();
    updateControls();
    updateNotice();
    // Still queued: stay on the button that was pressed; the notice announces the result.
    if (outcome === 'pending') ui.checkSyncButton.focus();
    else focusResult();
  }

  function goToMissingCup(source = ui.gotoMissing) {
    const { cup } = source.dataset;
    const target = root.querySelector(`[data-focus-key="cup-${cup}"]`);
    if (!target) return;
    target.scrollIntoView?.({ block: 'center' });
    target.focus();
  }

  // ---------- rendering ----------

  function buildCupRow(cup) {
    const buttons = TOKEN_OPTIONS.map((value, index) => {
      const button = el('button', {
        className: 'btc-token tap-target',
        text: String(value),
        attrs: {
          type: 'button',
          'aria-pressed': 'false',
          'aria-label': `Cup ${cup}, ${value} for ${teamLabel('team1')}`,
          'aria-describedby': 'btc-token-help',
          'data-value': String(value),
          ...(index === 0 ? { 'data-focus-key': `cup-${cup}` } : {}),
        },
      });
      button.addEventListener('click', () => onCupTap(cup, value));
      return button;
    });
    // The fifth choice: both teams get nothing. Its own full-width row at 360px, so the four numbers stay large.
    const voidButton = el('button', {
      className: 'btc-token btc-token-void tap-target',
      text: 'Void (0–0)',
      attrs: {
        type: 'button',
        'aria-pressed': 'false',
        'aria-label': `Cup ${cup}, Void (0–0): no tokens for ${teamLabel('team1')} or ${teamLabel('team2')}`,
        'aria-describedby': 'btc-token-help',
        'data-value': 'void',
      },
    });
    voidButton.addEventListener('click', () => onCupTap(cup, 'void'));
    buttons.push(voidButton);
    const team2Value = el('span', { className: 'btc-cup-team2-value' });
    const voidTag = el('span', {
      className: 'btc-cup-void-tag',
      text: 'Void',
      attrs: { hidden: '' },
    });
    const status = statusMark('attention', 'Not scored', { light: true });
    const root = el(
      'div',
      { className: 'btc-cup-row', attrs: { role: 'group', 'aria-label': `Cup ${cup}` } },
      [
        el('div', { className: 'btc-cup-head' }, [
          el('span', {}, [
            el('span', { className: 'btc-cup-number', text: `Cup ${cup}` }),
            status,
            voidTag,
          ]),
          el('span', { className: 'btc-cup-team2', attrs: { 'aria-hidden': 'true' } }, [
            el('span', { text: `${teamLabel('team2')}: ` }),
            team2Value,
          ]),
        ]),
        el('div', { className: 'btc-cup-tokens' }, buttons.slice(0, TOKEN_OPTIONS.length)),
        voidButton,
      ],
    );
    ui.cupRows.set(cup, { buttons, team2Value, voidTag, status, root });
    return root;
  }

  function buildBonuses() {
    const { match } = state.data;
    const knockout = match.round !== 'preliminary';

    const fastestOptions = [
      ['none', 'Neither'],
      ['team1', teamLabel('team1')],
      ['team2', teamLabel('team2')],
    ].map(([value, label]) => {
      const radio = el('input', {
        attrs: { type: 'radio', name: 'btc-fastest', value, 'data-field': `fastest-${value}` },
      });
      radio.addEventListener('change', () => {
        if (!locked()) {
          state.draft = { ...state.draft, fastest: value === 'none' ? null : value };
          updateTotals();
          persistDraft();
        }
        updateControls();
      });
      ui.radios.push({ node: radio, value });
      ui.controls.push(radio);
      return el('label', { className: 'btc-choice' }, [radio, el('span', { text: label })]);
    });

    const children = [
      el('h2', { text: 'Bonuses and times' }),
      el('fieldset', { className: 'btc-fieldset' }, [
        el('legend', { text: 'Fastest team (+2)' }),
        el('div', { className: 'btc-choices' }, fastestOptions),
      ]),
    ];

    if (knockout) {
      const boxes = ['team1', 'team2'].map((which) => {
        const box = el('input', {
          attrs: { type: 'checkbox', 'data-field': `signature-${which}` },
        });
        box.addEventListener('change', () => {
          if (!locked()) {
            state.draft = {
              ...state.draft,
              signature: { ...state.draft.signature, [which]: box.checked },
            };
            updateTotals();
            persistDraft();
          }
          updateControls();
        });
        ui.boxes.push({ node: box, which });
        ui.controls.push(box);
        return el('label', { className: 'btc-choice' }, [
          box,
          el('span', { text: teamLabel(which) }),
        ]);
      });
      children.push(
        el('fieldset', { className: 'btc-fieldset' }, [
          el('legend', { text: 'Signature beverage (+2 each)' }),
          el('div', { className: 'btc-choices' }, boxes),
        ]),
      );
    }

    const preliminary = !knockout;
    const limitText = formatDuration(maxTimeSecsForRound(match.round));
    for (const which of ['team1', 'team2']) {
      const hintId = `btc-time-hint-${which}`;
      const messageId = `btc-time-message-${which}`;
      const input = el('input', {
        className: 'field-input',
        attrs: {
          type: 'text',
          autocomplete: 'off',
          'aria-label': `${teamLabel(which)} finish time${preliminary ? '' : ' (optional)'}`,
          'aria-describedby': `${hintId} ${messageId}`,
          placeholder: 'e.g. 8:42',
          'data-field': `time-${which}`,
        },
      });
      // Live region rendered up front; only its text changes (see commitTime).
      const message = el('p', {
        id: messageId,
        className: 'form-field-hint btc-time-message',
        attrs: { role: 'status', 'aria-live': 'polite' },
      });
      const field = { node: input, which, message, touched: false };
      input.addEventListener('input', () => {
        if (locked()) {
          updateControls();
          return;
        }
        state.draft = { ...state.draft, times: { ...state.draft.times, [which]: input.value } };
        field.touched = true;
        showTimeMessage(field, null, { invalid: false });
        persistDraft();
        updateConfirm();
      });
      input.addEventListener('blur', () => {
        // Only a box the scorer has typed in: tabbing past a recorded time must not rewrite it or save a draft.
        if (!locked() && field.touched) commitTime(which);
      });
      ui.timeFields.push(field);
      ui.controls.push(input);
      children.push(
        el('div', { className: 'form-field' }, [
          el('span', {
            className: 'form-field-label',
            text: `${teamLabel(which)} finish time${preliminary ? '' : ' (optional)'}`,
            attrs: { 'aria-hidden': 'true' },
          }),
          input,
          el('p', {
            id: hintId,
            className: 'form-field-hint',
            text: `Did not finish? Enter ${limitText}`,
          }),
          message,
        ]),
      );
    }

    return el('div', { className: 'card' }, children);
  }

  function renderLoaded() {
    const { match, judgeIds, event } = state.data;
    ui = {
      cupRows: new Map(),
      totals: {},
      controls: [],
      radios: [],
      boxes: [],
      timeFields: [],
    };

    const container = el('section', { className: 'screen-container btc-scoring-screen' });
    if (event?.is_test) {
      container.appendChild(
        el('div', { className: 'is-test-banner', text: 'Test Data — Not a Live Event' }),
      );
    }

    // Stays in view while the cups scroll: the way back to the match list, the count, and the next unscored cup.
    ui.stripCount = el('span', { className: 'btc-strip-count' });
    ui.stripBar = el('i');
    ui.stripNext = el('button', {
      className: 'btn btn-primary tap-target btc-strip-next',
      attrs: { type: 'button' },
    });
    ui.stripNext.addEventListener('click', () => goToMissingCup(ui.stripNext));
    container.appendChild(
      el(
        'div',
        {
          className: 'btc-score-strip',
          attrs: { 'aria-label': 'Scoring progress', role: 'group' },
        },
        [
          el('a', {
            className: 'btc-strip-back',
            // Knockout matches are reached from the bracket, preliminary ones from the match list.
            text: match.round === 'preliminary' ? '‹ Matches' : '‹ Bracket',
            attrs: {
              href:
                match.round === 'preliminary'
                  ? btcLinks(match.event_id).matches
                  : btcLinks(match.event_id).bracket,
            },
          }),
          ui.stripCount,
          ui.stripNext,
          el('div', { className: 'btc-strip-bar', attrs: { 'aria-hidden': 'true' } }, [
            ui.stripBar,
          ]),
        ],
      ),
    );

    // The strip's real height (it wraps with a long count) keeps a focused cup clear of it: see scroll-margin-top.
    const stripEl = container.lastElementChild;
    const syncStripHeight = () => {
      const h = stripEl.getBoundingClientRect().height;
      if (h > 0) container.style.setProperty('--btc-strip-height', `${h}px`);
    };
    syncStripHeight();
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(syncStripHeight).observe(stripEl);

    ui.heading = el('h1', { text: 'Score match', attrs: { tabindex: '-1' } });
    container.appendChild(ui.heading);

    ui.statusNote = el('p', { className: 'stage-meta' });
    const summary = el('div', { className: 'card' }, [
      el('h2', { text: `${teamLabel('team1')} vs ${teamLabel('team2')}` }),
      el('p', {
        className: 'stage-meta',
        text: `${roundLabel(match.round)} · ${cupsForRound(match.round)} cups · judges (record only): ${judgeIds.map(judgeLabel).join(', ')}`,
      }),
      ui.statusNote,
    ]);
    container.appendChild(summary);

    if (judgeIds.length !== JUDGES_PER_MATCH) {
      container.appendChild(
        el('p', {
          className: 'screen-feedback',
          text: `This match has ${judgeIds.length} judges assigned; it needs exactly ${JUDGES_PER_MATCH} before it can be scored.`,
          attrs: { role: 'status' },
        }),
      );
      root.appendChild(container);
      return;
    }

    // Live regions are rendered up front and only have their text changed: a region
    // that is created (or un-hidden) together with its content is often not announced.
    // They sit inside the summary card, in one stack, so that while they are all empty
    // they cost no layout space (see .btc-status-stack in the CSS).
    ui.saveNotice = el('div', {
      className: 'screen-feedback',
      attrs: { role: 'status', 'aria-live': 'polite' },
    });
    ui.saveNotice.dataset.tone = 'error';
    if (state.saveFailed) ui.saveNotice.textContent = SAVE_FAILED_MESSAGE;

    ui.notice = el('div', {
      className: 'screen-feedback',
      attrs: {
        role: 'status',
        'aria-live': 'polite',
        'data-region': 'notice',
        tabindex: '-1',
      },
    });
    ui.checkSyncButton = el('button', {
      className: 'btn btn-outline tap-target',
      text: 'Check sync status',
      attrs: { type: 'button' },
    });
    ui.checkSyncButton.addEventListener('click', handleCheckSync);
    ui.discardButton = el('button', {
      className: 'btn btn-outline tap-target',
      text: 'Discard my edits and reload',
      attrs: { type: 'button' },
    });
    ui.discardButton.addEventListener('click', discardEdits);
    ui.announce = el('div', {
      className: 'sr-only',
      attrs: { role: 'status', 'aria-live': 'polite' },
    });
    summary.appendChild(
      el('div', { className: 'btc-status-stack' }, [
        ui.saveNotice,
        ui.notice,
        ui.checkSyncButton,
        ui.discardButton,
        ui.announce,
      ]),
    );

    const cupRows = [];
    for (let cup = 1; cup <= cupsForRound(match.round); cup += 1) cupRows.push(buildCupRow(cup));
    container.appendChild(
      el('div', { className: 'card' }, [
        el('h2', { text: 'Cup scores' }),
        el('p', {
          id: 'btc-token-help',
          className: 'stage-meta',
          text: `Each cup holds 3 tokens. Tap the number of tokens for ${teamLabel('team1')}; the rest go to ${teamLabel('team2')} automatically. If both teams failed to submit the cup, or both submitted the wrong cup, tap Void (0–0): neither team gets tokens.`,
        }),
        el('div', { className: 'btc-cups' }, cupRows),
      ]),
    );

    container.appendChild(buildBonuses());

    ui.totals.team1 = el('strong');
    ui.totals.team2 = el('strong');
    ui.voidNote = el('p', { className: 'stage-meta', attrs: { hidden: '' } });
    container.appendChild(
      el('div', { className: 'card' }, [
        el('h2', { text: 'Totals (preview)' }),
        el('p', {}, [el('span', { text: `${teamLabel('team1')}: ` }), ui.totals.team1]),
        el('p', {}, [el('span', { text: `${teamLabel('team2')}: ` }), ui.totals.team2]),
        ui.voidNote,
        el('p', {
          className: 'stage-meta',
          text: 'Preview only. The official totals are worked out when you confirm.',
        }),
      ]),
    );

    ui.confirmHint = el('p', { id: 'btc-confirm-hint', className: 'form-field-hint' });
    ui.confirmButton = el('button', {
      className: 'btn btn-primary btn-lg tap-target',
      attrs: { type: 'button', 'data-focus-key': 'confirm-match' },
    });
    ui.confirmButton.addEventListener('click', handleConfirm);
    ui.feedback = el('div', {
      className: 'screen-feedback',
      attrs: {
        role: 'status',
        'aria-live': 'polite',
        'data-region': 'feedback',
        tabindex: '-1',
      },
    });
    ui.gotoMissing = el('button', {
      className: 'btn btn-outline tap-target',
      text: 'Go to first missing cup',
      attrs: { type: 'button' },
    });
    ui.gotoMissing.hidden = true;
    ui.gotoMissing.addEventListener('click', () => goToMissingCup(ui.gotoMissing));
    const { liveElsewhere } = state.data;
    container.appendChild(
      el(
        'div',
        { className: 'card' },
        [
          liveElsewhere
            ? (ui.takeOverWarning = el('p', {
                id: 'btc-take-over-warning',
                className: 'take-over-warning',
                text: takeOverWarning(
                  { name: event?.name ?? '', isTest: event?.is_test === true },
                  liveElsewhere,
                ),
              }))
            : null,
          ui.confirmButton,
          ui.confirmHint,
          ui.feedback,
          ui.gotoMissing,
        ].filter(Boolean),
      ),
    );

    root.appendChild(container);
    refreshAll();
  }

  function renderLoading() {
    root.appendChild(
      el('section', { className: 'screen-container btc-scoring-screen' }, [
        el('h1', { text: 'Score match' }),
        el('div', {
          className: 'screen-feedback',
          text: 'Loading match…',
          attrs: { role: 'status', 'aria-live': 'polite' },
        }),
      ]),
    );
  }

  function renderLoadError() {
    const feedback = el('div', {
      className: 'screen-feedback',
      text: state.loadFailedMessage,
      attrs: { role: 'status', 'aria-live': 'polite', tabindex: '-1' },
    });
    feedback.dataset.tone = 'error';
    const retry = el('button', {
      className: 'btn btn-outline tap-target',
      text: 'Retry',
      attrs: { type: 'button' },
    });
    retry.addEventListener('click', () => attemptLoad());
    root.appendChild(
      el('section', { className: 'screen-container btc-scoring-screen' }, [
        el('h1', { text: 'Score match' }),
        feedback,
        retry,
      ]),
    );
    feedback.focus();
  }

  function render() {
    if (signal?.aborted) return;
    withFocusKeptInPlace(root, () => {
      root.innerHTML = '';
      ui = null;
      if (state.loading) {
        renderLoading();
        return undefined;
      }
      if (state.loadFailedMessage) {
        renderLoadError();
        return true;
      }
      renderLoaded();
      return undefined;
    });
  }

  await attemptLoad();

  return {
    unmount() {
      // Nothing live to tear down (no timers or listeners outside the subtree). A
      // confirm still in flight is deliberately NOT cancelled: its operation id is
      // already saved in the draft, and the outbox keeps going, so the next visit
      // resolves it against the server's ledger.
    },
  };
}
