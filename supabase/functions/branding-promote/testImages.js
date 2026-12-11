// Minimal files with real headers and structure, for the tests (the end-to-end script uses real encoder output).
export const bytesOf = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const be32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le32 = (n) => be32(n).reverse();
const le24 = (n) => le32(n).slice(0, 3);
const text = (s) => [...bytesOf(s)];
const chunk = (name, data) => [...be32(data.length), ...text(name), ...data, 0, 0, 0, 0];

export function png(width, height, { animated = false, pad = 0 } = {}) {
  return new Uint8Array([
    ...[137, 80, 78, 71, 13, 10, 26, 10],
    ...chunk('IHDR', [...be32(width), ...be32(height), 8, 6, 0, 0, 0]),
    ...(animated ? chunk('acTL', [0, 0, 0, 2, 0, 0, 0, 0]) : []),
    ...chunk('IDAT', new Array(pad).fill(0)),
    ...chunk('IEND', []),
  ]);
}

export function jpeg(width, height) {
  const size = (n) => [(n >> 8) & 255, n & 255];
  return new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xe0,
    0,
    4,
    0,
    0,
    0xff,
    0xc0,
    0,
    11,
    8,
    ...size(height),
    ...size(width),
    1,
    1,
    0x11,
    0,
    0xff,
    0xda,
    0,
    2,
    0,
    0xff,
    0xd9,
  ]);
}

export function webp(width, height, form = 'VP8X', { animated = false } = {}) {
  let data;
  if (form === 'VP8X') data = [animated ? 2 : 0, 0, 0, 0, ...le24(width - 1), ...le24(height - 1)];
  else if (form === 'VP8L')
    data = [0x2f, ...le32(((height - 1) << 14) | (width - 1)), 0, 0, 0, 0, 0];
  else data = [0, 0, 0, 0x9d, 1, 0x2a, width & 255, width >> 8, height & 255, height >> 8];
  const body = [...text('WEBP'), ...text(form), ...le32(data.length), ...data];
  return new Uint8Array([...text('RIFF'), ...le32(body.length), ...body]);
}
