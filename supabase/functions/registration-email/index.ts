// Entry point for the `registration-email` Edge Function: wires the real Supabase clients, fetch and the Resend key into
// handler.js, which holds all the logic (and is what the tests drive). Keep this file thin.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { handleRequest } from './handler.js';

const url = Deno.env.get('SUPABASE_URL')!;
const options = { auth: { persistSession: false, autoRefreshToken: false } };

Deno.serve((request: Request) =>
  handleRequest(request, {
    // The service role: registration_email_first_begin and registration_email_mark_sent are executable by it alone.
    createAdminClient: () => createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, options),
    // The organiser's own token, so registration_email_resend_begin runs as them (membership is checked there).
    createUserClient: (authorization: string) =>
      createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
        ...options,
        global: { headers: { Authorization: authorization } },
      }),
    // Set by the owner: supabase secrets set RESEND_API_KEY=... (never in the repo or in chat)
    resendApiKey: Deno.env.get('RESEND_API_KEY') ?? '',
    fetch: (input: string, init: RequestInit) => fetch(input, init),
    log: (level: string, event: string, fields: Record<string, unknown>) =>
      console[level === 'error' ? 'error' : 'log'](JSON.stringify({ ...fields, level, event })),
  }),
);
