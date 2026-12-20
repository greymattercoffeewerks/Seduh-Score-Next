import { expect, it } from 'vitest';
import { parseResultsCsv } from './csv.js';

it('reads BOM, CRLF, semicolons, mixed-case aliases and reordered fields', () => {
  expect(
    parseResultsCsv('\uFEFFCAFE;Name;Country;PoSiTion\r\n"Club; A";"Sam, ""Lee""";bn;1\r\n'),
  ).toEqual({
    rows: [{ place: '1', name: 'Sam, "Lee"', team: 'Club; A', country: 'bn' }],
    problems: [],
  });
});
it('assumes the default order without a header and keeps quoted commas and newlines', () => {
  expect(parseResultsCsv('1,"A, B","Cafe\nNorth",SG\n2,Jo').rows).toEqual([
    { place: '1', name: 'A, B', team: 'Cafe\nNorth', country: 'SG' },
    { place: '2', name: 'Jo', team: '', country: '' },
  ]);
});
it('reads the standard headings in any order', () => {
  expect(parseResultsCsv('team,country,place,name\nX,BN,1,A').rows[0]).toEqual({
    team: 'X',
    country: 'BN',
    name: 'A',
    place: '1',
  });
});
it.each(['=cmd', '+cmd', '-cmd', '@cmd'])('retains %s as literal data', (value) => {
  expect(parseResultsCsv('name,place\n' + value + ',1').rows[0].name).toBe(value);
});
it('allows 200 physical lines including a header and refuses 201', () => {
  const text = 'place,name\n' + '1,A\n'.repeat(199);
  expect(parseResultsCsv(text).rows).toHaveLength(199);
  expect(parseResultsCsv(text + '2,B')).toEqual({
    rows: [],
    problems: [{ line: 201, code: 'too_many' }],
  });
});
it.each([
  ['place,name\n1,"bad', 2, 'csv_quotes'],
  ['1,A\n2,X"Y', 2, 'csv_quotes'],
  ['1,A,B,C,D', 1, 'csv_columns'],
  ['place,name,position', 1, 'csv_columns'],
])('reports syntax errors in %s', (text, line, code) => {
  expect(parseResultsCsv(text).problems).toEqual([{ line, code }]);
});
it('reports original physical lines before sorting, skipping blanks or importing', () => {
  expect(parseResultsCsv('place,name\n\n3,"A\nB"\n0,\n', { validate: true }).problems).toEqual([
    { line: 5, code: 'place_invalid' },
    { line: 5, code: 'name_required' },
  ]);
});
