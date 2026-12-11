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
