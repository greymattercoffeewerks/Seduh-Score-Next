import { isCountryCode } from '../../core/country.js';
import { cleanOrgName } from '../../core/orgLabel.js';

export const MAX_PLACINGS = 64;

// The shared cleaner covers the embedding, override and isolate controls.
// Strip the Arabic Letter Mark as well, including from numeric text.
export function cleanText(value) {
  return cleanOrgName(typeof value === 'string' ? value.replaceAll('\u061c', '') : '');
}

// Row numbers start at one. Zero marks a problem with the list itself.
export function normalisePlacings(rows) {
  const problems = [];
  const placings = [];
  if (!Array.isArray(rows) || !rows.length) problems.push({ code: 'too_few', row: 0 });
  else if (rows.length > MAX_PLACINGS) problems.push({ code: 'too_many', row: 0 });
  else
    for (const [index, entry] of rows.entries()) {
      const issue = (code) => problems.push({ code, row: index + 1 });
      const raw = entry?.place;
      const digits = cleanText(raw);
      const place = typeof raw === 'number' ? raw : /^\d+$/.test(digits) ? Number(digits) : NaN;
      const name = cleanText(entry?.name);
      const team = cleanText(entry?.team);
      const code = cleanText(entry?.country);
      const country = code.toUpperCase();
      if (!Number.isInteger(place) || place < 1 || place > 999) issue('place_invalid');
      if (!name) issue('name_required');
      else if ([...name].length > 120) issue('name_too_long');
      if ([...team].length > 120) issue('team_too_long');
      if (
        entry?.country != null &&
        (typeof entry.country !== 'string' ||
          (code && (!/^[a-z]{2}$/i.test(code) || !isCountryCode(country))))
      )
        issue('country_invalid');
      placings.push({ place, name, team, country });
    }
  // Stable sort preserves the organiser's order within a tie. Never renumber.
  return {
    ok: !problems.length,
    placings: problems.length ? [] : placings.sort((a, b) => a.place - b.place),
    problems,
  };
}
