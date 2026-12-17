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

## Go-live blockers

Pocket Pay must confirm BND on the merchant account. The seller registration number must be set and the owner must confirm tax treatment. Phase 3b requires official provider documentation and credentials held only in Edge secrets. The owner and reviewer must complete the sandbox pass covering success, failure, closed tab, duplicate callbacks and same-day void. Prove a forged indicator grants nothing. Only the owner enables live credentials after all reviews and checks.
