// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { inspectImage } from './image.js';
import { png, jpeg, webp, bytesOf } from './testImages.js';

const withBytes = (bytes, at, extra) =>
  new Uint8Array([...bytes.slice(0, at), ...extra, ...bytes.slice(at)]);

describe('inspectImage', () => {
  it('reads type and size of a PNG, a JPEG and the three WebP forms', () => {
    expect(inspectImage(png(300, 200))).toEqual({
      type: 'image/png',
      ext: 'png',
      width: 300,
      height: 200,
    });
    expect(inspectImage(jpeg(1920, 1080))).toEqual({
      type: 'image/jpeg',
      ext: 'jpg',
      width: 1920,
      height: 1080,
    });
    for (const form of ['VP8 ', 'VP8L', 'VP8X']) {
      expect(inspectImage(webp(640, 360, form))).toEqual({
        type: 'image/webp',
        ext: 'webp',
        width: 640,
        height: 360,
      });
    }
  });

  it.each([
    ['SVG', bytesOf('<svg xmlns="http://www.w3.org/2000/svg"></svg>')],
    ['HTML', bytesOf('<!doctype html><script>alert(1)</script>')],
    ['GIF', bytesOf('GIF89a\x01\x00\x01\x00\x00\x00\x00;')],
    ['nothing', new Uint8Array(0)],
    ['a bare PNG signature', png(1, 1).slice(0, 8)],
    ['a truncated PNG', png(10, 10).slice(0, -4)],
    ['a truncated JPEG', jpeg(10, 10).slice(0, -2)],
    ['an animated PNG', png(10, 10, { animated: true })],
    ['an animated WebP', webp(10, 10, 'VP8X', { animated: true })],
    ['a PNG with HTML appended', new Uint8Array([...png(10, 10), ...bytesOf('<script></script>')])],
    ['a JPEG with a zip appended', new Uint8Array([...jpeg(10, 10), ...bytesOf('PK\x03\x04....')])],
    ['a WebP with bytes appended', new Uint8Array([...webp(10, 10), 1, 2, 3, 4])],
    ['a zero-width PNG', png(0, 10)],
    // the decoder takes FF 01 as having no length; reading one would land on a decoy frame header
    [
      'a JPEG with a lengthless marker before a decoy size',
      withBytes(jpeg(4000, 3000), 2, [0xff, 0x01]),
    ],
    [
      'a JPEG with two frame headers',
      withBytes(jpeg(4000, 3000), 2, [0xff, 0xc0, 0, 11, 8, 0, 10, 0, 10, 1, 1, 0x11, 0]),
    ],
    [
      'a JPEG with data after its end, closed by a second end marker',
      new Uint8Array([...jpeg(10, 10), ...bytesOf('<script>'), 0xff, 0xd9]),
    ],
  ])('refuses %s', (_name, bytes) => {
    expect(inspectImage(bytes)).toBeNull();
  });
});
