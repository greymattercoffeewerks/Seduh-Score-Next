// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  generateReference,
  isReferenceShape,
  normaliseReference,
  REFERENCE_ALPHABET,
} from './registrationRef.js';

describe('registration reference', () => {
  it('has the SS-XXXX-XXXX shape and never uses look-alike characters', () => {
    for (let i = 0; i < 500; i++) {
      const r = generateReference();
      expect(isReferenceShape(r)).toBe(true);
      expect(r).not.toMatch(/[01ILOU]/);
    }
    expect(REFERENCE_ALPHABET).toHaveLength(30);
  });
  it('is not a counter: two draws differ', () => {
    expect(generateReference()).not.toBe(generateReference());
  });
  it('takes an organiser prefix and refuses a bad one', () => {
    expect(generateReference({ prefix: 'BSRC', rand: () => 0 })).toBe('BSRC-2222-2222');
    expect(() => generateReference({ prefix: 'b' })).toThrow();
    expect(() => generateReference({ prefix: 'TOOLONGX' })).toThrow();
  });
  it('forgives case, spaces and missing dashes when searching', () => {
    expect(normaliseReference(' ss 7k4m 2qx9 ')).toBe('SS-7K4M-2QX9');
    expect(normaliseReference('ss7k4m2qx9')).toBe('SS-7K4M-2QX9');
    expect(normaliseReference('BSRC-7K4M-2QX9')).toBe('BSRC-7K4M-2QX9');
  });
  it('refuses what cannot be a reference', () => {
    expect(normaliseReference('SS-7K4M')).toBeNull();
    expect(normaliseReference('SS-0O1I-2QX9')).toBeNull();
    expect(normaliseReference(null)).toBeNull();
  });
});
