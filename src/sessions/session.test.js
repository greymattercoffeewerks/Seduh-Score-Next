import { describe, it, expect } from 'vitest';
import {
  createSession,
  joinGuest,
  startTasting,
  openNextSample,
  submitAnswer,
  reveal,
  endSession,
  editSample,
} from './session.js';
import { projectorView, guestView, sampleResults, namedBuyers } from './tally.js';
import { cleanTags } from './descriptors.js';

const samples = [
  { id: 'A', revealName: 'Brazil' },
  { id: 'B', revealName: 'Ethiopia' },
  { id: 'C', revealName: 'Colombia' },
];
const ok = (r) => {
  expect(r.error).toBeNull();
  return r.state;
};
const make = (o = {}) => ok(createSession({ name: 'Night', samples, ...o }));

describe('createSession', () => {
  it('refuses a missing name, no samples, too many samples', () => {
    expect(createSession({ name: ' ', samples }).error).toBe('name_required');
    expect(createSession({ name: 'x', samples: [] }).error).toBe('no_samples');
    const five = ['A', 'B', 'C', 'D', 'E'].map((id) => ({ id, revealName: id }));
    expect(createSession({ name: 'x', samples: five }).error).toBe('too_many_samples');
    expect(createSession({ name: 'x', tier: 'session', samples: five }).error).toBeNull();
  });
  it('free tier cannot choose 1 to 10 or buying interest', () => {
    expect(createSession({ name: 'x', samples, scale: 'ten' }).error).toBe('scale_not_in_tier');
    expect(createSession({ name: 'x', samples, askBuy: true }).error).toBe('buy_not_in_tier');
  });
});

describe('joining', () => {
  it('refuses the 21st guest on the free tier and keeps the first 20', () => {
    let s = make();
    for (let i = 0; i < 20; i += 1) s = ok(joinGuest(s, { id: `g${i}`, nickname: `Guest ${i}` }));
    const r = joinGuest(s, { id: 'g20', nickname: 'Late' });
    expect(r.error).toBe('guests_full');
    expect(Object.keys(r.state.guests)).toHaveLength(20);
  });
  it('joining twice with one id is one guest', () => {
    let s = make();
    s = ok(joinGuest(s, { id: 'a', nickname: 'Aisha' }));
    s = ok(joinGuest(s, { id: 'a', nickname: 'Aisha again' }));
    expect(Object.keys(s.guests)).toHaveLength(1);
    expect(s.guests.a.nickname).toBe('Aisha');
  });
  it('keeps contact only when the box was ticked', () => {
    let s = make();
    s = ok(joinGuest(s, { id: 'a', nickname: 'A', shareContact: false, contact: 'a@example.com' }));
    s = ok(joinGuest(s, { id: 'b', nickname: 'B', shareContact: true, contact: 'b@example.com' }));
    expect(s.guests.a.contact).toBe('');
    expect(s.guests.b.contact).toBe('b@example.com');
  });
  it('needs a nickname and an open session', () => {
    expect(joinGuest(make(), { id: 'a', nickname: '  ' }).error).toBe('nickname_required');
  });
});

