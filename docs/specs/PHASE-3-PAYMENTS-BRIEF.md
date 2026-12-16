# Phase 3 payments: build brief for Codex (Pocket Pay)

_Written 2026-12-16 for the owner (Firdaus). Read with `SELF-ONBOARDING-AND-PAYMENT-SPEC.md` section 5 (the design) and section 11
(the build rules: branches, migrations, tests, stop points, PR checklist). **Where this brief and section 5 disagree, this brief
wins** (the provider is now chosen and its callback is not signed). Where either disagrees with the repo's own rules
(`CLAUDE.md`, `CONVENTIONS.md`), the repo wins: stop and ask in the PR._

## 0. Paste-ready summary for Codex

> Build Phase 3 of `docs/specs/SELF-ONBOARDING-AND-PAYMENT-SPEC.md` using `docs/specs/PHASE-3-PAYMENTS-BRIEF.md`. Do 3a first
> (branch `feat/billing-p3a-skeleton` from `origin/dev`, PR into `dev`): billing tables, orders, a Pocket-Pay-shaped adapter
> interface with a fake adapter, checkout and Billing screen, grant-on-paid, receipts, single-use founding codes, console
> refunds, and a display-only USD estimate. Stop and wait for the merge. Then 3b (`feat/billing-p3b-provider`): the Pocket Pay
> adapter written from the official docs, with placeholder credentials. Follow section 11 of the spec. Never apply a migration to
> the cloud, never merge, never put a key anywhere in the repo. Mark every PR "Security review required" and list each
> RLS/RPC/Edge Function you touched.

## 1. What is decided (owner, 16 Dec)

- **Provider: Pocket Pay** (ThreeG Media), API doc "Pocket_Pay_API 1.0.6" on SwaggerHub. The owner will attach the API JSON; if it
  differs from the facts in section 2, **the official doc wins** and you note the difference in the PR.
- Currency **BND** (assumed; Pocket Pay must accept it, see go-live blockers). Provider fee 3%, settles the next business day.
  The fee is **not** added to the customer's price; it only appears as an operator estimate (section 6).
- No auto-renewal, 7-day refund window, receipt wording, single-use founding codes: all as in the spec (5.1, 5.6, 5.7).
- Refunds: **same-day cancel (void) through the API; any later refund is done by the owner in the Pocket Pay portal and only
  recorded in the console** (there is no refund API).
- Test keys are pending (the old ones were retired on 14 Dec). Until they arrive you build against the fake adapter and fixtures.
  **No key, salt or real merchant value may appear in the repo, fixtures, logs, the PR or a chat.**

## 2. Pocket Pay facts (from a read of the SwaggerHub doc; check against the JSON)

- Hosts: test `pocket-pay-test.threeg.asia`, live `pocket-pay.threeg.asia`.
- `api_key` and `salt` travel **in the JSON body** of each call (so never log request bodies).
- Flow: `POST /payments/getNewOrderId`, then `POST /payments/hash` (SHA-256 of the fields the doc names), then
  `POST /payments/create`, which returns `payment_url`, a QR, `order_ref` and `success_indicator`. Methods: card, Pocket QR, Biller;
  each can be switched on or off. **Amounts are in cents (minor units).**
- Return: the customer's browser and/or Pocket Pay call a **GET** to our `callback_url` with `successIndicator`, `Message` and
  `OrderId`. **It is not signed.** Both the redirect and a server callback can fire, so the handler must be idempotent.
- `POST /payments/status` reports an order's real state: this is the only thing we trust.
- `POST /payments/voidV3`: cancel a payment **the same day only**. There is **no refund endpoint**.
- Test card `4444 5555 6666 7777`, CVV `555`, expiry `01/35` (a published test card; fine in test docs and fixtures).
- Keys live only in Supabase Edge Function secrets.

## 3. Changes to the spec's design (because the callback is unsigned)

1. **Adapter interface v2** (replaces 5.2):

```
PaymentAdapter {
  id: 'fake' | 'pocketpay'
  createCheckout({ orderId, amountMinor, currency, description, customerEmail, returnUrl, idempotencyKey })
      -> { providerRef, redirectUrl, qr?, expiresAt, successIndicator }     // successIndicator is a secret
  parseReturn(query)            // pure: reads successIndicator, message, orderId; verifies NOTHING; never grants
      -> { providerRef, successIndicator, message }
  fetchStatus(providerRef)      // the trust anchor: -> { status, amountMinor, currency }
  void({ providerRef, idempotencyKey }) -> { status }      // same-day cancel; throws void_window_closed when refused
  // no refund(): Pocket Pay has none. A later refund is recorded by an operator (section 5).
}
```

