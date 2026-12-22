// Entry point for the `registration-email` Edge Function: wires the real Supabase clients, fetch and the Resend key into
// handler.js, which holds all the logic (and is what the tests drive). Keep this file thin.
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
        // The service role: registration_email_first_begin and registration_email_mark_sent are executable by it alone.
        createAdminClient: () => createClient(url, serviceKey(env), options),
        // The organiser's own token, so registration_email_resend_begin runs as them (membership is checked there).
        createUserClient: (authorization: string) =>
          createClient(url, publicKey(env), {
            ...options,
            global: { headers: { Authorization: authorization } },
          }),
        // Set by the owner: supabase secrets set RESEND_API_KEY=... (never in the repo or in chat)
        resendApiKey: Deno.env.get('RESEND_API_KEY') ?? '',
        fetch: (input: string, init: RequestInit) => fetch(input, init),
        log: (level: string, event: string, fields: Record<string, unknown>) =>
          console[level === 'error' ? 'error' : 'log'](JSON.stringify({ ...fields, level, event })),
      }),
    env,
  ),
);
