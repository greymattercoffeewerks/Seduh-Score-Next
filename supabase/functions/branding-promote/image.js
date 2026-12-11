// Reads just enough of a PNG, JPEG or WebP to say what it is and how big, with no image library (BRANDING-SPEC 8.3).
// `inspectImage` returns { type, ext, width, height } or null. Null covers everything that is not one still image of
// those three types, including SVG, HTML, GIF, an animation, a truncated file, and a file with bytes added after the
// image ends (the cheap polyglot). It never throws.

const ascii = (bytes, at, length) => String.fromCharCode(...bytes.subarray(at, at + length));
const be16 = (b, i) => (b[i] << 8) | b[i + 1];
const be32 = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const le16 = (b, i) => b[i] | (b[i + 1] << 8);
const le24 = (b, i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const le32 = (b, i) => (le24(b, i) | (b[i + 3] << 24)) >>> 0;

function png(b) {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (!signature.every((byte, i) => b[i] === byte)) return null;
  let size = null;
  // walk the chunks: IHDR first, IEND last and at the very end of the file
  for (let at = 8; at + 12 <= b.length;) {
    const length = be32(b, at);
    const name = ascii(b, at + 4, 4);
    const next = at + 12 + length;
    if (next > b.length) return null;
    if (at === 8) {
      if (name !== 'IHDR' || length !== 13) return null;
      size = { width: be32(b, 16), height: be32(b, 20) };
    }
    if (name === 'acTL') return null; // animated PNG
    if (name === 'IEND') return next === b.length ? size : null;
    at = next;
  }
  return null;
}

// From the first scan on: the end-of-image marker must be the first one there is, and the last two bytes of the file.
function endsAtFirstEoi(b, from) {
  for (let at = from; at + 1 < b.length; at += 1) {
    if (b[at] !== 0xff) continue;
    const marker = b[at + 1];
    if (marker === 0xd9) return at + 2 === b.length;
    // a stuffed FF, a restart marker, or fill: still inside the image data
    if (marker === 0x00 || marker === 0xff || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (at + 4 > b.length) return false;
    // a table or the next scan header between scans (progressive): skip it whole
    at += 1 + be16(b, at + 2);
  }
  return false;
}

function jpeg(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let size = null;
  for (let at = 2; at + 4 <= b.length;) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1];
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // Markers below C0 and D0 to D9 carry no length, and decoders step over them differently from a length walk, which
    // would let a decoy frame header hide the real size. No encoder writes them here, so the file is refused.
    if (marker < 0xc0 || (marker >= 0xd0 && marker <= 0xd9)) return null;
    const length = be16(b, at + 2);
    if (length < 2) return null;
    if (marker === 0xda) return size && endsAtFirstEoi(b, at + 2 + length) ? size : null;
    // start of frame: C0 to CF, except the table markers C4, C8 and CC. Only one is allowed.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (size || at + 9 > b.length) return null;
      size = { width: be16(b, at + 7), height: be16(b, at + 5) };
    }
    at += 2 + length;
  }
  return null;
}

function webp(b) {
  if (b.length < 30 || ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 4) !== 'WEBP') return null;
  if (le32(b, 4) + 8 !== b.length) return null;
  const chunk = ascii(b, 12, 4);
  if (chunk === 'VP8X') {
    if (b[20] & 0x02) return null; // animated
    return { width: le24(b, 24) + 1, height: le24(b, 27) + 1 };
  }
  if (chunk === 'VP8 ') {
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return { width: le16(b, 26) & 0x3fff, height: le16(b, 28) & 0x3fff };
  }
  if (chunk === 'VP8L') {
    if (b[20] !== 0x2f) return null;
    const bits = le32(b, 21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  return null;
}

const FORMATS = [
  [png, 'image/png', 'png'],
  [jpeg, 'image/jpeg', 'jpg'],
  [webp, 'image/webp', 'webp'],
];

export function inspectImage(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 12) return null;
  for (const [read, type, ext] of FORMATS) {
    const size = read(bytes);
    if (size && size.width > 0 && size.height > 0) return { type, ext, ...size };
  }
  return null;
}
