// Registration reference numbers (competitor registration). A participant quotes this when paying an organiser
// directly, so it must be easy to read out loud: no 0/O, 1/I/L or U. The DATABASE issues the real number (it owns
// uniqueness per event); this module is the one client-side description of its shape: build, check and tidy it.
export const REFERENCE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
export const REFERENCE_PREFIX = 'SS';
const GROUP = 4;

// `rand` returns an integer in [0, max); the default uses crypto, tests pass a fixed one.
function cryptoInt(max) {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / max) * max;
  do globalThis.crypto.getRandomValues(buf);
  while (buf[0] >= limit);
  return buf[0] % max;
}

// "SS-7K4M-2QX9". An organiser prefix (letters and digits, 2 to 6 long) replaces "SS".
export function generateReference({ prefix = REFERENCE_PREFIX, rand = cryptoInt } = {}) {
  if (!/^[A-Z0-9]{2,6}$/.test(prefix))
    throw new Error('reference prefix must be 2 to 6 capitals or digits');
  const group = () =>
    Array.from({ length: GROUP }, () => REFERENCE_ALPHABET[rand(REFERENCE_ALPHABET.length)]).join(
      '',
    );
  return `${prefix}-${group()}-${group()}`;
}

const SHAPE = new RegExp(`^[A-Z0-9]{2,6}-[${REFERENCE_ALPHABET}]{4}-[${REFERENCE_ALPHABET}]{4}$`);

export function isReferenceShape(value) {
  return typeof value === 'string' && SHAPE.test(value);
}

// What a person typed or an organiser pasted into a search box: case, spaces and missing dashes forgiven.
// Returns the canonical form, or null when it cannot be one.
export function normaliseReference(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.toUpperCase().replace(/[\s_-]+/g, '');
  const m = /^([A-Z0-9]{2,6}?)([A-Z0-9]{8})$/.exec(s);
  if (!m) return null;
  const out = `${m[1]}-${m[2].slice(0, 4)}-${m[2].slice(4)}`;
  return isReferenceShape(out) ? out : null;
}
