// The one in-memory state the three screens share. No storage, no network.
import { freshSession, simulateOthers } from './sample.js';
import * as S from '../session.js';
import { guestView, projectorView } from '../tally.js';

export const ME = 'me';

export function createStore() {
  let host = {
    tier: 'session',
    scale: 'reaction',
    askBuy: true,
    pace: 'guided',
    mode: 'blind',
    sampleCount: 3,
  };
  let state = freshSession(host);
  let saved = false;
  const listeners = new Set();
  const emit = () => listeners.forEach((f) => f());
  const apply = (result) => {
    if (!result.error) state = result.state;
    emit();
    return result.error;
  };
  return {
    get: () => state,
    // What the guest and projector screens need, so the same screens can run on the live database too (liveStore.js).
    chrome: () => ({
      name: state.name,
      ownLook: state.limits.ownLook,
      guestLimit: state.limits.guests,
      joined: Object.keys(state.guests).length,
      scale: state.scale,
      subtitle: state.limits.ownLook ? 'Blind cupping night' : 'Community session',
      lobbyHint: 'Use the Host tab to start the tasting in this preview.',
      footer: 'SAMPLE DATA',
      canSave: true,
      contactDefault: 'aisha@example.com',
      nickDefault: 'Aisha',
      problem: null,
      joinUrl: null,
    }),
    guestView: () => guestView(state, ME),
    projectorView: () => projectorView(state),
    host: () => host,
    saved: () => saved,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    configure(patch) {
      host = { ...host, ...patch };
      if (host.tier === 'community')
        host = {
          ...host,
          scale: 'reaction',
          askBuy: false,
          sampleCount: Math.min(host.sampleCount, 4),
        };
      state = freshSession(host);
      saved = false;
      emit();
    },
    reset() {
      state = freshSession(host);
      saved = false;
      emit();
    },
    join: (nickname, shareContact, contact) =>
      apply(S.joinGuest(state, { id: ME, nickname, shareContact, contact })),
    editSample: (sampleId, patch) => apply(S.editSample(state, sampleId, patch)),
    start: () => apply(S.startTasting(state)),
    openNext: () => apply(S.openNextSample(state)),
    answer: (sampleId, answer) => apply(S.submitAnswer(state, ME, sampleId, answer)),
    othersAnswer() {
      state = simulateOthers(state);
      emit();
    },
    reveal: () => apply(S.reveal(state)),
    end: () => apply(S.endSession(state)),
    save() {
      saved = true;
      emit();
    },
  };
}
