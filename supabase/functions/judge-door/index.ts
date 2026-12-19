// Entry point for the `judge-door` Edge Function: wires the real Supabase client into handler.js, which holds all the
// logic (and is what the tests drive). Keep this file thin.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { handleRequest } from './handler.js';

const url = Deno.env.get('SUPABASE_URL')!;
const options = { auth: { persistSession: false, autoRefreshToken: false } };
// One client per isolate is fine: it holds no per-request state.
const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, options);

Deno.serve((request: Request) =>
  handleRequest(request, {
    // The service role: the judge_door_* functions are executable by it alone.
    admin,
    now: () => Date.now(),
    log: (level: string, event: string, fields: Record<string, unknown>) =>
      console[level === 'error' ? 'error' : 'log'](JSON.stringify({ ...fields, level, event })),
  }),
);
