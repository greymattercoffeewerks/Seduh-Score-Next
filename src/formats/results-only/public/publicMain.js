import { createClient } from '@supabase/supabase-js';
import { el } from '../../../core/dom.js';
import { invokeEdgeFunction } from '../../../core/edgeFunction.js';
import { getTurnstileSiteKey } from '../../../core/config.js';
import { mountResultsSubmit } from './publicScreen.js';
import './publicScreen.css';

const app = document.querySelector('#app');
const root = el('main', { className: 'rs-main' });
app.replaceChildren(
  el('header', { className: 'rs-header' }, [
    el('a', { className: 'rs-brand', text: 'Seduh Score', attrs: { href: '/' } }),
    el('a', { text: '← Results', attrs: { href: '/results/' } }),
  ]),
  root,
);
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
  });
}
