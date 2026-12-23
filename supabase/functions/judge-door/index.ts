// Entry point for the `judge-door` Edge Function: wires the real Supabase client into handler.js, which holds all the
// logic (and is what the tests drive). Keep this file thin.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { serviceKey, requireProjectKey } from '../_shared/keys.js';
import { handleRequest } from './handler.js';

const env = (name: string) => Deno.env.get(name);
const url = env('SUPABASE_URL')!;
const options = { auth: { persistSession: false, autoRefreshToken: false } };
// One client per isolate is fine: it holds no per-request state.
const admin = createClient(url, serviceKey(env), options);

Deno.serve(
  requireProjectKey(
    (request: Request) =>
      handleRequest(request, {
        // The service role: the judge_door_* functions are executable by it alone.
        admin,
        now: () => Date.now(),
        log: (level: string, event: string, fields: Record<string, unknown>) =>
          console[level === 'error' ? 'error' : 'log'](JSON.stringify({ ...fields, level, event })),
      }),
    env,
  ),
);
