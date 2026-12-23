# Billing · Phase 3a

Online checkout is for a disposable local test environment only. Ordinary builds show Billing, prices, orders, receipts and the transfer link. Keep using Plans and keys for manual confirmation. Leave enforcement keys alone. Do not use a customer organisation to test. An explicitly enabled test organisation receives functioning test grants.

## Review and release order

1. Review migration `20261226100000_billing.sql`, RLS, grants, RPCs, Edge Functions and the console gate with the security reviewer. Get an independent review of BND minor units, replay, renewals, refund limits and grant windows.
2. Run `npm run db:test` and check 040, 041, 047–050 and 115. On a disposable worktree database, run `npm run test:billing-race`. The script takes the database lock and defaults to this worktree’s database. CI does not run this two-connection test. Expect one reservation and one refusal. Drop the disposable worktree database with the repo script afterward.
3. After owner merge only, the reviewer follows the [deployment runbook](provisioning-and-deploy.md) to apply the migration before the app. Leave the test organisation list empty in the cloud. Do not deploy fake checkout into production. The owner sets seller details in the single row of `app.billing_config`. Check the seller spelling and set `billing_seller_reg_no` before launch. An empty registration number omits that line. Check `billing_provider_fee_pct` (default 3). It affects the console estimate only.
4. Check the active catalogue via `public_billing_prices()`. Price changes require the verified admin RPC `admin_billing_price` with SKU, integer BND cents and active flag. Keep the static pricing copy in sync pending the public page decision. Never change a booked order to match a new price.
5. For rollback, stop the schedule and payment endpoints first. Preserve the ledger and outstanding orders. Revert the client and keep manual transfers available. The migration rollback block drops billing history and is for empty or disposable databases only.

## Local fake run

- Use a fresh local database. As its owner set `app.billing_config.test_orgs` to an array of disposable organisation UUIDs. Create a dated test event. Use test inboxes only.
- Set Edge secrets `PAYMENT_PROVIDER=fake`, `PAYMENT_ENV=test`, `BILLING_SCREEN_URL` (exact local app origin followed by `/app/#/billing`) and `PAYMENT_FAKE_MODE`. Use the existing Resend secret for delivery testing. Never log URLs with callback queries, request bodies, emails or credentials. Disable gateway query logging before any external provider trial.
- Serve billing-checkout, billing-callback, billing-refund and billing-reconcile with the JWT settings in config.toml. Only callback accepts unauthenticated GET. Start the development app with `VITE_PAYMENT_PROVIDER=fake`. The simulated return runs server-side. The browser receives only the Billing URL. Inspect the database order and its grant after Refresh.
- Configure a scheduled POST to billing-reconcile every 15 minutes (`*/15 * * * *`) with service authorization from a secret store. Inspect the failed count and retry failures. Pending orders are checked after 20 minutes and expire after 24 hours if still unpaid. The same job delivers queued receipts, failure links and 14- and 3-day Annual reminders through Resend. No automatic renewal.
- Try success, failure, cancelled, double, abandon, late and refuse-void modes. Check each receipt carries TEST and the next number, and double return creates one grant. In admin Billing, save a founding code and its ID immediately. An unused unreserved code can be revoked by ID. Check a pending reservation cannot be reused, expiry releases it and payment consumes it.
- Check the USD estimate on Billing and checkout against pricing. All share /api/fx from #700. A feed failure hides the estimate. Orders, receipts and email use BND only.
- Review disputed amounts first in admin Billing. Check provider records independently. Do not grant from a redirect. Same-day cancellation uses Brunei calendar dates. If refused, refund through the provider portal and record the amount, date and reference once. Recording moves no money. A partial refund leaves the grant in place. Full repayment revokes it. Record a reason for exceptions to the seven-day or event eligibility checks. If the provider result is unknown, stop. Check the provider before resolving a pending void. Never retry a money movement blindly.

## Pocket Pay sandbox (Phase 3b)

The adapter is `supabase/functions/_shared/payment/pocketpay.js`, written from "Pocket Pay API" 1.0.6. Never paste the API Key or Salt in chat, a PR or a file. The owner sets them as Supabase Edge Function secrets (Dashboard, Edge Functions, Secrets, or `supabase secrets set`):

| Secret                 | Value                                                               |
| ---------------------- | ------------------------------------------------------------------- |
| `PAYMENT_PROVIDER`     | `pocketpay`                                                         |
| `PAYMENT_ENV`          | `test` (host `pocket-pay-test.threeg.asia`); `live` only at go-live |
| `POCKETPAY_API_KEY`    | the merchant's API key                                              |
| `POCKETPAY_SALT`       | the merchant's salt                                                 |
| `BILLING_CALLBACK_URL` | the public URL of the `billing-callback` function (https in live)   |
| `BILLING_SCREEN_URL`   | exact app origin followed by `/app/#/billing`                       |

Where the two URL secrets come from: `BILLING_CALLBACK_URL` is `https://<project-ref>.supabase.co/functions/v1/billing-callback` (project ref `wxzwanprluqmgoagbkpv`), and `BILLING_SCREEN_URL` is the app origin plus `/app/#/billing` (`https://www.seduhscore.com/app/#/billing`, or the local origin).

