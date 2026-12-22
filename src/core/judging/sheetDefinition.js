const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value, max = 40) =>
  typeof value === 'string' && value.length > 0 && [...value].length <= max;
const validWeight = (value) =>
  Number.isFinite(value) && value > 0 && value <= 1000 && Number(value.toFixed(4)) === value;
const whole = Number.isInteger;

// Mirror app.judge_definition_problems. Each line and its options share a one-based path.
export function validateDefinition(def) {
  const problems = [];
  const issue = (code, path) => problems.push({ code, path });
  function weight(item, path) {
    if (record(item) && Object.hasOwn(item, 'weight') && !validWeight(item.weight)) {
      issue('weight_invalid', path);
      return false;
    }
    return true;
  }
  function choices(options, path) {
    if (!Array.isArray(options) || options.length < 2 || options.length > 20) {
      issue('choice_options_invalid', path);
      return;
    }
    const seen = new Set();
    for (const option of options) {
      if (!weight(option, path)) continue;
      if (!record(option) || !text(option.key) || !whole(option.points) || seen.has(option.key)) {
        issue('choice_option_invalid', path);
        break;
      }
      seen.add(option.key);
    }
  }
  if (!record(def)) return { ok: false, problems: [{ code: 'definition_invalid', path: '' }] };
  if (!text(def.key)) issue('key_invalid', 'key');
  if (!whole(def.version) || def.version < 1) issue('version_invalid', 'version');
  if (Object.hasOwn(def, 'cups') && (!whole(def.cups) || def.cups < 1 || def.cups > 3))
    issue('cups_invalid', 'cups');
  if (
    !Array.isArray(def.roles) ||
    !def.roles.length ||
    !Array.from(def.roles).every((role) => text(role))
  )
    issue('roles_invalid', 'roles');
  weight(def, 'weight');
  if (
    Object.hasOwn(def, 'role_weights') &&
    (!record(def.role_weights) ||
      Object.entries(def.role_weights).some(
        ([key, value]) =>
          !Array.isArray(def.roles) || !def.roles.includes(key) || !validWeight(value),
      ))
  )
    issue('weight_invalid', 'role_weights');
  if (Object.hasOwn(def, 'max_basis') && !['raw', 'weighted'].includes(def.max_basis))
    issue('max_basis_invalid', 'max_basis');
  if (
    Object.hasOwn(def, 'rounding') &&
    (!whole(def.rounding) || def.rounding < 0 || def.rounding > 4)
  )
    issue('rounding_invalid', 'rounding');
  if (!Array.isArray(def.lines) || !def.lines.length || def.lines.length > 60) {
    issue('lines_invalid', 'lines');
    return { ok: false, problems };
  }
  const keys = new Set();
  for (const [index, line] of def.lines.entries()) {
    const path = 'lines.' + (index + 1);
    if (!record(line)) {
      issue('line_invalid', path);
      continue;
    }
    if (!text(line.key)) issue('line_key_invalid', path);
    else if (keys.has(line.key)) issue('line_key_duplicate', path);
    else keys.add(line.key);
    if (!text(line.label, 120)) issue('line_label_invalid', path);
    if (Object.hasOwn(line, 'required') && typeof line.required !== 'boolean')
      issue('line_required_invalid', path);
    weight(line, path);
    switch (line.kind) {
      case 'points': {
        const { min, max, step } = line;
        if (![min, max, step].every(whole) || max <= min || step < 1)
          issue('points_range_invalid', path);
        break;
      }
      case 'choice':
        choices(line.options, path);
        break;
      case 'flag':
        if (!whole(line.points_if_yes)) issue('flag_points_invalid', path);
        break;
      case 'note':
        if (!whole(line.max_length) || line.max_length < 1 || line.max_length > 500)
          issue('note_length_invalid', path);
        break;
      default:
        issue('line_kind_invalid', path);
    }
  }
  if (Object.hasOwn(def, 'sections')) {
    if (!Array.isArray(def.sections) || def.sections.length > 30)
      issue('sections_invalid', 'sections');
    else {
      const assigned = new Set();
      for (const [index, section] of def.sections.entries()) {
        const path = 'sections.' + (index + 1);
        if (!record(section)) {
          issue('sections_invalid', path);
          continue;
        }
        weight(section, path);
        const refs = section.line_keys;
        if (!Array.isArray(refs) || !refs.length || refs.some((key) => !keys.has(key)))
          issue('section_line_unknown', path);
        if (!Array.isArray(refs)) continue;
        // SQL compares the text of each reference and excludes nulls from count(distinct).
        const names = refs.map(String);
        if (
          refs.includes(null) ||
          new Set(names).size !== refs.length ||
          names.some((key) => assigned.has(key))
        )
          issue('section_line_duplicate', path);
        for (const key of refs) if (typeof key === 'string') assigned.add(key);
      }
    }
  }
  return { ok: !problems.length, problems };
}
