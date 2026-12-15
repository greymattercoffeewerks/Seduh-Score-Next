// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { loadDemo, describeDemoError, describeDemoLoaded, DEMO_STAGES } from './demo.js';

describe('loadDemo', () => {
  function clientReturning(result) {
    const calls = [];
    return {
      calls,
      rpc: (name, args) => {
        calls.push([name, args]);
        return Promise.resolve(result);
      },
    };
  }

  it('asks for the stage it is given and returns the counts', async () => {
    const reply = { teams: 20, judges: 8, matches: 10, confirmed: 9 };
    const client = clientReturning({ data: reply, error: null });
    await expect(loadDemo('org1', 'ev1', 'round1_last_match', client)).resolves.toEqual(reply);
    expect(client.calls).toEqual([
      [
        'load_btc_demo_field',
        { p_org_id: 'org1', p_event_id: 'ev1', p_stage: 'round1_last_match' },
      ],
    ]);
  });

  it('names the three stages the database knows', () => {
    expect(DEMO_STAGES).toEqual({
      roster: 'roster',
      round1: 'round1_last_match',
      round2: 'round2_done',
    });
  });

  it('throws the raw RPC error rather than swallowing it', async () => {
    const error = { code: 'P0001', hint: 'demo_not_test', message: 'x' };
    const client = clientReturning({ data: null, error });
    await expect(loadDemo('org1', 'ev1', 'roster', client)).rejects.toBe(error);
  });
});

describe('describeDemoError', () => {
  it('explains each refusal the database can give, keyed on the hint', () => {
    expect(describeDemoError({ code: 'P0001', hint: 'demo_not_test', message: 'x' })).toMatch(
      /loads only into a test event/i,
    );
    expect(describeDemoError({ code: 'P0001', hint: 'demo_not_btc', message: 'x' })).toMatch(
      /for BTC events only/i,
    );
    expect(
      describeDemoError({ code: 'P0001', hint: 'demo_event_not_found', message: 'x' }),
    ).toMatch(/could not find this event/i);
  });

  it('explains an unknown stage', () => {
    expect(describeDemoError({ code: 'P0001', hint: 'demo_stage_invalid', message: 'x' })).toMatch(
      /not available/i,
    );
  });

  it('does not depend on the wording: the message text without a hint is a generic failure', () => {
    expect(
      describeDemoError({
        code: 'P0001',
        message: 'load_btc_demo: demo data can only be loaded into a test event',
      }),
    ).toMatch(/something went wrong/i);
  });

  it("falls back to the generic message for an unknown hint, and keeps a plain Error's own text", () => {
    expect(describeDemoError({ code: 'P0001', hint: 'something_new', message: 'x' })).toMatch(
      /something went wrong/i,
    );
    expect(describeDemoError(new Error('Own message.'))).toBe('Own message.');
  });
});

describe('describeDemoLoaded', () => {
  it('says both rounds are scored when every match is confirmed, and what to do next', () => {
    expect(describeDemoLoaded({ teams: 20, judges: 8, matches: 20, confirmed: 20 })).toBe(
      'Demo loaded: 20 teams and 8 judges, both preliminary rounds scored. Lock the top 8 in Standings when you are ready.',
    );
  });

  it('says one Round 1 match is left when some are unconfirmed, and what to do next', () => {
    expect(describeDemoLoaded({ teams: 20, judges: 8, matches: 10, confirmed: 9 })).toBe(
      'Demo loaded: 20 teams and 8 judges. Round 1 has one match left to score; confirm it, then draw Round 2.',
    );
  });

  it('says plainly when only the roster was loaded', () => {
    expect(describeDemoLoaded({ teams: 20, judges: 8, matches: 0, confirmed: 0 })).toBe(
      'Demo roster loaded: 20 teams and 8 judges, no matches.',
    );
  });
});
