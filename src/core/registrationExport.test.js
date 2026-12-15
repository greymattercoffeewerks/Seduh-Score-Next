// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { buildRegistrationsTable, safeCell } from './registrationExport.js';
import { buildCsv } from './export.js';

const SPEC = {
  titleKey: 'teamName',
  contact: [
    { key: 'teamName', label: 'Team name', type: 'text' },
    { key: 'country', label: 'Team country', type: 'country' },
    { key: 'email', label: 'Contact email', type: 'email' },
    { key: 'phone', label: 'Contact phone', type: 'phone' },
  ],
  members: {
    count: 2,
    label: 'Competitor',
    fields: [{ key: 'name', label: 'Name', type: 'text' }],
  },
};
const NOW = Date.parse('2027-01-14T01:00:00Z');
const row = (over = {}) => ({
  reference: 'SS-7K4M-2QX9',
  contact: { teamName: 'Team A', country: 'BN', email: 'a@x.com', phone: '+6737123456' },
  members: [{ name: 'Aisha' }],
  email: 'a@x.com',
  registered_at: '2027-01-12T01:00:00Z',
  fee_received_on: '2027-01-13',
  withdrawn_at: null,
  on_roster_at: null,
  ...over,
});

describe('safeCell', () => {
  it('defends formula starters but leaves a dialable phone alone', () => {
    expect(safeCell('=HYPERLINK("x")')).toBe(`'=HYPERLINK("x")`);
    expect(safeCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(safeCell('-2+3')).toBe("'-2+3");
    expect(safeCell('+6737123456')).toBe('+6737123456');
    expect(safeCell('+cmd|calc')).toBe("'+cmd|calc");
    expect(safeCell(null)).toBe('');
    expect(safeCell('Team A')).toBe('Team A');
  });
});

describe('formula defence beyond the first character', () => {
  it('sees a formula after spaces, line breaks and control characters', () => {
    expect(safeCell(' =1+1')).toBe("' =1+1");
    expect(safeCell('\n=1+1')).toBe("' =1+1");
    expect(safeCell('ok\r\n=1+1')).toBe('ok =1+1');
    expect(safeCell('\u200b@SUM(1)')).toBe("'\u200b@SUM(1)");
    expect(safeCell('＝1+1')).toBe("'＝1+1");
  });
  it('leaves no line break in a cell', () => {
    expect(safeCell('Team\nA')).toBe('Team A');
  });
});

describe('a test event', () => {
  it('says TEST in the first column of every row', () => {
    const t = buildRegistrationsTable([row()], { fee_mode: 'none' }, SPEC, NOW, { isTest: true });
    expect(t.columns[0].label).toBe('Test event');
    expect(t.rows.every((r) => r.test === 'TEST')).toBe(true);
    const plain = buildRegistrationsTable([row()], { fee_mode: 'none' }, SPEC, NOW);
    expect(plain.columns[0].label).toBe('Reference');
  });
});

describe('buildRegistrationsTable', () => {
  const settings = { fee_mode: 'deadline', fee_deadline_hours: 48 };
  it('has a column per field and per member field, with a row per registration', () => {
    const t = buildRegistrationsTable([row()], settings, SPEC, NOW);
    expect(t.columns.map((c) => c.label)).toEqual([
      'Reference',
      'Status',
      'Registered (UTC)',
      'Fee received on',
      'Fee note',
      'Team name',
      'Team country',
      'Contact email',
      'Contact phone',
      'Competitor 1 Name',
      'Competitor 2 Name',
    ]);
    expect(t.rows).toHaveLength(1);
    expect(t.rows[0]['m1.name']).toBe('Aisha');
    expect(t.rows[0]['m2.name']).toBe('');
    expect(t.rows[0].status).toBe('Ready');
  });
  it('writes a hostile name as text, not a formula, in the CSV', () => {
    const t = buildRegistrationsTable(
      [
        row({
          contact: { teamName: '=1+1', country: 'BN', email: 'a@x.com', phone: '+6737123456' },
        }),
      ],
      settings,
      SPEC,
      NOW,
    );
    expect(buildCsv(t)).toContain("'=1+1");
    expect(buildCsv(t)).not.toMatch(/(^|,)=1\+1/m);
  });
  it('quotes commas in a name', () => {
    const t = buildRegistrationsTable(
      [row({ contact: { teamName: 'A, B' } })],
      settings,
      SPEC,
      NOW,
    );
    expect(buildCsv(t)).toContain('"A, B"');
  });
});
