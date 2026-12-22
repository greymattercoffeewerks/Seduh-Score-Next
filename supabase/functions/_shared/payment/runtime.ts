import { createClient } from 'npm:@supabase/supabase-js@2';
import { fakeAdapter } from './fake.js';
import { pocketPayAdapter } from './pocketpay.js';
import { isScheduled } from './http.js';

const env = (name: string) => Deno.env.get(name);
const url = env('SUPABASE_URL')!;
const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY')!;
const auth = { persistSession: false, autoRefreshToken: false };

function dependencies(req: Request, billing: string) {
  const mode = env('PAYMENT_FAKE_MODE') || 'success';
  return {
    billing,
    mode,
    adapter:
      env('PAYMENT_PROVIDER') === 'pocketpay'
        ? pocketPayAdapter({
            env: env('PAYMENT_ENV'),
            apiKey: env('POCKETPAY_API_KEY'),
            salt: env('POCKETPAY_SALT'),
            callbackUrl: env('BILLING_CALLBACK_URL'),
            fetch,
          })
        : fakeAdapter({ env: env('PAYMENT_ENV'), mode }),
    scheduled: isScheduled(req, env('BILLING_CRON_SECRET')),
    service: createClient(url, serviceKey, { auth }),
    caller: createClient(url, env('SUPABASE_ANON_KEY')!, {
      auth,
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    }),
    resend: env('RESEND_API_KEY'),
    operator: env('BILLING_ALERT_EMAIL'),
    fetch,
  };
}

export function serve(
  handler: (req: Request, deps: ReturnType<typeof dependencies>) => Promise<Response>,
) {
  Deno.serve((req: Request) => {
    const billing = env('BILLING_SCREEN_URL');
    const provider = env('PAYMENT_PROVIDER');
    const mode = env('PAYMENT_ENV');
    const ok =
      (provider === 'fake' && mode === 'test') ||
      (provider === 'pocketpay' && (mode === 'test' || mode === 'live'));
    if (!billing || !ok) return new Response(null, { status: 503 });
    try {
      return handler(req, dependencies(req, billing));
    } catch {
      // A missing secret or a refused configuration answers 503 and never echoes a value.
      return new Response(null, { status: 503 });
    }
  });
}
