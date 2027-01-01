// Plain-words taste descriptors a guest can tap. Written for this project (not a copy of any published flavour wheel).
// A host may replace the list per session; a guest may add a few of their own.
export const DEFAULT_DESCRIPTORS = Object.freeze([
  'Berries',
  'Flowers',
  'Citrus',
  'Stone fruit',
  'Chocolate',
  'Nuts',
  'Caramel',
  'Spice',
  'Tea',
  'Smoky',
  'Sour',
  'Bitter',
]);

export const MAX_OWN_DESCRIPTORS = 3;
export const MAX_DESCRIPTOR_LENGTH = 24;

// A guest's own word, cleaned: trimmed, one line, capped. Returns null when nothing usable is left.
export function cleanOwnDescriptor(raw) {
  const text = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_DESCRIPTOR_LENGTH);
  return text === '' ? null : text;
}

// The tags a guest sends for one sample: unique, only list words plus at most MAX_OWN_DESCRIPTORS own words.
export function cleanTags(tags, list = DEFAULT_DESCRIPTORS) {
  const seen = new Set();
  const out = [];
  let own = 0;
  for (const tag of Array.isArray(tags) ? tags : []) {
    const inList = list.includes(tag);
    const text = inList ? tag : cleanOwnDescriptor(tag);
    if (!text || seen.has(text.toLowerCase())) continue;
    if (!inList) {
      if (own >= MAX_OWN_DESCRIPTORS) continue;
      own += 1;
    }
    seen.add(text.toLowerCase());
    out.push(text);
  }
  return out;
}