**Hidden sandbox page (no wiring).** `https://www.seduhscore.com/app/#/billing-test` runs the same Billing screen with checkout switched on. Nothing links to it. While trialling, set `BILLING_SCREEN_URL` to that address so the customer and the callback both land back on it. Checkout is still refused by the database unless the organisation is listed in `app.billing_config.test_orgs`; as the database owner run `update app.billing_config set test_orgs = array['<disposable org uuid>']::uuid[];` and empty it again afterwards. Remove the route before real payments are switched on, and re-point `BILLING_SCREEN_URL` at `/app/#/billing`.

**Reconcile schedule (cloud).** pg_cron job `billing-reconcile` runs every 15 minutes. Supabase's own check needs a valid JWT in `Authorization` (the Vault key `billing_cron_key`, the legacy service_role JWT). The function itself then wants a separate secret in the `x-billing-cron` header and refuses every call when `BILLING_CRON_SECRET` is missing or empty. (Why: on 22 Dec the old check, which compared `Authorization` with the function's own injected service key, answered 400 `billing_unavailable` on every run, because those two strings are not guaranteed to match.) Set it up in this order; it is safe to stop after any step, because until step 4 the job simply keeps being refused, as it is today. The value never goes in chat, in a PR, or in a message:

1. In the SQL editor run `select encode(gen_random_bytes(32), 'hex');` and copy the result. This is the secret. Do not paste it anywhere except steps 2 and 3.
2. Supabase dashboard, Edge Functions, Secrets: add `BILLING_CRON_SECRET` with that value.
3. SQL editor: `select vault.create_secret('PASTE_THE_SAME_VALUE_HERE', 'billing_cron_secret');`
4. Redeploy `billing-reconcile` from `dev` (Claude does this on the owner's word), then replace the job so it sends the header:

```sql
select cron.alter_job((select jobid from cron.job where jobname = 'billing-reconcile'), command := $job$
select net.http_post(
  url := 'https://wxzwanprluqmgoagbkpv.supabase.co/functions/v1/billing-reconcile',
  headers := jsonb_build_object(
    'Content-Type', 'application/json',
    'Authorization', 'Bearer ' || coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'billing_cron_key'), ''),
    'x-billing-cron', coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'billing_cron_secret'), '')
  ),
  body := '{}'::jsonb,
  timeout_milliseconds := 20000
);
$job$);
```

Check with `select * from cron.job_run_details order by start_time desc limit 5` and `net._http_response` (a 200 means it ran). Dropping the legacy key from this job is now prepared: see "Moving the billing functions off the legacy keys" below.

The checkout buttons show in a development build (`npm run dev`) with `VITE_PAYMENT_PROVIDER=pocketpay` (or `fake`) in `.env.local`, signed in as a member of a test organisation, with `VITE_SUPABASE_URL` pointing at the project whose functions carry the secrets. Production builds never show online checkout.

Steps: set the secrets, deploy the four billing functions (callback with no JWT check, as in config.toml), keep `test_orgs` limited to one disposable organisation, then run the sandbox pass with the test card `4444 5555 6666 7777`, CVV `555`, expiry `01/35` (any other CVV simulates a failure): success, failure, closed tab, double callback, same-day void, and a forged callback (wrong `successIndicator`) that must grant nothing. A missing secret or wrong `PAYMENT_ENV` makes every billing function answer 503.

How it behaves: order id comes from `/payments/getNewOrderId` (digits, kept exact) and is the stored provider reference and the callback `OrderId`. The browser lands on Billing after paying. The grant happens only when the unsigned callback or the 15-minute reconcile job sees `/payments/status` say Paid with the same amount, in BND. Pocket reports only Paid or Not Paid, so an unpaid order stays pending and expires after 24 hours. Same-day cancel calls `/payments/voidV3` and a refused cancel (HTTP 411) shows the "refund in the Pocket portal" message. Later refunds are done by hand in the Pocket Merchant Portal and only recorded in the console. Pocket sends no email to customers, so the receipt comes from our own queue.

Open questions for the sandbox pass: whether Pocket fires the server callback on every success (if not, the grant waits for reconcile), and whether any status call can return a currency other than BND (the adapter assumes BND).

Backlog before live (docs/backlog): late-payment alert, stuck-void reaper, a disputed order releasing its founding code, and a migration so Pocket orders are labelled `pocketpay` (today `billing_orders.provider` defaults to `fake` and `billing_pending` filters on it; needs the owner's OK to apply to the cloud).

## Moving the billing functions off the legacy keys (22 Dec 2026)

Supabase is retiring the legacy `anon` / `service_role` keys (its guide says they keep working "until the end of 2026"; check the dashboard banner for the exact date). Nothing in this section has been deployed or switched yet: Claude prepared the code, the owner runs the steps. Each step is safe to stop after.

**What the code now does (PR into dev).** The four billing functions read their keys through `_shared/payment/keys.js`: a secret key named `billing`, else `default`, from `SUPABASE_SECRET_KEYS`; the publishable key from `SUPABASE_PUBLISHABLE_KEYS`; and only if those are absent, the legacy variables. So deploying the code changes nothing until the new keys exist. A malformed `SUPABASE_SECRET_KEYS` refuses (503) instead of falling back. `config.toml` sets `verify_jwt = false` on all four functions, because the gateway check only understands legacy keys; each function already proves its caller itself (reasons are in the config comment). **`verify_jwt` is applied at deploy time, so the cloud keeps `true` until the functions are redeployed.**

**Owner steps, in this order:**

1. Dashboard, Settings, API Keys, "Publishable and secret API keys": click **Create new API keys** if offered (adds keys; the legacy ones keep working). Then add a second secret key named `billing`, so billing can be rotated without touching anything else.
2. Edge Functions, Secrets: confirm `SUPABASE_SECRET_KEYS` and `SUPABASE_PUBLISHABLE_KEYS` are listed (Supabase injects them; you add nothing).
3. Ask Claude to redeploy the four billing functions from `dev`. This applies `verify_jwt = false` and starts using the new keys. Then run one test checkout on `/app/#/billing-test`, and check the function logs show no `Invalid JWT`. If anything fails, redeploy the previous version (the legacy keys still work, nothing else changed).
4. Replace the reconcile job so it no longer sends the legacy key (the function ignores `Authorization` now and trusts only `x-billing-cron`):

```sql
select cron.alter_job((select jobid from cron.job where jobname = 'billing-reconcile'), command := $job$
select net.http_post(
  url := 'https://wxzwanprluqmgoagbkpv.supabase.co/functions/v1/billing-reconcile',
  headers := jsonb_build_object(
    'Content-Type', 'application/json',
    'x-billing-cron', coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'billing_cron_secret'), '')
  ),
  body := '{}'::jsonb,
  timeout_milliseconds := 20000
);
$job$);
```

After a 200 in `net._http_response`, delete the Vault secret `billing_cron_key` (the legacy service_role JWT). Do this only after step 3, because until the function is redeployed the gateway still demands that header. 5. Only when every other function and the app are off the legacy keys (next paragraph), deactivate the legacy keys in the dashboard. Re-activating is possible if something breaks.

**What this does NOT cover (found while checking, same dependency).** The browser app (`VITE_SUPABASE_ANON_KEY` is the legacy anon JWT) and these functions still use the legacy keys and keep `verify_jwt = true`, so they break the day the legacy keys are switched off. They are a separate piece of work, not billing:

| Function                                                                    | Caller                      | What needs to change                                                                                                                                               |
| --------------------------------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `judge-door`, `registration-submit`, `org-signup`, `seduh-claim`            | anonymous people's browsers | They send the legacy anon JWT, which `verify_jwt` accepts. A publishable key is not a JWT: needs `verify_jwt = false` plus an in-code check of the `apikey` header |
| `registration-email`, `team-accounts`, `admin-accounts`, `branding-promote` | signed-in users             | User tokens still pass; swap the injected key reads to the new variables                                                                                           |
| the web app (`VITE_SUPABASE_ANON_KEY`), Android widget, e2e/manual scripts  | everyone                    | Swap to the publishable key (a build variable change, takes effect on the next production build)                                                                   |

Also note a signed-in user's token is still a JWT, but Supabase is moving projects to asymmetric JWT signing keys; the billing functions no longer depend on the gateway for that.

## Go-live blockers

Pocket Pay must confirm BND on the merchant account. The seller registration number must be set and the owner must confirm tax treatment. Credentials are held only in Edge secrets (see Pocket Pay sandbox above). The owner and reviewer must complete the sandbox pass covering success, failure, closed tab, duplicate callbacks and same-day void. Prove a forged indicator grants nothing. Only the owner enables live credentials after all reviews and checks. The billing functions must be off the legacy keys first (section above); the other functions and the app can follow, but before the legacy keys are switched off.

## Payment safety nets (2026-12-22)

- New Edge Function secret `BILLING_ALERT_EMAIL`: where the late-payment alert goes (the operator, never the buyer). Without it the alert stays queued and reconcile logs `Missing mail configuration` each run; the `billing.late_payment` audit row exists either way.
- `billing-reconcile` must be redeployed after this merges (new handler and email code). Migration `20270112100000_billing_safety_nets` must be applied to the cloud first.
- A late payment grants nothing: refund it in the Pocket portal, or grant the plan by hand in Admin.

**API callers run under Supabase's safeupdate guard (22 Dec).** An `UPDATE` or `DELETE` with no `WHERE` inside any function the API reaches fails with SQLSTATE 21000, while pgTAP (no guard) passes. The receipt-counter update in `billing_apply_event` did exactly that, so the first sandbox payment could not be granted (fixed by migration `20270116100000`). Every function body needs a `WHERE` (use `where singleton` for `app.billing_config`); pgTAP 131 scans for it. pgTAP itself runs as postgres and never meets the guard, so before a release that touches billing functions also run `npm run db:lock -- run -- node supabase/tests/manual/billing-paid-api.mjs "<service role key>"` on the PC: it takes a test order to paid through the local API as the service role (one receipt, one grant, a repeat changes nothing).