describe('answering', () => {
  const ready = () => {
    let s = make({ tier: 'session', scale: 'reaction', askBuy: true });
    s = ok(
      joinGuest(s, { id: 'a', nickname: 'Aisha', shareContact: true, contact: 'a@example.com' }),
    );
    s = ok(joinGuest(s, { id: 'b', nickname: 'Budi' }));
    return ok(startTasting(s));
  };
  it('only the open sample can be answered', () => {
    const s = ready();
    expect(submitAnswer(s, 'a', 'B', { score: 'like' }).error).toBe('sample_not_open');
    expect(submitAnswer(ok(openNextSample(s)), 'a', 'B', { score: 'like' }).error).toBeNull();
  });
  it('a locked answer cannot be changed by sending another', () => {
    let s = ready();
    s = ok(submitAnswer(s, 'a', 'A', { score: 'like' }));
    s = ok(submitAnswer(s, 'a', 'A', { score: 'dislike' }));
    expect(s.answers.a.A.score).toBe('like');
  });
  it('rejects a score from the other scale and a bad buying answer', () => {
    const s = ready();
    expect(submitAnswer(s, 'a', 'A', { score: 7 }).error).toBe('bad_score');
    expect(submitAnswer(s, 'a', 'A', { score: 'like', buy: 'definitely' }).error).toBe('bad_buy');
  });
  it('1 to 10 accepts whole numbers 1 to 10 only', () => {
    let s = make({ tier: 'session', scale: 'ten' });
    s = ok(startTasting(ok(joinGuest(s, { id: 'a', nickname: 'A' }))));
    for (const bad of [0, 11, 5.5, '7', null])
      expect(submitAnswer(s, 'a', 'A', { score: bad }).error).toBe('bad_score');
    expect(submitAnswer(s, 'a', 'A', { score: 10 }).error).toBeNull();
  });
  it('a buying answer is ignored when the host did not ask', () => {
    let s = make();
    s = ok(startTasting(ok(joinGuest(s, { id: 'a', nickname: 'A' }))));
    s = ok(submitAnswer(s, 'a', 'A', { score: 'like', buy: 'yes' }));
    expect(s.answers.a.A.buy).toBeNull();
  });
  it('unknown guests and the wrong phase are refused', () => {
    expect(submitAnswer(ready(), 'zzz', 'A', { score: 'like' }).error).toBe('unknown_guest');
    expect(submitAnswer(make(), 'a', 'A', { score: 'like' }).error).toBe('wrong_phase');
  });
});

describe('hidden until the reveal', () => {
  const night = () => {
    let s = make({ tier: 'session', askBuy: true });
    s = ok(joinGuest(s, { id: 'a', nickname: 'Aisha' }));
    s = ok(joinGuest(s, { id: 'b', nickname: 'Budi' }));
    s = ok(startTasting(s));
    s = ok(submitAnswer(s, 'a', 'A', { score: 'like', tags: ['Berries'], buy: 'yes' }));
    s = ok(submitAnswer(s, 'b', 'A', { score: 'dislike', buy: 'no' }));
    return s;
  };
  it('the projector view before the reveal has counts and no scores, tags or buying answers', () => {
    const view = projectorView(night());
    expect(view.locked.A).toBe(2);
    expect(view.results).toBeUndefined();
    const text = JSON.stringify(view);
    for (const secret of ['like', 'dislike', 'Berries', 'yes', 'Brazil'])
      expect(text).not.toContain(secret);
  });
  it("a guest's view before the reveal never has another guest's answers or the sample names", () => {
    const view = guestView(night(), 'a');
    expect(view.results).toBeUndefined();
    const text = JSON.stringify(view);
    expect(text).not.toContain('Brazil');
    expect(text).not.toContain('Budi');
    expect(Object.keys(view.mine)).toEqual(['A']);
  });
  it('after the reveal the results appear, ranked, with percent liked and buying totals', () => {
    const s = ok(reveal(night()));
    const [first] = projectorView(s).results;
    expect(first).toMatchObject({ id: 'A', n: 2, like: 1, dislike: 1, percentLiked: 50 });
    expect(first.buy).toEqual({ yes: 1, maybe: 0, no: 1 });
    expect(first.topTags).toEqual([{ tag: 'Berries', count: 1 }]);
  });
  it('ranks higher scores first and keeps sample order on a tie', () => {
    let s = make();
    s = ok(joinGuest(s, { id: 'a', nickname: 'A' }));
    s = ok(startTasting(s));
    s = ok(openNextSample(s));
    s = ok(openNextSample(s));
    s = ok(submitAnswer(s, 'a', 'A', { score: 'neutral' }));
    s = ok(submitAnswer(s, 'a', 'B', { score: 'like' }));
    s = ok(submitAnswer(s, 'a', 'C', { score: 'neutral' }));
    expect(sampleResults(ok(reveal(s))).map((r) => r.id)).toEqual(['B', 'A', 'C']);
  });
  it('the 1 to 10 scale shows an average to one decimal', () => {
    let s = make({ tier: 'session', scale: 'ten' });
    s = ok(joinGuest(s, { id: 'a', nickname: 'A' }));
    s = ok(joinGuest(s, { id: 'b', nickname: 'B' }));
    s = ok(startTasting(s));
    s = ok(submitAnswer(s, 'a', 'A', { score: 8 }));
    s = ok(submitAnswer(s, 'b', 'A', { score: 7 }));
    expect(sampleResults(ok(reveal(s)))[0].average).toBe(7.5);
  });
  it('phases only move forward', () => {
    expect(reveal(make()).error).toBe('wrong_phase');
    expect(endSession(ok(startTasting(make()))).error).toBe('wrong_phase');
    const ended = ok(endSession(ok(reveal(ok(startTasting(make()))))));
    expect(joinGuest(ended, { id: 'z', nickname: 'Z' }).error).toBe('session_ended');
  });
});

