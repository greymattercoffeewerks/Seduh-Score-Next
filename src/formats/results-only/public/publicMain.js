import { createClient } from '@supabase/supabase-js';
import { sweepArches } from '../../../core/arches.js';
import { el } from '../../../core/dom.js';
import { invokeEdgeFunction } from '../../../core/edgeFunction.js';
import { getTurnstileSiteKey } from '../../../core/config.js';
import { buildPageBand } from '../../../marketing/pageBand.js';
import { buildPublicFooter } from '../../../marketing/publicFooter.js';
import { mountResultsSubmit } from './publicScreen.js';
import '../entryScreen.css';
import './publicScreen.css';

// The page is a public sub page like /start/: the green band (header, arches, title and one line), then the form on paper.
const band = buildPageBand({
  active: 'results',
  title: 'Send in your results',
  intro:
    'Free, no account. We check every submission by hand before anything is public, and label it Organiser-reported.',
});
const root = el('main', { className: 'site-wrap rs-main' });
document
  .querySelector('#app')
  .append(el('div', { className: 'site-page' }, [band, root, buildPublicFooter({})]));

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
if (!url || !key) {
  root.textContent = 'Sending results is unavailable right now. Please try again later.';
} else {
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  mountResultsSubmit(root, {
    siteKey: getTurnstileSiteKey(),
    call: (body) => invokeEdgeFunction(client, 'results-submit', body, { timeoutMs: 25000 }),
    // the one moment on this page: the arches sweep once when the results are accepted
    onSent: () => sweepArches(band.querySelector('.arches')),
  });
}
