// Entry point for the `registration-submit` Edge Function: wires the real Supabase client, fetch and the two secrets into
// handler.js, which holds all the logic (and is what the tests drive). Keep this file thin.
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
        // The service role: submit_registration and the email functions are executable by it alone.
        createAdminClient: () => createClient(url, serviceKey(env), options),
        // Set by the owner in the Edge Function secrets (never in the repo or in chat).
        turnstileSecret: Deno.env.get('TURNSTILE_SECRET_KEY') ?? '',
        resendApiKey: Deno.env.get('RESEND_API_KEY') ?? '',
        fetch: (input: string, init: RequestInit) => fetch(input, init),
        log: (level: string, event: string, fields: Record<string, unknown>) =>
          console[level === 'error' ? 'error' : 'log'](JSON.stringify({ ...fields, level, event })),
      }),
    env,
  ),
);
