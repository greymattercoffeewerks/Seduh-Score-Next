// Getting an organiser's logo ready in the browser (BRANDING-SPEC 3.1): at most 512 by 512 and 500 KB, as a PNG or
// WebP so a transparent logo stays transparent. This only saves a round trip: the `branding-promote` function checks
// the same limits on the bytes it receives, and publishes nothing that fails them.
//
//   fitWithin(width, height, max)        the size to draw at (never larger than the original)
//   fitToSize(encode, size, maxBytes)    the first encoding that is small enough, or null
//   reencodeLogo(file)                   the picked file as a small PNG or WebP blob (throws BrandingImageError)
//   coverCrop(w, h, ratio, focus)        the part of a w by h picture that fills a banner shape
//   reencodeBanner(file, shape, focus)   the picked file cropped to a banner shape and made small (JPEG or WebP)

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

// The event banners (BRANDING-SPEC 3.1): 16:9 for a landscape screen, 9:16 for a portrait one, at most 600 KB. The
// server checks the same limits (the shape to within 1%).
export const BANNER_MAX_BYTES = 600 * 1024;
export const BANNER_SHAPES = {
  landscape: { kind: 'banner_landscape', width: 1920, height: 1080, ratio: 16 / 9, label: '16:9' },
  portrait: { kind: 'banner_portrait', width: 1080, height: 1920, ratio: 9 / 16, label: '9:16' },
};
const BANNER_MIN_SIDE = 320;
const BANNER_ENCODINGS = [
  { type: 'image/webp', quality: 0.85 },
  { type: 'image/webp', quality: 0.7 },
  { type: 'image/jpeg', quality: 0.85 },
  { type: 'image/jpeg', quality: 0.7 },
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
export async function fitToSize(
  encode,
  size,
  maxBytes = LOGO_MAX_BYTES,
  { encodings = ENCODINGS } = {},
) {
  for (const scale of SCALES) {
    const width = Math.max(1, Math.round(size.width * scale));
    const height = Math.max(1, Math.round(size.height * scale));
    for (const { type, quality } of encodings) {
      const blob = await encode({ width, height, type, quality });
      // A browser that cannot write the type quietly writes PNG instead: that is not what was asked for.
      if (blob && blob.type === type && blob.size <= maxBytes) return blob;
    }
  }
  return null;
}

function canvasEncoder(bitmap, crop = null) {
  return ({ width, height, type, quality }) =>
    new Promise((resolve) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (crop)
        context.drawImage(bitmap, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
      else context.drawImage(bitmap, 0, 0, width, height);
      canvas.toBlob((blob) => resolve(blob), type, quality);
    });
}

async function readSource(file) {
  if (!file || !ACCEPTED_TYPES.includes(file.type)) {
    throw new BrandingImageError('Choose a PNG, JPEG or WebP image.');
  }
  if (file.size > SOURCE_MAX_BYTES) {
    throw new BrandingImageError('That file is too large. Choose one under 12 MB.');
  }
  try {
    return await createImageBitmap(file);
  } catch {
    throw new BrandingImageError('That file could not be read as an image.');
  }
}

// Pure. Where a banner shape is cut from a picture: the biggest part with that shape, placed by `focus` ('start',
// 'center' or 'end': the top or left, the middle, the bottom or right). Whole numbers, never outside the picture.
export function coverCrop(width, height, ratio, focus = 'center') {
  const place = (room) => (focus === 'start' ? 0 : focus === 'end' ? room : Math.round(room / 2));
  if (width / height > ratio) {
    const cropWidth = Math.min(width, Math.round(height * ratio));
    return { x: place(width - cropWidth), y: 0, width: cropWidth, height };
  }
  const cropHeight = Math.min(height, Math.round(width / ratio));
  return { x: 0, y: place(height - cropHeight), width, height: cropHeight };
}

// Pure. The size to draw a banner at: its full size, or the picture's own if that is smaller (never enlarged).
export function bannerOutputSize(crop, shape) {
  const scale = Math.min(1, shape.width / crop.width, shape.height / crop.height);
  return {
    width: Math.max(1, Math.round(crop.width * scale)),
    height: Math.max(1, Math.round(crop.height * scale)),
  };
}

export async function reencodeBanner(file, shapeName, focus = 'center') {
  const shape = BANNER_SHAPES[shapeName];
  if (!shape) throw new BrandingImageError('Unknown banner shape.');
  const bitmap = await readSource(file);
  try {
    const crop = coverCrop(bitmap.width, bitmap.height, shape.ratio, focus);
    if (crop.width < BANNER_MIN_SIDE || crop.height < BANNER_MIN_SIDE) {
      throw new BrandingImageError('That picture is too small for a banner. Use a larger one.');
    }
    const blob = await fitToSize(
      canvasEncoder(bitmap, crop),
      bannerOutputSize(crop, shape),
      BANNER_MAX_BYTES,
      { encodings: BANNER_ENCODINGS },
    );
    if (!blob) throw new BrandingImageError('That picture could not be made small enough.');
    return blob;
  } finally {
    bitmap.close?.();
  }
}

export async function reencodeLogo(file) {
  const bitmap = await readSource(file);
  try {
    const size = fitWithin(bitmap.width, bitmap.height);
    const blob = await fitToSize(canvasEncoder(bitmap), size);
    if (!blob) throw new BrandingImageError('That image could not be made small enough.');
    return blob;
  } finally {
    bitmap.close?.();
  }
}
