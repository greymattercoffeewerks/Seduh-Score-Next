// The claim page's link preview (WhatsApp, iMessage, Slack). A preview robot opens /id/claim/ WITHOUT the #fragment, so the
// tags must be generic, absolute, and must never carry a name, a count or a token.
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const html = readFileSync(resolve(process.cwd(), 'id/claim/index.html'), 'utf8');
const tag = (re) => html.match(re)?.[1];

describe('claim page link preview', () => {
  it('has a title, a description and a large-card image with absolute addresses', () => {
    expect(tag(/property="og:title"\s+content="([^"]+)"/)).toBe('Claim your Seduh ID');
    expect(tag(/property="og:description"\s+content="([^"]+)"/)).toMatch(/results/);
    expect(tag(/property="og:description"\s+content="([^"]+)"/)).toMatch(/badges/);
    const image = tag(/property="og:image"\s+content="([^"]+)"/);
    expect(image).toBe('https://www.seduhscore.com/share-badges.jpg');
    expect(tag(/name="twitter:image"\s+content="([^"]+)"/)).toBe(image);
    expect(tag(/name="twitter:card"\s+content="([^"]+)"/)).toBe('summary_large_image');
    expect(existsSync(resolve(process.cwd(), 'public/share-badges.jpg'))).toBe(true);
  });

  it('stays out of search and carries nothing personal', () => {
    expect(html).toMatch(/name="robots"\s+content="noindex, nofollow"/);
    const meta = html.match(/<meta[^>]*>/gs).join('\n');
    expect(meta).not.toMatch(/#|token|\d+ badges|@/i);
  });
});
