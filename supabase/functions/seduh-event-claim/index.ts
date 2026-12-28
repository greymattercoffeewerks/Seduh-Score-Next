// Entry point for the `seduh-event-claim` Edge Function: wires the real Supabase clients into handler.js, which holds all the
// logic (and is what the tests drive). Keep this file thin.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { serviceKey, requireProjectKey } from '../_shared/keys.js';
import { handleRequest } from './handler.js';

const env = (name: string) => Deno.env.get(name);
const url = env('SUPABASE_URL')!;
const options = { auth: { persistSession: false, autoRefreshToken: false } };

Deno.serve(
  requireProjectKey(
    (request: Request) =>
      handleRequest(request, {
        // The service role: seduh_event_claim_mint is executable by it alone.
        createAdminClient: () => createClient(url, serviceKey(env), options),
        log: (level: string, event: string, fields: Record<string, unknown>) =>
          console[level === 'error' ? 'error' : 'log'](JSON.stringify({ ...fields, level, event })),
      }),
    env,
  ),
);