2. **`paid` is reached only after the server asks the provider.** The callback/redirect handler (`billing-callback`, a public GET,
   no JWT) does: find the order by the provider reference; compare the received `successIndicator` to the stored one with a
   **constant-time** compare; **whatever the result, call `fetchStatus`**; only if the provider says paid **and** amount and currency
   equal the order, call `app.billing_apply_event` (single transaction, idempotent, section 5.6 of the spec). A matching indicator
   alone never grants; a wrong indicator never grants and never reveals whether the order exists (always the same 302).
3. **Idempotency:** `billing_events` key is `(provider, provider_event_id)`; for Pocket Pay the event id is `paid:<order_ref>`
   (synthesised), so the redirect and the callback both firing, or a repeated GET, is a no-op. Replay of an old success URL after a
   refund must not re-grant (the status machine forbids `refunded` back to `paid`).
4. **Store the success indicator in a platform table** `app.billing_order_secrets(order_id uuid, success_indicator text)` (no policy,
   no grants, no foreign key, in `050`'s list), never on `public.billing_orders` and never in a response to the browser.
5. **After processing, `billing-callback` replies `302` to the Billing screen** `.../#/billing?order=<our order id>`. The screen
   reads the order's status from the database; it never trusts the query string, and never says a plan is active until the grant exists.
6. **`billing-reconcile`** (every 15 minutes) is now more important: it calls `fetchStatus` for `awaiting_payment` orders older than
   20 minutes and applies a paid one through the same function, so a lost callback still ends in a grant. Orders unpaid after 24 hours
   become `expired`.
7. **No `parseWebhook` and no signature header** anywhere. Remove the signature tests from the plan and replace them with the tests in
   section 7.

## 4. Phase 3a: billing skeleton (`feat/billing-p3a-skeleton`)

Build spec sections 5.1 to 5.9 with the changes above, using the **fake adapter** (it must behave like Pocket Pay: returns a
success indicator, an unsigned GET return, `fetchStatus`, and a same-day `void`; switchable to succeed, fail, pay late, and fire
twice; refuses to run when `PAYMENT_ENV=live`). In addition:

- **Money:** one conversion function from `amount_minor` to the provider's units, unit-tested for BND (2 decimals) and a
  zero-decimal and three-decimal currency so a wrong exponent cannot ship; the order stores `amount_minor` and `currency`; the
  client never sends an amount.
- **Founding codes (5.1, 5.3):** a code is **reserved** when the order is created, **consumed** when the order becomes `paid`, and
  **released** when the order is `failed`, `expired` or `cancelled`. Stored hashed; shown once at creation; admin functions only.
  Race test: two organisations redeeming one code at the same time, only one wins.
- **Receipts and emails (5.7):** sequential receipt number from a locked counter, seller name and registration number from config
  (no registration line until the owner supplies it; the go-live checklist blocks on it), emails through the existing Resend setup.
  Test orders carry `is_test` and render unmistakably (D9).
- **Console refunds (`billing-refund`, platform admin, aal2, section 5):** see section 5. In 3a the void path uses the fake adapter.
- **USD estimate (display only):** see section 6.
- **Manual route stays** as the fallback link while no provider is live (`admin_payment_confirm` unchanged, same grant writer).
- Billing screen at 360px first, day and night. Online-only; never in the outbox.

## 5. Refunds in the console (3a builds it, 3b wires the real void)

- Two operator actions on an order, both in `/admin/`, both behind `app.require_platform_admin()`, both audited
  (`billing.void`, `billing.refund_manual`), never an organiser button:
  1. **Cancel (void), same day:** allowed while the order was paid the same calendar day in Brunei time (UTC+8). Calls `adapter.void`.
     If the provider refuses, show "the provider no longer allows a cancel; refund it in the Pocket Pay portal, then record it here"
     and do not change the order.
  2. **Record a manual refund:** the operator refunded in the Pocket Pay portal and types the amount, date and the portal's
     reference. The function sets `refunded` or `partially_refunded` and, for a full refund of Annual or Per-event, **revokes the
     grant** (`revoked_at`, the only column allowed to change). It never moves money and says so on the screen.
- **Eligibility is enforced in the database,** not only in the UI: within 7 days of payment; Annual only if no live event has run in
  that time; Per-event only before the event starts (spec 5.6). The operator may override with a typed reason, which is stored and
  audited. A refund can never exceed the amount paid minus earlier refunds (test: two refunds that together exceed the order).
- The order detail also shows an **estimated net after the provider fee** (`billing_provider_fee_pct`, config, default 3), labelled
  as an estimate for the operator only. It is never shown to organisers or put on receipts.

## 6. USD estimate (owner asked for a real-time estimate "on the side")

- **Display only.** It appears next to BND prices on the pricing page and the Billing screen as "about USD 18.50 (estimate)". It is
  never stored on an order, a receipt or an email, and never used to charge anything.
- **What "real time" means here:** a daily rate is enough for an estimate; do not build anything live per request. A scheduled Edge
  Function `fx-refresh` (daily) fetches a rate and stores it with its date in `app.fx_rates` (platform table). A narrow public door
  `public_fx_estimate()` returns the latest rate and its date. If the rate is **older than 3 days or missing, show no estimate** (never a
  stale number).
- **Source:** BND is pegged 1:1 to the Singapore dollar, and the common free feeds (ECB-based, for example `frankfurter.app`) do not
  carry BND, so convert BND to SGD at 1:1 and use the SGD to USD rate. Put the source host and the peg in config, say so in the
  UI note ("based on the SGD peg"), and add a runbook line to re-check the peg and the feed. Confirm the host is reachable from an
  Edge Function; if it is not, stop and ask. Add no dependency for this.
- Tests: rounding, the 3-day cutoff, a source failure keeps the last good rate, and the door exposes no other column.

## 7. Phase 3b: the Pocket Pay adapter (`feat/billing-p3b-provider`)

Start only after 3a is merged. Write `supabase/functions/_shared/payment/pocketpay.js` to interface v2 from the official doc:

- Secrets (Edge Function secrets, set by the owner, placeholders only in the repo's runbook): `PAYMENT_PROVIDER=pocketpay`,
  `PAYMENT_ENV=test|live` (selects the host), `POCKETPAY_API_KEY`, `POCKETPAY_SALT`, `BILLING_CALLBACK_URL`. No key in code or logs;
  a test asserts the request body is never logged and the secrets never appear in an error message.
- Implement the flow in section 2 exactly as the doc specifies (the hash inputs are in the doc; do not guess them). Fixtures are
  built from the doc's own example responses with fake values. Contract tests run the same suite against the fake and the
  Pocket Pay fixtures.
- `void` maps `/payments/voidV3`; map its "too late" answer to `void_window_closed`.
- Refuse to start when `PAYMENT_ENV=live` and any key looks like a test key or is missing; refuse the fake adapter in live.
- **You cannot run the sandbox:** the test keys have not arrived. Say so in the PR. The reviewer and owner run the manual
  sandbox pass (test card in section 2) before go-live.

**Go-live blockers (list them in the PR and the runbook):** (1) Pocket Pay confirms BND is accepted on the merchant account (else the
adapter and prices need a conversion decision from the owner); (2) the company registration number is set; (3) the sandbox pass
(success, failure, closed tab, double callback, same-day void) is done; (4) the owner turns the live keys on; (5) a deliberately
forged callback (wrong indicator) is shown to grant nothing.

## 8. Tests you must add (on top of spec section 7 and 11.5)

- pgTAP: `billing_apply_event` is idempotent (same event twice, one grant, one receipt); amount or currency mismatch becomes
  `disputed` and grants nothing; status machine refuses backward edges (`refunded` to `paid`); a non-member reads zero billing rows;
  an organiser of org A cannot start checkout for org B; no API role reads `app.billing_*` or `billing_order_secrets`; the matrices
  `040`, `041`, `048` to `050` are updated; founding-code reserve, consume, release and race; refund cap, window and revoke.
- Unit: `parseReturn` never throws on garbage and verifies nothing; the constant-time compare; money conversion; the fake adapter
  contract; `billing-callback` with a wrong indicator (302, no grant, same reply as an unknown order), a right indicator with
  provider status `pending` (no grant), right indicator and `paid` with the wrong amount (`disputed`), both redirect and callback
  firing (one grant).
- Playwright (fake adapter): buy Per-event, buy Annual, abandon checkout (expires, code released), pay late (reconcile grants),
  double return, same-day void, manual refund record, Billing at 360px day and night, test order marked unmistakably.

## 9. Stop points (additions to spec 11.6)

- This brief **replaces** 11.6's "fake provider only; do not guess a real provider's API" for 3b: you may write the Pocket Pay
  adapter, from the official doc only, still without any real credentials.
- Every migration, RPC and Edge Function here needs `security-reviewer` before merge; the payment amounts, idempotency and grant
  windows get a second money-focused review (spec section 8). Mark the PRs accordingly.
- Do not enable any plan key, do not push any migration to the cloud, do not merge. The owner flips keys; the reviewer applies
  migrations after merge.
- Anything not covered: stop and ask in the PR. Do not invent a rule.
