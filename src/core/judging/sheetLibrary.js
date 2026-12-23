// The sheets an organiser can pick from in the setup screen. Only SAMPLE sheets live here: they exist so the setup,
// judge phone and review screens can be built and tried. None of them is an official competition sheet, and none may
// carry the name of a competition body. A real sheet is added as one more entry (same shape as a definition,
// `validateDefinition`), with no screen change. `weight` is optional and defaults to 1 (see sheetDefinition.js).

const sensory = {
  key: 'sample_sensory_v1',
  version: 1,
  title: 'Sample sensory sheet',
  roles: ['sensory'],
  lines: [
    { key: 'aroma', label: 'Aroma', kind: 'points', min: 0, max: 8, step: 1 },
    { key: 'flavour', label: 'Flavour', kind: 'points', min: 0, max: 8, step: 1 },
    { key: 'aftertaste', label: 'Aftertaste', kind: 'points', min: 0, max: 8, step: 1 },
    { key: 'comment', label: 'Comment', kind: 'note', required: false, max_length: 120 },
  ],
};

const technical = {
  key: 'sample_technical_v1',
  version: 1,
  title: 'Sample technical sheet',
  roles: ['technical'],
  lines: [
    { key: 'workflow', label: 'Workflow', kind: 'points', min: 0, max: 8, step: 1 },
    { key: 'cleanliness', label: 'Cleanliness', kind: 'points', min: 0, max: 8, step: 1 },
    { key: 'penalty', label: 'Penalty applied', kind: 'flag', points_if_yes: -2 },
    { key: 'comment', label: 'Comment', kind: 'note', required: false, max_length: 120 },
  ],
};

const head = {
  key: 'sample_head_v1',
  version: 1,
  title: 'Sample head judge sheet',
  roles: ['head'],
  lines: [
    { key: 'overall', label: 'Overall impression', kind: 'points', min: 0, max: 8, step: 1 },
    { key: 'workflow', label: 'Workflow', kind: 'points', min: 0, max: 8, step: 1 },
    { key: 'comment', label: 'Comment', kind: 'note', required: false, max_length: 120 },
  ],
};

export const SHEET_LIBRARY = Object.freeze([sensory, technical, head]);

// Role keys with the label an organiser reads. Every role a library sheet lists must be here.
export const ROLE_LABELS = Object.freeze({
  sensory: 'Sensory judges',
  technical: 'Technical judges',
  head: 'Head judge',
});

// One judge's role, as a seat label.
export const SEAT_LABELS = Object.freeze({
  sensory: 'Sensory judge',
  technical: 'Technical judge',
  head: 'Head judge',
});

// The roles a library offers, in a stable order (labelled roles first).
export function libraryRoles(library = SHEET_LIBRARY) {
  const seen = new Set(library.flatMap((sheet) => sheet.roles));
  return [
    ...Object.keys(ROLE_LABELS).filter((r) => seen.has(r)),
    ...[...seen].filter((r) => !(r in ROLE_LABELS)),
  ];
}

export function sheetsForRole(role, library = SHEET_LIBRARY) {
  return library.filter((sheet) => sheet.roles.includes(role));
}
