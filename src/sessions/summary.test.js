import { describe, it, expect } from 'vitest';
import {
  summaryModel,
  summaryCsv,
  summaryFilename,
  csvSafe,
  isSummarisable,
  formatDay,
} from './summary.js';

const res = (o) => ({
  n: 0,
  like: 0,
  neutral: 0,
  dislike: 0,
  tenSum: 0,
  buyYes: 0,
  buyMaybe: 0,
  buyNo: 0,
  ...o,
});
const view = (o = {}) => ({
  id: 's1',
  name: 'Kopi Awak training',
  phase: 'ended',
  tier: 'community',
  scale: 'reaction',
  askBuy: false,
  isTest: false,
  createdAt: '2027-01-02T01:30:00Z',
  samples: [{ id: 'A' }, { id: 'B' }, { id: 'C' }],
  guests: [
    { nickname: 'Aisha', shareContact: true, contact: 'aisha@example.test' },
    { nickname: 'Bo', shareContact: false, contact: '' },
  ],
  results: [
    res({
      id: 'A',
      revealName: 'Guji',
      info: [
        { label: 'Name', value: 'Guji' },
        { label: 'Origin', value: 'Ethiopia' },
      ],
      n: 2,
      like: 1,
      dislike: 1,
    }),
    res({ id: 'B', revealName: 'Huila', info: [{ label: 'Name', value: 'Huila' }], n: 2, like: 2 }),
    res({ id: 'C' }),
  ],
  ...o,
});

describe('summaryModel', () => {
  it('ranks the cups as the screen does and says "No answers" for a cup nobody rated', () => {
    const m = summaryModel(view(), { timeZone: 'UTC' });
    expect(m.rows.map((r) => [r.place, r.cup, r.score])).toEqual([
      [1, 'B', '100% liked'],
      [2, 'A', '50% liked'],
      [null, 'C', 'No answers'],
    ]);
    expect(m).toMatchObject({
      day: '2 Jan 2027',
      status: 'Ended',
      plan: 'Community',
      guestCount: 2,
      sharedCount: 1,
      cupCount: 3,
    });
    expect(m.rows.find((r) => r.cup === 'A').details).toBe('Ethiopia');
  });
  it('carries the test flag, and only a session that really is a test', () => {
    expect(summaryModel(view({ isTest: true })).isTest).toBe(true);
    expect(summaryModel(view({ isTest: undefined })).isTest).toBe(false);
  });
  it('only a revealed or ended session can be summarised', () => {
    expect(
      ['lobby', 'tasting', 'revealed', 'ended'].map((phase) => isSummarisable({ phase })),
    ).toEqual([false, false, true, true]);
  });
  it('a bad date is empty, not "Invalid Date"', () => {
    expect(formatDay('nonsense')).toBe('');
    expect(summaryModel(view({ createdAt: undefined })).day).toBe('');
  });
});

describe('summaryCsv', () => {
  it('has the three sections and lists only guests who shared, with what they shared', () => {
    const csv = summaryCsv(view(), { timeZone: 'UTC' });
    expect(csv).toMatch(/^Session\r\nField,Value\r\nSession,Kopi Awak training/);
    expect(csv).toContain('Results by cup');
    expect(csv).toContain(
      'Guests who shared their details\r\nNickname,Shared with you\r\nAisha,aisha@example.test',
    );
    expect(csv).not.toContain('Bo');
  });
  it('marks a test session', () => {
    expect(summaryCsv(view({ isTest: true }))).toContain('Test session,Yes: not a real tasting');
    expect(summaryCsv(view())).toContain('Test session,No');
  });
  it('a guest cannot plant a spreadsheet formula', () => {
    expect(['=1+1', '+1', '-1', '@SUM(A1)', '\tx', 'fine'].map(csvSafe)).toEqual([
      "'=1+1",
      "'+1",
      "'-1",
      "'@SUM(A1)",
      "'\tx",
      'fine',
    ]);
    const v = view({
      guests: [{ nickname: '=HYPERLINK("http://x")', shareContact: true, contact: '@evil' }],
    });
    const csv = summaryCsv(v);
    expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(csv).toContain("'@evil");
  });
  it('uses the 1 to 10 columns and the buying columns only when they apply', () => {
    const ten = summaryCsv(
      view({
        scale: 'ten',
        askBuy: true,
        tier: 'session',
        results: [res({ id: 'A', n: 4, tenSum: 30, buyYes: 1, buyNo: 1 })],
      }),
    );
    expect(ten).toContain('Average (1 to 10)');
    expect(ten).toContain('Would buy: yes');
    expect(ten).not.toContain('Liked (%)');
    expect(ten).toContain(',7.5,1,0,1');
    const plain = summaryCsv(view());
    expect(plain).toContain('Liked (%)');
    expect(plain).not.toContain('Would buy');
  });
  it('an empty guest list is just the heading row', () => {
    expect(summaryCsv(view({ guests: [] }))).toMatch(/Nickname,Shared with you$/);
  });
});

describe('summaryFilename', () => {
  it('says TEST for a test session and is safe for any name', () => {
    expect(summaryFilename(view({ isTest: true }), 'csv', { timeZone: 'UTC' })).toBe(
      'TEST-seduh-session-kopi-awak-training-2027-01-02.csv',
    );
    expect(
      summaryFilename(view({ name: '../../Café: ☕ night!' }), 'pdf', { timeZone: 'UTC' }),
    ).toBe('seduh-session-caf-night-2027-01-02.pdf');
    expect(summaryFilename(view({ name: '☕', createdAt: 'x' }), 'csv')).toBe(
      'seduh-session-session.csv',
    );
  });
});
