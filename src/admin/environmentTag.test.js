import { describe, it, expect } from 'vitest';
import { environmentOf, environmentTag } from './environmentTag.js';

describe('environmentOf', () => {
  it('names production only for the real hosts, local for this machine, preview for everything else', () => {
    expect(environmentOf('www.seduhscore.com').id).toBe('production');
    expect(environmentOf('WWW.SEDUHSCORE.COM').id).toBe('production');
    expect(environmentOf('localhost').id).toBe('local');
    expect(environmentOf('127.0.0.1').id).toBe('local');
    expect(environmentOf('seduh-score-next.something.workers.dev').id).toBe('preview');
    expect(environmentOf('seduhscore.com.evil.test').id).toBe('preview');
    expect(environmentOf(undefined).id).toBe('preview');
  });
  it('draws its words, for any width', () => {
    const tag = environmentTag('www.seduhscore.com');
    expect(tag.textContent).toBe('Production');
    expect(tag.dataset.env).toBe('production');
  });
});
