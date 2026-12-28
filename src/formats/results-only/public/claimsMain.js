import { createClient } from '@supabase/supabase-js';
import { el } from '../../../core/dom.js';
import { mountClaimsScreen } from './claimsScreen.js';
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
  root.textContent = 'This page is unavailable right now. Please try again later.';
} else {
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  mountClaimsScreen(root, {
    hash: window.location.hash,
    origin: window.location.origin,
    copy: (text) => navigator.clipboard.writeText(text),
    call: async (secret) => {
      try {
        const { data, error } = await client.rpc('results_claim_list', { p_secret: secret });
        if (error)
          return {
            ok: false,
            hint: /^[a-z_]{1,40}$/.test(error.hint ?? '') ? error.hint : 'offline',
          };
        return { ok: true, data };
      } catch {
        return { ok: false, hint: 'offline' };
      }
    },
  });
}