describe('named buying interest', () => {
  it('lists only guests who ticked the share box', () => {
    let s = make({ tier: 'session', askBuy: true });
    s = ok(
      joinGuest(s, { id: 'a', nickname: 'Aisha', shareContact: true, contact: 'a@example.com' }),
    );
    s = ok(joinGuest(s, { id: 'b', nickname: 'Budi' }));
    s = ok(startTasting(s));
    s = ok(submitAnswer(s, 'a', 'A', { score: 'like', buy: 'yes' }));
    s = ok(submitAnswer(s, 'b', 'A', { score: 'like', buy: 'yes' }));
    const list = namedBuyers(s);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ nickname: 'Aisha', contact: 'a@example.com' });
    expect(JSON.stringify(list)).not.toContain('Budi');
  });
  it('is empty on the free tier', () => {
    expect(namedBuyers(make())).toEqual([]);
  });
});

describe('descriptors', () => {
  it('keeps list words, caps own words at three, drops duplicates and blanks', () => {
    expect(cleanTags(['Berries', 'berries', '  ', 'a', 'b', 'c', 'd'])).toEqual([
      'Berries',
      'a',
      'b',
      'c',
    ]);
  });
  it('trims long own words', () => {
    expect(cleanTags(['x'.repeat(60)])[0]).toHaveLength(24);
  });
});

describe('pace', () => {
  const mk = (pace) =>
    createSession({
      name: 'Night',
      tier: 'session',
      pace,
      samples: [
        { id: 'A', revealName: 'a' },
        { id: 'B', revealName: 'b' },
        { id: 'C', revealName: 'c' },
      ],
    }).state;
  it('guided: only the first cup opens, the host opens the rest', () => {
    let s = joinGuest(mk('guided'), { id: 'g', nickname: 'Ani' }).state;
    s = startTasting(s).state;
    expect(submitAnswer(s, 'g', 'C', { score: 'like' }).error).toBe('sample_not_open');
    expect(openNextSample(s).error).toBeNull();
  });
  it('open: every cup is open at once, in any order, and there is nothing to open next', () => {
    let s = joinGuest(mk('open'), { id: 'g', nickname: 'Ani' }).state;
    s = startTasting(s).state;
    expect(submitAnswer(s, 'g', 'C', { score: 'like' }).error).toBeNull();
    expect(openNextSample(s).error).toBe('all_open');
  });
  it('refuses an unknown pace', () => {
    expect(
      createSession({ name: 'x', pace: 'random', samples: [{ id: 'A', revealName: 'a' }] }).error,
    ).toBe('bad_pace');
  });
});

