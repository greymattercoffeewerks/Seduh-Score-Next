import { describe, it, expect, vi } from 'vitest';
import {
  fitWithin,
  fitToSize,
  reencodeLogo,
  BrandingImageError,
  LOGO_MAX_BYTES,
  SOURCE_MAX_BYTES,
} from './brandingImage.js';

const blob = (type, size) => ({ type, size });

describe('fitWithin', () => {
  it('leaves a small image alone and shrinks a large one to the long side', () => {
    expect(fitWithin(300, 200, 512)).toEqual({ width: 300, height: 200 });
    expect(fitWithin(2048, 1024, 512)).toEqual({ width: 512, height: 256 });
    expect(fitWithin(1000, 4000, 512)).toEqual({ width: 128, height: 512 });
  });
  it('never returns a zero side', () => {
    expect(fitWithin(5000, 1, 512).height).toBe(1);
  });
});

describe('fitToSize', () => {
  it('takes the first encoding that is the right type and small enough', async () => {
    const encode = vi.fn(async ({ type }) => blob(type, LOGO_MAX_BYTES));
    const out = await fitToSize(encode, { width: 512, height: 512 });
    expect(out.type).toBe('image/webp');
    expect(encode).toHaveBeenCalledTimes(1);
  });
  it('steps down in size, then past a browser that cannot write WebP', async () => {
    const calls = [];
    const encode = async ({ width, type }) => {
      calls.push([width, type]);
      // this browser writes PNG whatever it is asked for, and only a 256-wide one is small enough
      return blob('image/png', width <= 256 ? 100 : LOGO_MAX_BYTES + 1);
    };
    const out = await fitToSize(encode, { width: 512, height: 512 });
    expect(out).toEqual(blob('image/png', 100));
    expect(calls.every(([, type]) => ['image/webp', 'image/png'].includes(type))).toBe(true);
    expect(calls.some(([width]) => width === 512)).toBe(true);
  });
  it('never produces a JPEG (no transparency) and gives up with null', async () => {
    const types = new Set();
    const out = await fitToSize(
      async ({ type }) => (types.add(type), blob(type, LOGO_MAX_BYTES + 1)),
      { width: 512, height: 512 },
    );
    expect(out).toBeNull();
    expect(types.has('image/jpeg')).toBe(false);
  });
});

describe('reencodeLogo', () => {
  it('refuses a type that is not PNG, JPEG or WebP, and a file that is too large', async () => {
    await expect(reencodeLogo({ type: 'image/svg+xml', size: 10 })).rejects.toBeInstanceOf(
      BrandingImageError,
    );
    await expect(reencodeLogo({ type: 'image/gif', size: 10 })).rejects.toThrow(
      /PNG, JPEG or WebP/,
    );
    await expect(reencodeLogo({ type: 'image/png', size: SOURCE_MAX_BYTES + 1 })).rejects.toThrow(
      /too large/,
    );
    await expect(reencodeLogo(null)).rejects.toBeInstanceOf(BrandingImageError);
  });
});

describe('banner shapes', () => {
  it('coverCrop takes the biggest part with the shape, placed by the focus, inside the picture', async () => {
    const { coverCrop } = await import('./brandingImage.js');
    // a wide picture cut to 9:16 keeps full height; the focus places it left, middle or right
    expect(coverCrop(4000, 1000, 9 / 16, 'start')).toEqual({
      x: 0,
      y: 0,
      width: 563,
      height: 1000,
    });
    expect(coverCrop(4000, 1000, 9 / 16, 'center').x).toBe(Math.round((4000 - 563) / 2));
    expect(coverCrop(4000, 1000, 9 / 16, 'end').x).toBe(4000 - 563);
    // a tall picture cut to 16:9 keeps full width
    expect(coverCrop(1000, 4000, 16 / 9, 'end')).toEqual({
      x: 0,
      y: 4000 - 563,
      width: 1000,
      height: 563,
    });
    // already the shape: the whole picture
    expect(coverCrop(1920, 1080, 16 / 9)).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
  });

  it('bannerOutputSize never enlarges and never exceeds the banner size', async () => {
    const { bannerOutputSize, BANNER_SHAPES } = await import('./brandingImage.js');
    expect(bannerOutputSize({ width: 4000, height: 2250 }, BANNER_SHAPES.landscape)).toEqual({
      width: 1920,
      height: 1080,
    });
    expect(bannerOutputSize({ width: 960, height: 540 }, BANNER_SHAPES.landscape)).toEqual({
      width: 960,
      height: 540,
    });
  });

  it('reencodeBanner refuses an unknown shape, a wrong type and a picture too small to crop', async () => {
    const { reencodeBanner, BrandingImageError } = await import('./brandingImage.js');
    await expect(
      reencodeBanner(new File(['x'], 'a.png', { type: 'image/png' }), 'sideways'),
    ).rejects.toBeInstanceOf(BrandingImageError);
    await expect(
      reencodeBanner(new File(['x'], 'a.gif', { type: 'image/gif' }), 'landscape'),
    ).rejects.toThrow(/PNG, JPEG or WebP/);
    globalThis.createImageBitmap = vi.fn(async () => ({ width: 200, height: 100, close() {} }));
    await expect(
      reencodeBanner(new File(['x'], 'a.png', { type: 'image/png' }), 'landscape'),
    ).rejects.toThrow(/too small/);
    delete globalThis.createImageBitmap;
  });
});
