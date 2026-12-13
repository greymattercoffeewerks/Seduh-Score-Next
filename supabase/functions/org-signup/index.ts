import { createClient } from 'npm:@supabase/supabase-js@2';
import { handleRequest } from './handler.js';

const url = Deno.env.get('SUPABASE_URL')!;
const auth = { persistSession: false, autoRefreshToken: false };
Deno.serve((request: Request) =>
  handleRequest(request, {
    service: createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth }),
    caller: createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
      auth,
      global: { headers: { Authorization: request.headers.get('Authorization') ?? '' } },
    }),
    turnstileSecret: Deno.env.get('TURNSTILE_SECRET_KEY'),
    resend: Deno.env.get('RESEND_API_KEY'),
    fetch,
  }),
);
