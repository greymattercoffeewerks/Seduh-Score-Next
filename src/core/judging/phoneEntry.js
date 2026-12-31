import { createClient } from '@supabase/supabase-js';
import { buildArches } from '../arches.js';
import { buildSurfaceSwitch, initConsoleSurface } from '../consoleSurface.js';
import { openJudgeDoor } from './judgeDoor.js';
import { mountJudgePhone } from './phoneSession.js';

const root = document.querySelector('main');
const band = document.querySelector('header');
band.prepend(buildArches());
band.append(
  buildSurfaceSwitch({ target: document.documentElement, initial: initConsoleSurface(document) }),
);

async function start() {
  const hash = location.hash;
  history.replaceState(null, '', location.pathname);
  try {
    const client = createClient(
      import.meta.env.VITE_SUPABASE_URL,
      import.meta.env.VITE_SUPABASE_ANON_KEY,
      { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
    );
    await mountJudgePhone(root, await openJudgeDoor(client, hash));
  } catch (error) {
    root.textContent =
      error?.code === 'storage'
        ? 'Allow storage on this phone and scan again.'
        : 'Pass unavailable. Ask the organiser for help.';
  }
}
start();
