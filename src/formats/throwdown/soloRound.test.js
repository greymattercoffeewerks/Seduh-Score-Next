// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  BYE_STYLES,
  DEFAULT_REASONS,
  MAX_REASONS,
  byeStyleOf,
  soloForm,
  soloFormForStyle,
  soloModuleFromForm,
  soloProblem,
  soloPublicLine,
  soloResultLine,
  tidyReason,
  tidyReasons,
} from './soloRound.js';

describe('the bye style', () => {
  it('is a true bye when the module is off, and reads the saved module otherwise', () => {
    expect(byeStyleOf(null)).toBe('bye');
    expect(byeStyleOf(soloForm(null))).toBe('bye');
    expect(byeStyleOf(soloForm({ elimination: false, reasons: [], revive_failed: false }))).toBe(
      'solo',
    );
    expect(
      byeStyleOf(soloForm({ elimination: true, reasons: ['Over time'], revive_failed: false })),
    ).toBe('solo_elimination');
    expect(BYE_STYLES).toEqual(['bye', 'solo', 'solo_elimination']);
  });

  it('keeps what the organiser typed when they change style', () => {
    const typed = { ...soloForm(null), reasons: ['Wrong recipe'], on: true, elimination: true };
    expect(soloFormForStyle('solo', typed)).toMatchObject({
      on: true,
      elimination: false,
      reasons: ['Wrong recipe'],
    });
    expect(soloFormForStyle('bye', typed).on).toBe(false);
    expect(soloFormForStyle('solo_elimination', soloFormForStyle('solo', typed))).toMatchObject({
      on: true,
      elimination: true,
      reasons: ['Wrong recipe'],
    });
  });
});

describe('the stored module (the same cases as pgTAP 099)', () => {
  it('stores nothing when off', () => {
    expect(soloModuleFromForm(soloForm(null))).toEqual({});
  });

  it('stores one shape: without elimination no reasons and nothing to revive', () => {
    const form = { ...soloFormForStyle('solo'), reasons: ['Over time'], reviveFailed: true };
    expect(soloModuleFromForm(form)).toEqual({
      solo_round: { elimination: false, reasons: [], revive_failed: false },
    });
  });

  it('tidies the reasons, drops a repeat ignoring case, and keeps at most eight', () => {
    expect(tidyReason('  Over   time ')).toBe('Over time');
    expect(tidyReasons(['  Over   time ', 'over TIME', 'Wrong artwork'])).toEqual([
      'Over time',
      'Wrong artwork',
    ]);
    const ten = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
    expect(tidyReasons(ten)).toEqual(ten.slice(0, MAX_REASONS));
    expect(
      soloModuleFromForm({ on: true, elimination: true, reasons: ten }).solo_round.reasons,
    ).toHaveLength(8);
  });

  it('starts an eliminating setup with the default reasons', () => {
    const form = soloFormForStyle('solo_elimination');
    expect(form.reasons).toEqual([...DEFAULT_REASONS]);
    expect(soloProblem(form)).toBeNull();
  });

  it('refuses an eliminating setup with no reason or a reason that is too long', () => {
    expect(soloProblem({ on: true, elimination: true, reasons: [] })).toBe('reasons_missing');
    expect(soloProblem({ on: true, elimination: true, reasons: ['  '] })).toBe('reasons_missing');
    expect(soloProblem({ on: true, elimination: true, reasons: ['x'.repeat(41)] })).toBe(
      'reason_too_long',
    );
    expect(soloProblem({ on: true, elimination: false, reasons: [] })).toBeNull();
    expect(soloProblem({ on: false, elimination: true, reasons: [] })).toBeNull();
  });

  it('is not a latte art rule: the reasons are the event’s own words', () => {
    const form = { on: true, elimination: true, reasons: ['Wrong recipe', 'Missed a step'] };
    expect(soloModuleFromForm(form).solo_round.reasons).toEqual(['Wrong recipe', 'Missed a step']);
  });
});

describe('what a surface says', () => {
  it('the console says why a brewer is out; a public surface never does', () => {
    const failed = { soloOutcome: 'failed', soloReason: 'Over time' };
    const passed = { soloOutcome: 'advanced', soloReason: null };
    expect(soloResultLine(failed)).toBe('Out: Over time');
    expect(soloResultLine(passed)).toBe('Through');
    expect(soloPublicLine(failed)).toBe('Out');
    expect(soloPublicLine(passed)).toBe('Through');
  });
});
