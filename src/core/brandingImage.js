// Getting an organiser's logo ready in the browser (BRANDING-SPEC 3.1): at most 512 by 512 and 500 KB, as a PNG or
// WebP so a transparent logo stays transparent. This only saves a round trip: the `branding-promote` function checks
// the same limits on the bytes it receives, and publishes nothing that fails them.
//
//   fitWithin(width, height, max)        the size to draw at (never larger than the original)
//   fitToSize(encode, size, maxBytes)    the first encoding that is small enough, or null
//   reencodeLogo(file)                   the picked file as a small PNG or WebP blob (throws BrandingImageError)

export const LOGO_MAX_SIDE = 512;
export const LOGO_MAX_BYTES = 500 * 1024;
// A phone photo is a few MB; this only stops a file that would hang the page while it decodes.
export const SOURCE_MAX_BYTES = 12 * 1024 * 1024;
export const ACCEPTED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

const SCALES = [1, 0.85, 0.7, 0.55, 0.4, 0.3];
// WebP first (smaller), then PNG for a browser that cannot write WebP. Never JPEG: it has no transparency.
const ENCODINGS = [
  { type: 'image/webp', quality: 0.92 },
  { type: 'image/webp', quality: 0.75 },
  { type: 'image/png', quality: undefined },
];

export class BrandingImageError extends Error {}

export function fitWithin(width, height, max = LOGO_MAX_SIDE) {
  if (width <= max && height <= max) return { width, height };
  const scale = max / Math.max(width, height);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

// `encode({ width, height, type, quality })` resolves a Blob or null. Tries the full size first and steps down.
export async function fitToSize(encode, size, maxBytes = LOGO_MAX_BYTES) {
  for (const scale of SCALES) {
    const width = Math.max(1, Math.round(size.width * scale));
    const height = Math.max(1, Math.round(size.height * scale));
    for (const { type, quality } of ENCODINGS) {
      const blob = await encode({ width, height, type, quality });
      // A browser that cannot write the type quietly writes PNG instead: that is not what was asked for.
      if (blob && blob.type === type && blob.size <= maxBytes) return blob;
    }
  }
  return null;
}

function canvasEncoder(bitmap) {
  return ({ width, height, type, quality }) =>
    new Promise((resolve) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').drawImage(bitmap, 0, 0, width, height);
      canvas.toBlob((blob) => resolve(blob), type, quality);
    });
}

export async function reencodeLogo(file) {
  if (!file || !ACCEPTED_TYPES.includes(file.type)) {
    throw new BrandingImageError('Choose a PNG, JPEG or WebP image.');
  }
  if (file.size > SOURCE_MAX_BYTES) {
    throw new BrandingImageError('That file is too large. Choose one under 12 MB.');
  }
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new BrandingImageError('That file could not be read as an image.');
  }
  try {
    const size = fitWithin(bitmap.width, bitmap.height);
    const blob = await fitToSize(canvasEncoder(bitmap), size);
    if (!blob) throw new BrandingImageError('That image could not be made small enough.');
    return blob;
  } finally {
    bitmap.close?.();
  }
}