describe('blind and open', () => {
  const samples = [
    {
      id: 'A',
      revealName: 'Guji',
      details: { origin: ' Ethiopia ', maker: '', method: 'Washed', junk: 'x' },
    },
    { id: 'B', revealName: 'Huila' },
  ];
  const run = (mode) => {
    let s = createSession({ name: 'Night', tier: 'session', mode, samples }).state;
    s = joinGuest(s, { id: 'g', nickname: 'Ani' }).state;
    return startTasting(s).state;
  };
  it('keeps only filled, known details and trims them', () => {
    expect(run('blind').samples[0].details).toEqual({ origin: 'Ethiopia', method: 'Washed' });
  });
  it('blind: no detail reaches a guest or the projector before the reveal', () => {
    const s = run('blind');
    for (const view of [guestView(s, 'g'), projectorView(s)]) {
      expect(view.info).toEqual({});
      expect(JSON.stringify(view)).not.toMatch(/Guji|Ethiopia|Washed/);
    }
  });
  it('open: the details of open samples show while tasting, blanks never do, closed samples stay hidden', () => {
    const s = run('open');
    expect(guestView(s, 'g').info.A.map((l) => l.label)).toEqual(['Name', 'Origin', 'Process']);
    expect(guestView(s, 'g').info.B).toBeUndefined(); // guided pace: B is not open yet
  });
  it('shows the details after the reveal in either mode', () => {
    const s = reveal(run('blind')).state;
    expect(projectorView(s).results.find((r) => r.id === 'A').info.length).toBe(3);
  });
  it('refuses an unknown mode', () => {
    expect(createSession({ name: 'x', mode: 'peek', samples: [{ id: 'A' }] }).error).toBe(
      'bad_mode',
    );
  });
});

describe('cups nobody rated, and the buying question', () => {
  const night = () => {
    let s = make({ tier: 'session', askBuy: true });
    s = ok(joinGuest(s, { id: 'a', nickname: 'Aisha' }));
    s = ok(joinGuest(s, { id: 'b', nickname: 'Budi' }));
    s = ok(startTasting(s));
    s = ok(submitAnswer(s, 'a', 'A', { score: 'like', buy: 'yes' }));
    return ok(submitAnswer(s, 'b', 'A', { score: 'dislike' }));
  };
  it('keeps an unrated cup out of the ranking and says it has no answers', () => {
    const s = ok(reveal(night()));
    const rows = sampleResults(s);
    const unrated = rows.filter((r) => r.n === 0);
    expect(unrated.length).toBeGreaterThan(0);
    const firstUnrated = rows.findIndex((r) => r.n === 0);
    expect(rows.slice(firstUnrated).every((r) => r.n === 0)).toBe(true);
    for (const r of unrated) expect(r).toMatchObject({ answered: false, percentLiked: null });
  });
  it('counts only guests who answered the buying question', () => {
    const [first] = sampleResults(ok(reveal(night())));
    expect(first.buyN).toBe(first.buy.yes + first.buy.maybe + first.buy.no);
    expect(first.buyN).toBeLessThanOrEqual(first.n);
  });
});

describe('editSample (the host fills in the cups)', () => {
  it('sets a name and details in the lobby, and a blank value clears a field', () => {
    let s = make();
    s = ok(
      editSample(s, 'A', {
        revealName: '  Guji  ',
        details: { origin: 'Ethiopia', maker: 'Farm X' },
      }),
    );
    expect(s.samples[0]).toMatchObject({
      revealName: 'Guji',
      details: { origin: 'Ethiopia', maker: 'Farm X' },
    });
    s = ok(editSample(s, 'A', { details: { maker: '   ' } }));
    expect(s.samples[0].details).toEqual({ origin: 'Ethiopia' });
  });
  it('refuses once tasting has started, and for an unknown cup', () => {
    const s = make();
    expect(editSample(s, 'Z', { revealName: 'x' }).error).toBe('unknown_sample');
    expect(editSample(ok(startTasting(s)), 'A', { revealName: 'x' }).error).toBe('wrong_phase');
  });
});
