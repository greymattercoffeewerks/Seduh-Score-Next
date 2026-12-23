import { combinedTotal, sheetMaximum, weightedTotal } from './weightedTotal.js';

// What the organiser reads before confirming a unit. Pure: `config` is judge_config_get's answer (definitions,
// role_map), `sheets` is judge_review_sheets' (seat, judge_name, role_key, subject_key, answers), `subjects` the unit's
// [{ key, label }].
//
// Sheets are grouped by the definition their role maps to. Each group gets its own combined total (the sheet's own
// weights and role weights, `combinedTotal`) and its maximum. Totals of DIFFERENT sheets are never added together here:
// how a sensory and a technical sheet combine into one result is the competition's rule, not this module's.
export function reviewRows(config, sheets, subjects) {
  const defs = new Map((config?.definitions ?? []).map((def) => [def.key, def]));
  const roleMap = config?.role_map ?? {};
  return subjects.map((subject) => {
    const mine = sheets.filter((sheet) => sheet.subject_key === subject.key);
    const groups = [];
    for (const key of new Set(mine.map((sheet) => roleMap[sheet.role_key]))) {
      const def = defs.get(key);
      const inGroup = mine.filter((sheet) => roleMap[sheet.role_key] === key);
      groups.push({
        definitionKey: key ?? null,
        roles: [...new Set(inGroup.map((sheet) => sheet.role_key))],
        judges: inGroup.map((sheet) => ({
          seat: sheet.seat,
          name: sheet.judge_name,
          role: sheet.role_key,
          total: def ? weightedTotal(def, sheet.answers) : null,
        })),
        total: def
          ? combinedTotal(
              def,
              inGroup.map(({ role_key: role, answers }) => ({ role, answers })),
            )
          : null,
        maximum: def ? sheetMaximum(def) : null,
      });
    }
    groups.sort((a, b) => String(a.definitionKey).localeCompare(String(b.definitionKey)));
    return { key: subject.key, label: subject.label, groups };
  });
}

// True when every sheet could be scored. A sheet the setup cannot score (unknown role, invalid answers) blocks Confirm:
// the organiser must not confirm a unit whose numbers are blank.
export function allScorable(rows) {
  return (
    rows.length > 0 &&
    rows.every(
      (row) =>
        row.groups.length > 0 &&
        row.groups.every((g) => g.total !== null && g.judges.every((j) => j.total !== null)),
    )
  );
}
