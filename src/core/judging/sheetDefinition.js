const text = (value) => typeof value === 'string' && value.trim().length > 0;
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const whole = Number.isSafeInteger;

export function validateDefinition(def) {
  const problems = [];
  const issue = (code, path) => problems.push({ code, path });
  function weight(item, path) {
    if (Object.hasOwn(item, 'weight') && item.weight !== 1)
      issue('weight_unsupported', path + 'weight');
  }
  function line(item, path) {
    if (!text(item.label)) issue('label_invalid', path + 'label');
    if (Object.hasOwn(item, 'required') && typeof item.required !== 'boolean')
      issue('required_invalid', path + 'required');
    weight(item, path);
    switch (item.kind) {
      case 'points':
        if (!whole(item.min)) issue('min_invalid', path + 'min');
        if (!whole(item.max) || (whole(item.min) && item.max <= item.min))
          issue('max_invalid', path + 'max');
        if (!whole(item.step) || item.step < 1) issue('step_invalid', path + 'step');
        break;
      case 'choice': {
        if (!Array.isArray(item.options) || item.options.length < 2) {
          issue('options_invalid', path + 'options');
          break;
        }
        const seen = new Set();
        for (const [i, option] of item.options.entries()) {
          const at = path + 'options.' + i;
          if (!record(option) || !text(option.key) || !text(option.label) || !whole(option.points))
            issue('option_invalid', at);
          else if (seen.has(option.key)) issue('option_duplicate', at + '.key');
          else seen.add(option.key);
        }
        break;
      }
      case 'flag':
        if (!whole(item.points_if_yes)) issue('penalty_invalid', path + 'points_if_yes');
        break;
      case 'note':
        if (!whole(item.max_length) || item.max_length < 1 || item.max_length > 500)
          issue('length_invalid', path + 'max_length');
        break;
      default:
        issue('kind_invalid', path + 'kind');
    }
  }
  if (!record(def)) return { ok: false, problems: [{ code: 'definition_invalid', path: '' }] };
  weight(def, '');
  if (!text(def.key)) issue('key_invalid', 'key');
  if (!whole(def.version) || def.version < 1) issue('version_invalid', 'version');
  if (def.cups !== undefined && (!whole(def.cups) || def.cups < 1 || def.cups > 3))
    issue('cups_invalid', 'cups');
  if (
    !Array.isArray(def.roles) ||
    !def.roles.length ||
    !Array.from(def.roles).every(text) ||
    new Set(def.roles).size !== def.roles.length
  )
    issue('roles_invalid', 'roles');
  if (def.sections !== undefined) {
    if (!Array.isArray(def.sections)) issue('sections_invalid', 'sections');
    else
      for (const [i, section] of def.sections.entries()) {
        if (!record(section)) issue('section_invalid', 'sections.' + i);
        else weight(section, 'sections.' + i + '.');
      }
  }
  const keys = new Set();
  if (!Array.isArray(def.lines) || !def.lines.length) issue('lines_invalid', 'lines');
  else
    for (const [i, item] of def.lines.entries()) {
      const path = 'lines.' + i + '.';
      if (!record(item)) {
        issue('line_invalid', 'lines.' + i);
        continue;
      }
      if (!text(item.key) || item.key.length > 40) issue('key_invalid', path + 'key');
      else if (keys.has(item.key)) issue('line_duplicate', path + 'key');
      else keys.add(item.key);
      line(item, path);
    }
  return { ok: !problems.length, problems };
}
