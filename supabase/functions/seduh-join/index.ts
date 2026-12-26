// Entry point for the `seduh-join` Edge Function: wires the real clients into handler.js (all the logic, and what the tests drive).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { serviceKey, publicKey, requireProjectKey } from '../_shared/keys.js';
import { handleRequest } from './handler.js';

const env = (name: string) => Deno.env.get(name);
const url = env('SUPABASE_URL')!;
const options = { auth: { persistSession: false, autoRefreshToken: false } };

Deno.serve(
  requireProjectKey(
    (request: Request) =>
      handleRequest(request, {
        createAdminClient: () => createClient(url, serviceKey(env), options),
        createOtpClient: () => createClient(url, publicKey(env), options),
        turnstileSecret: env('TURNSTILE_SECRET_KEY'),
        fetch,
        log: (level: string, event: string, fields: Record<string, unknown>) =>
          console[level === 'error' ? 'error' : 'log'](JSON.stringify({ ...fields, level, event })),
      }),
    env,
  ),
);
