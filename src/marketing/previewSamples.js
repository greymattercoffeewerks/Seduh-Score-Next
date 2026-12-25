// A branch preview (Cloudflare, *.workers.dev) is built without the database settings, so every read would fail and
// Results or a Seduh ID would show an error. There, and only there, these pages read labelled samples instead.
//
// It cannot reach the public site: a build WITH the settings drops this branch and its samples altogether, and the host
// check refuses any other address, so a public build that lost its settings shows its error, never made-up results.
const PREVIEW_HOST = /(^|\.)workers\.dev$|^localhost$/;

export const isPreviewHost = (hostname) => PREVIEW_HOST.test(hostname);

/** Resolves true when the samples are in place. Never rejects. */
export async function installPreviewSamples(hostname = window.location.hostname) {
  if (import.meta.env.VITE_SUPABASE_URL) return false;
  if (!isPreviewHost(hostname)) return false;
  try {
    const [core, samples] = await Promise.all([
      import('../core/supabaseClient.js'),
      import('./previewSampleData.js'),
    ]);
    core.provideSupabase(samples.createSampleClient());
    samples.showSampleNote();
    return true;
  } catch {
    return false;
  }
}
