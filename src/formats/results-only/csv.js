import { MAX_PLACINGS, normalisePlacings } from './placings.js';

const fields = ['place', 'name', 'team', 'country'];
function column(cell) {
  const key = cell.trim().toLowerCase();
  if (key === 'position') return 'place';
  if (key === 'cafe') return 'team';
  return key;
}

// The first separator outside quotes sets the dialect. Keep cells as strings,
// including formula prefixes. Any future spreadsheet export must escape them.
export function parseResultsCsv(text, { validate = false } = {}) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  if (lines.length > 200) return { rows: [], problems: [{ code: 'too_many', line: 201 }] };
  const rows = [],
    problems = [],
    sources = [];
  let columns,
    separator,
    quoted = false,
    closed = false,
    cell = '',
    cells = [],
    start = 1;
  function finishCell() {
    cells.push(cell);
    cell = '';
    closed = false;
  }
  for (const [index, line] of lines.entries()) {
    if (!quoted) {
      if (!line.trim()) continue;
      start = index + 1;
    }
    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (quoted) {
        if (char !== '"') cell += char;
        else if (line[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else if (char === ';' || char === ',') {
        separator ??= char;
        if (char === separator) finishCell();
        else cell += char;
      } else if (char === '"' && !cell && !closed) {
        quoted = true;
      } else if (char === '"' || closed) {
        return { rows: [], problems: [{ code: 'csv_quotes', line: start }] };
      } else cell += char;
    }
    if (quoted) {
      cell += '\n';
      continue;
    }
    finishCell();
    const values = cells;
    cells = [];
    if (!columns) {
      const keys = values.map(column);
      if (keys.includes('place') && keys.includes('name')) {
        if (new Set(keys).size !== keys.length || keys.some((key) => !fields.includes(key)))
          return { rows: [], problems: [{ code: 'csv_columns', line: start }] };
        columns = keys;
        continue;
      }
      columns = fields;
    }
    if (values.length > columns.length) {
      problems.push({ code: 'csv_columns', line: start });
      continue;
    }
    const row = { place: '', name: '', team: '', country: '' };
    values.forEach((value, i) => {
      row[columns[i]] = value;
    });
    rows.push(row);
    sources.push(start);
  }
  if (quoted) problems.push({ code: 'csv_quotes', line: start });
  // The entry screen asks for field errors on their original physical lines,
  // before sorting and excluding the header and blank lines.
  if (validate && !problems.length) {
    for (const { code, row } of normalisePlacings(rows).problems) {
      problems.push({ code, line: sources[row - 1] ?? sources[MAX_PLACINGS] ?? 1 });
    }
  }
  return { rows, problems };
}
