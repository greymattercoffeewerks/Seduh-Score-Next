import { createClient } from 'npm:@supabase/supabase-js@2';
import { serviceKey, publicKey, requireProjectKey } from '../_shared/keys.js';
import { handleRequest } from './handler.js';

const env = (name: string) => Deno.env.get(name);
const url = env('SUPABASE_URL')!;
const auth = { persistSession: false, autoRefreshToken: false };
Deno.serve(
  requireProjectKey(
    (request: Request) =>
      handleRequest(request, {
        service: createClient(url, serviceKey(env), { auth }),
        caller: createClient(url, publicKey(env), {
          auth,
          // Only a real session token is forwarded: an empty Authorization header would be refused by the API.
          global: {
            headers: request.headers.get('Authorization')
              ? { Authorization: request.headers.get('Authorization')! }
              : {},
          },
        }),
        turnstileSecret: Deno.env.get('TURNSTILE_SECRET_KEY'),
        resend: Deno.env.get('RESEND_API_KEY'),
        fetch,
      }),
    env,
  ),
);
