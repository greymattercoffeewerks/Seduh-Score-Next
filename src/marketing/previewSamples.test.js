import { afterEach, describe, expect, it, vi } from 'vitest';
import { listPublishedResults } from '../core/publicResults.js';
import { fetchDiscoveryOpen } from '../core/seduhDiscovery.js';
import { createSampleClient } from './previewSampleData.js';
import { installPreviewSamples, isPreviewHost } from './previewSamples.js';
import { mountResultsScreen } from './resultsScreen.js';

afterEach(() => {
  vi.unstubAllEnvs();
  document.body.replaceChildren();
});

describe('preview samples', () => {
  it('only a preview address counts, never the public site or a look-alike', () => {
    expect(isPreviewHost('branch-seduh-score-next.example.workers.dev')).toBe(true);
    for (const host of ['www.seduhscore.com', 'seduhscore.com', 'workers.dev.example.com'])
      expect(isPreviewHost(host), host).toBe(false);
  });

  it('stays out of a build that has a database, and off the public site even without one', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'http://db.test');
    expect(await installPreviewSamples('x.workers.dev')).toBe(false);
    vi.stubEnv('VITE_SUPABASE_URL', '');
    expect(await installPreviewSamples('www.seduhscore.com')).toBe(false);
    expect(document.querySelector('.preview-samples-note')).toBeNull();
  });

  it('on a preview, the real reads answer with samples and the page says so', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', '');
    expect(await installPreviewSamples('x.workers.dev')).toBe(true);
    expect(document.querySelector('.preview-samples-note').textContent).toMatch(/sample/i);
    expect(await fetchDiscoveryOpen()).toBe(true);
    const rows = await listPublishedResults();
    expect(rows.length).toBeGreaterThan(1);
    for (const row of rows) expect(row.payload.eventName).toMatch(/^Sample /);
  });

  it('draws the Results page from the samples, and refuses anything else', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    const client = createSampleClient();
    await mountResultsScreen(root, { client });
    expect(root.textContent).toContain('Sample Throwdown Night');
    expect(root.textContent).not.toContain('Something went wrong');
    expect((await client.rpc('create_org')).error).toBeTruthy();
    expect((await client.from('events').select('*')).error).toBeTruthy();
  });
});
