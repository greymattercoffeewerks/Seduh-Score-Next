// Entry point for the `claim-invite-sweep` Edge Function: wires the real Supabase client, fetch and secrets into handler.js,
// which holds all the logic (and is what the tests drive). Keep this file thin.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { serviceKey } from '../_shared/keys.js';
import { handleRequest } from './handler.js';

const env = (name: string) => Deno.env.get(name);
const url = env('SUPABASE_URL')!;
const options = { auth: { persistSession: false, autoRefreshToken: false } };

Deno.serve((request: Request) =>
  handleRequest(request, {
    // The service role: the sweep functions are executable by it alone.
    createAdminClient: () => createClient(url, serviceKey(env), options),
    // Set by the owner (never in the repo or in chat): supabase secrets set CLAIM_INVITE_CRON_SECRET=... RESEND_API_KEY=...
    cronSecret: env('CLAIM_INVITE_CRON_SECRET') ?? '',
    resendApiKey: env('RESEND_API_KEY') ?? '',
    fetch: (input: string, init: RequestInit) => fetch(input, init),
    log: (level: string, event: string, fields: Record<string, unknown>) =>
      console[level === 'error' ? 'error' : 'log'](JSON.stringify({ ...fields, level, event })),
  }),
);
