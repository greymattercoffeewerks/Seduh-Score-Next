# Self-onboarding and online payment: spec (draft for owner review)

_Status: DRAFT for owner review, 2026-12-13; all section 9 questions answered. Nothing is built. Requested by the owner: a full self-onboarding spec, with the payment
hooks designed in now so a provider can be latched on later without reworking onboarding. Locked inputs: the owner's
pricing decisions of 10 Dec 2026 (below) and the non-negotiables in `CLAUDE.md`. Anything marked **Q** is an open
question for the owner._

## 1. Goal and non-goals

**Goal.** A new organiser can ask for an account, be approved, set their own password, choose a plan, pay (later),
and run a first event, with the operator doing only one tap (Approve) in the early phases and nothing at all in the
last.

**Non-goals.**

- Seduh Score is **not a payment aggregator for competitor fees.** Payments here are only an organiser buying a
  Seduh Score plan. Competitor registration fees stay with the organiser (REGISTRATION-SPEC-DRAFT.md).
- No per-competitor pricing, no new billing tables beyond what section 6 names, no entitlement snapshots (owner, 10 Dec).
- No open signup that creates an organisation with no human check, in phases 1 to 3 (D-T: orgs are invite-only today).

## 2. What already exists (reuse, do not rebuild)

| Piece                                                                                     | Where                                     | Use here                                                 |
| ----------------------------------------------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------- |
| `create_org(name, slug, owner_id)`, slug rules, immutable slug                            | provisioning runbook, `public.create_org` | Approval calls it unchanged                              |
| `admin-accounts` Edge Function (new login + one-time password)                            | `supabase/functions/admin-accounts`       | Replaced for this path by an invite link (3.4)           |
| Admin gate `app.require_platform_admin()` (aal2, TOTP in 60 min)                          | admin console                             | Approve/Reject sit behind it                             |
| Plans: `entitlement_grants`, `app.effective_tier`, tiers community / per_event / annual   | migration `20261023100000`                | Payment ends in a grant                                  |
| `admin_payment_confirm` (manual payment, grant source `payment`, audit `payment.confirm`) | migration `20261023150000`                | The manual fallback, kept as is                          |
| `app.grant_insert` (one writer of grants)                                                 | same                                      | The webhook path must call it, never write grants itself |
| Resend email from an Edge Function, `RESEND_API_KEY`, domain `send.seduhscore.com`        | `registration-email`                      | Welcome, receipt, failure emails                         |
| Turnstile on a public form, `TURNSTILE_SECRET_KEY`, `VITE_TURNSTILE_SITE_KEY`             | `registration-submit`                     | The request form                                         |
| Guided-tour engine                                                                        | `src/core/tour.js`                        | First-run tour                                           |
| Forgot password                                                                           | `core/forgotPasswordScreen.js`            | After the first password is set                          |
| Pricing page and content                                                                  | `src/marketing/pricingContent.js`         | CTA changes from "Get in touch" to "Request access"      |

## 3. Phase 1: request, approve, welcome (ships first)

### 3.1 Journey

1. Visitor opens **Request access** (`/start/`, linked from Pricing, the landing page and Contact). Public, no login, noindex off.
2. Fills the form; Turnstile checks it; a confirmation page and email say "we will reply within N working days" (**decided, owner 13 Dec: 2 working days**).
3. The request appears in **Admin, Requests** (new queue). The operator reads it and taps **Approve** or **Reject** (with a short reason).
4. Approve runs `create_org` and creates the owner login in one step, then emails the owner a **set your password** link.
5. The owner sets their own password, lands on the organiser home with a first-run checklist (3.6), on the Community plan.

### 3.2 The request form

Fields: organisation name, the name you want shown, **wanted web address (slug)** with live check and the warning that
**it can never be changed** (it is in printed and QR links), your name, email (the owner login), country, what you run
(Cup Taster, BTC, Throwdown, not sure), expected events per year, expected size band, optional message, **plan interest**
(Community, Per-event, Annual; not a purchase), an 18+ and terms tick. The email must be confirmed by a 6-digit code before
the request is accepted (reuses the Seduh ID claim code pattern), so the queue holds only real mailboxes and the operator
never emails strangers.

### 3.3 Database (one migration, `org_signup_requests`)

- Table `app.org_signup_requests` (a **platform table**: `app` schema, never `public`; row-level security on, **no policy, no grant to any API role**, ACL names only the owner; reached only through the gated functions below. Follows `CONVENTIONS.md`, "Platform tables and admin functions", rules 1 to 8):
  `id`, `status` (`pending`, `approved`, `rejected`, `expired`, `withdrawn`), `org_name`, `slug_wanted`, `contact_name`,
  `contact_email` (lowercased), `country`, `format_interest text[]`, `plan_interest`, `message`, `email_verified_at`,
  `reviewed_by`, `reviewed_at`, `decision_note`, `org_id` (set on approval), `created_at`, `expires_at`.
- It is **not** a tenant table (no org yet) and gets **no exemption** in `033`/`040`/`042`; it lives in `app`, so those guards do not
  see it. It is covered by `050` (platform-table contract: ACLs, owner, `SECURITY DEFINER` with `search_path = ''`) and by its own pgTAP
  file showing anon, authenticated and every organiser read zero rows and write nothing. Its `org_id` (set on approval) has **no foreign
  key** to `orgs` (history outlives an org).
- Public door, service-role only, called by an Edge Function: `submit_org_signup_request(...)`. Refusals carry stable hints:
  `slug_invalid`, `slug_reserved`, `slug_taken`, `email_taken` (an existing login), `request_exists` (one open request per
  email), `rate_limited`. **Conformance with `CONVENTIONS.md`:** the service-role-only doors (`submit_org_signup_request`, and later `billing_apply_event`)
  are the same kind of exception as `admin_record_account_create`, so each is added **deliberately** to `050`'s exact list with a comment
  saying why the service role may run it; each `admin_signup_*` function opens with `perform app.require_platform_admin();`, is in
  `048`'s shape check and `041`'s exemption list, has its audit keys pinned in `049`, and keeps stable hints. All of that is reviewed by
  `security-reviewer` before merge.
- Slug check door for the form, `public.org_slug_available(slug)`: returns only a yes/no and the reason hint; throttled; it
  must not reveal which organisations exist beyond what a slug already does (printed links make slugs public).
- Admin functions, each opening with `app.require_platform_admin()`: `admin_signup_requests_list(status)`,
  `admin_signup_request_reject(id, note)`, `admin_signup_request_approve(id, slug_override, plan)`. Approve is **one transaction**:
  re-checks the slug, calls `create_org`, writes the audit row (`signup.approve`), and marks the request. The login is
  created by the Edge Function in the same call chain (3.4), because Auth users cannot be made from SQL here.
- **Approve and Reject are pinned to the owner (decided, owner, 13 Dec).** On top of `app.require_platform_admin()`, both functions
  also require the caller's `auth.uid()` to be a row in `app.signup_approvers` (a platform table: `auth_user_id`, `created_at`;
  RLS on, no policy, no API grant). **The only way to add a row is owner SQL**, like adding a platform admin; no API, migration or
  seed makes one, and a missing row refuses with the stable hint `approver_required`. A second platform admin therefore cannot
  approve an organisation. The gate order is `require_platform_admin()` first, then the approver check, nothing before either.
  `signup_approvers` is in `050`'s list and has its own pgTAP (admin without a row is refused; owner row passes; API roles
  read and write nothing); the runbook step goes in `docs/runbooks/admin-console.md`.
- Audit actions added: `signup.approve`, `signup.reject` (these two names, pinned in `049`). Never the contact email in the audit body (ids only; the admin sees
  the email on the request screen, the audit log stays free of personal data like today).

### 3.4 Welcome and set-your-own-password

Replace the one-time password for this path with an **invite link**: the Edge Function `org-signup` (service role, after the
platform-admin check, like `admin-accounts`) creates the Auth user without a password and emails a single-use,
**24-hour** set-password link (Supabase recovery/invite token) through Resend. A link that expired is re-sent from the
sign-in page's existing "Forgot password?". No one, including the operator, ever knows the password, which also removes the
`member_password_unset` risk (D-A9). The email is plain: what the organisation got, the plan (Community), the link, the
slug, and a reminder that the slug is permanent.

### 3.5 Admin screen: Requests

New panel in the console rail under **Platform**: list (pending first, age shown), detail with every answer, the slug
availability right now, **Approve** (editable slug, plan prefilled from interest but default Community), **Reject** (reason
sent in the email, optional). A pending-count chip on the rail and an item on the Overview "Needs your decision". 360px first;
the admin console's existing night mode and layout rules apply. **Decided (owner, 13 Dec):** the owner is the only approver; no second approver.

### 3.6 First-run checklist (organiser side)

On the organiser home for an organisation with no events and no checklist dismissal: "Make your first event" with four
steps (add your logo and colour, choose a format, make a **test event**, invite a team member), each linking to the existing
screen; tick state is derived (has branding, has event, has team member), never stored; a Dismiss that is a per-person
setting. The existing BTC and Throwdown guided tours start on first visit as today. Size: small.

### 3.7 Abuse and safety

Turnstile; per-IP and per-email rate limits in the Edge Function; confirmed email before queue entry; a pending request
expires after 14 days; the operator sees nothing but what the person typed; no request text is rendered as HTML (`el()` text
only). A request can never create anything by itself: approval is always a person. The slug reserved list is reused as is.

## 4. Phase 2: plans and gating for outside organisations

The enforcement switches decide what an outside organisation can do on Community.

- **Today:** three keys enforced, for the Brunei organisation only (`cup_taster_participants`, `events_open`,
  `results_archive_optional`); eight off (`audience_branding`, `btc_format`, `cup_taster_analytics`, `cup_taster_report`,
  `event_window_lock`, `guess_the_bean_create`, `registration_page`, `season_history`), plus `audience_branding_plus` /
  `throwdown_participants` and the sponsor key as they land.
- **Decided (owner, 13 Dec, Q3):** Community (free, up to 8 participants, one open event) keeps Cup Taster, Throwdown and
  the tools. **BTC, analytics and the report need Per-event or Annual. Branding+ is Annual only** (a complimentary grant, for
  example the ABTC showcase, is still allowed). Branding basics (logo, colour) stay as today until the owner turns the
  sponsor key on.
- **Decided (owner, 13 Dec, Q3b): the registration page stays inside the BND 25 Per-event plan for the March pilot.** The
  add-on is NOT built. The design keeps each feature on its own switch (plan key) so a feature can be moved out of Per-event
  into a paid add-on later, to adjust pricing if BND 25 proves too high; see 5.10.
- **Rollout rule (already in the runbook):** never flip `btc_format` while a BTC event is live; check
  `admin_gating_preview(key)` first; flips are an owner action in the Plans panel, one key at a time, with the preview shown.
- **Org-level switch model:** enforcement is global per key today. For outside organisations to join while the Brunei org
  keeps its terms, honoured legacy customers (BND 18 / 350) need grandfathering grants (a `manual` grant at the matching tier
  with an end date) created **before** each flip. **Decided (owner, 13 Dec, Q4): no complimentary grant.** The Brunei
  organisation is still a paid customer and is not given a free plan.
- **Organiser-side upgrade surface:** the existing `entitlement_required` and `entitlement_cap_reached` messages gain a
  button, **See plans**, which goes to Billing (section 5). Copy is already in `GATING_MESSAGES`.

## 5. Phase 3: choose and buy a plan (payment hooks)

The payment provider is **not chosen yet** (details arriving in the coming weeks, local test environment first). Everything
below is **provider-agnostic**: the app talks to a small adapter, and one adapter file is written per provider. Until an
adapter exists, Billing shows plan cards and the existing manual route ("pay by transfer, we confirm within a day",
`admin_payment_confirm`), so Phase 1 and 2 are never blocked on a provider.

**Update 2026-12-16: the provider is chosen, Pocket Pay.** Its callback is not signed, so payment is confirmed by asking the provider for the order's status. The adapter, the callback handler, refunds and the USD estimate are in [PHASE-3-PAYMENTS-BRIEF.md](PHASE-3-PAYMENTS-BRIEF.md); where it and this section disagree, the brief wins.

### 5.1 Pricing catalogue (owner, 10 Dec 2026)

Community free (up to 8), unchanged. **Per-event: one flat price, BND 25** (an event window; the 5-day lock applies).
**Annual: BND 500**, with **Branding+ included**; **founding rate BND 400** locked for the first year for early adopters.
Branding+ is Annual-only (no per-event add-on). Existing BND 18 / BND 350 customers are honoured. Prices live in **one
config table**, not in code, so the owner can raise them without a release (`billing_prices`, section 5.3). **Decided (owner, 13 Dec, Q5):** the
founding rate is given by **single-use codes** the operator creates, so the rule is auditable.

### 5.2 Provider adapter interface (the plug)

One module per provider, all implementing the same shape. The database never learns a provider's field names beyond opaque
reference strings; webhooks are mapped to our own events by the adapter.

```
PaymentAdapter {
  id: 'stripe' | 'fiuu' | ...                      // set by config
  createCheckout({ orderId, amount, currency, description, customerEmail, successUrl, cancelUrl, idempotencyKey })
      -> { providerRef, redirectUrl, expiresAt }
  parseWebhook(rawBody, headers)                   // verifies the signature; throws on any doubt
      -> { providerEventId, type: 'paid'|'failed'|'expired'|'refunded'|'disputed', providerRef, amount, currency, occurredAt }
  fetchStatus(providerRef)                         // reconciliation, never trusted over a verified webhook
      -> { status, amount, currency }
  refund({ providerRef, amount, reason, idempotencyKey }) -> { providerRefundRef, status }
}
```

Pure code, no database access, unit-tested with recorded fixtures per provider. A **fake adapter** ships first (instant
success, failure and delayed webhook, switchable by an environment flag, **never enabled in production builds**) so the whole
flow is testable before the real provider arrives. Provider keys and webhook secrets are **Supabase Edge Function secrets**
named `PAYMENT_PROVIDER`, `PAYMENT_API_KEY`, `PAYMENT_WEBHOOK_SECRET`; none in the repo, none in chat (the owner sets them,
same as RESEND_API_KEY).

### 5.3 Tables (new migration; schema chosen by `CONVENTIONS.md`)

Rule of thumb: a table with an `org_id` that an organisation's members may read is a **tenant table** (`public`, full tenant
checklist, in `040`); everything else is a **platform table** (`app`, no policy, no API grant, no exemption anywhere, covered by
`050`; see "Platform tables and admin functions" in `CONVENTIONS.md`).

- `app.billing_prices` (platform table): `sku` (`per_event`, `annual`, `annual_founding`), `amount_minor`, `currency` (`BND`),
  `active`, `valid_from`. Written only by an admin function. The pricing page and Billing read it through a narrow public
  `SECURITY DEFINER` door (`public_billing_prices()`: active rows, SKU, amount and currency only), never a table read.
- `public.billing_orders` (**tenant table**, `org_id` frozen by `app.forbid_parent_change`, member read of own organisation's rows
  via `app.is_org_member`, column-level select grant that leaves out provider and operator fields, **no API write**): `id`,
  `org_id`, `sku`, `tier`, `event_id` (per-event only), `amount_minor`, `currency`, `status`, `provider`, `provider_ref`,
  `idempotency_key` (unique), `redeem_code_id`, `created_by`, `created_at`, `paid_at`, `grant_id`, `receipt_no`. Added to the `040`
  matrix and its writers to `041`, per the tenant-table checklist.
- `app.billing_events` (platform table, append-only for everyone including the owner, like `app.admin_audit_log` and `047`): every
  verified webhook, keyed by `(provider, provider_event_id)` **unique**, so a replay is a no-op. Stores type, amount, time and the
  order id as a plain uuid with **no foreign key** (history outlives an org), never card data (we never receive any).
- `app.billing_refunds` (platform table, no foreign key to the order): `order_id`, `amount_minor`, `reason`, `status`,
  `provider_refund_ref`, `requested_by` (platform admin only).
- `app.billing_redeem_codes` (platform table): single-use founding-rate codes, stored **hashed**, with `sku`, `used_at`,
  `used_by_org` (no foreign key), `created_by`, `expires_at`. Created and revoked only by admin functions; redeemed inside
  `billing-checkout`'s database call.
- Every function that touches these `app` tables is `SECURITY DEFINER` with `search_path = ''`, revoked from every API role. The
  admin ones open with `app.require_platform_admin()` and are listed in `048`, `049`, `050` and `041`'s exemption list. The
  two service-role-only doors (`billing_apply_event` and the checkout creator) are **explicit entries in `050`'s list** with the
  reason in a comment, like `admin_record_account_create`.

### 5.4 Order status machine

`draft` → `awaiting_payment` → `paid` → (`refunded` | `partially_refunded`); side exits `failed`, `expired`, `cancelled`,
`disputed`. A status only moves forward along the allowed edges, enforced by a trigger (an out-of-order webhook, for example
`failed` after `paid`, is recorded and ignored, not applied). `paid` is reached **only** from a verified webhook (or a
reconciliation read when a webhook is overdue), **never** from the browser returning to the success URL.

### 5.5 Endpoints (Edge Functions)

- `billing-checkout` (organiser JWT; owner or organiser role of that org): validates the SKU against `billing_prices`,
  re-reads the server-side price (the client never sends an amount), creates a `billing_orders` row with a fresh
  idempotency key, calls `createCheckout`, returns the redirect URL. One open `awaiting_payment` order per org and SKU
  (a second click reuses it).
- `billing-webhook` (public URL, **no JWT**, authenticated only by the provider signature): `parseWebhook`, insert the
  `billing_events` row (unique key = idempotent), then call the database function `app.billing_apply_event` in one
  transaction. Replies 200 quickly even for a duplicate; 400 for a bad signature; never a stack trace.
- `billing-reconcile` (scheduled, service role): every 15 minutes, `fetchStatus` for orders stuck in `awaiting_payment`
  older than 20 minutes; marks old ones `expired`. Also the safety net when a webhook never arrives.
- `billing-refund` (platform admin, aal2): one refund call, admin console only (**decided, owner 13 Dec, Q6:** refunds in the console
  only, never an organiser button).

### 5.6 Payment confirmed → plan granted (the key hook)

`app.billing_apply_event` on `paid`, in **one transaction**: lock the order row, check status and that the paid amount and
currency equal the order (a mismatch sets `disputed` and raises an operator alert instead of granting), set `paid`, call
`app.grant_insert` with source `payment` and the right window: **per_event** = a grant on the chosen event; **annual** = a
grant from now (or from the end of a current annual grant, so renewing early stacks, no overlap) for 365 days; link
`grant_id`, assign the sequential `receipt_no`, write the audit row `billing.paid`, and queue the receipt email. The grant
writer stays the single path (the existing rule: nothing writes `entitlement_grants` except `grant_insert`); `admin_payment_confirm`
remains the manual route and uses the same function, so manual and online payments cannot drift.

Refund: full refund of an annual **revokes** the grant (`revoked_at`, the only column allowed to change); a partial refund
changes nothing unless the operator also revokes. **Decided (owner, 13 Dec, Q7): a 7-day refund window** from the payment, with two limits: **Annual** is refundable only if no live event has been run in that time; **Per-event** is refundable only before the event starts. After 7 days a refund is the operator's call in the console.

### 5.7 Receipts, tax, and emails

Receipt email on `paid` (Resend): receipt number, plan, period, amount in BND, the organisation and billing name. Printable
receipt page in Billing. **Decided (owner, 13 Dec, Q8):** the seller line reads **"Grey Matter Coffee Werks"** (spelled WERKS) and the company
registration number is a **placeholder** the owner supplies near the end of the build. Both live in one config
(`billing_seller` name, `billing_seller_reg_no`, and an optional address and contact email), never hardcoded in a template;
until the number is set, the receipt shows no registration line and the go-live checklist blocks on it. Each receipt has its
own sequential receipt number. No tax invoice (Brunei has no VAT/GST today; the owner confirms before go-live). Emails: payment received, payment failed (with a retry link), renewal reminder 14 and 3 days
before an annual grant ends. **No auto-renewal in phase 3** (**decided, owner 13 Dec, Q9**): renewal is a button, so there is no stored card and no
recurring-billing consent to design yet.

### 5.8 Organiser Billing screen

Under the organiser account area: current plan and end date, plan cards (Community, Per-event, Annual with the founding rate
if a code is redeemed), **Buy** (starts checkout), order history with receipts, a clear "pending, payment not confirmed yet"
holding state with a Refresh, and the manual route as a fallback link while no provider is live. 360px first, night mode
via the shared theme pattern. The page never says a plan is active until the grant exists.

### 5.9 Per-event purchase flow

The organiser picks an event (or creates it first), pays once, and the 5-day window starts per the existing window rules.
Buying for an event that already has a window is refused with a hint (`event_already_covered`).

### 5.10 Later option, not built: splitting a feature out as an add-on

**Design rule now:** every sellable feature keeps its own entitlement key and never hides behind a tier name in code, and
prices are rows in `billing_prices`. Then splitting out costs only what follows. **Cheapest later build (example: a BND 5
registration page add-on).** Add one tier row between Per-event and Annual, for example `per_event_reg` (tiers are seed rows, not an
enum), and set `min_tier` of the `registration_page` key to it; Annual outranks it, so Annual includes it with no change.
A new SKU `per_event_reg` (BND 30 as a bundle) and an upgrade SKU `per_event_reg_addon` (BND 5, only for an event that already
has a Per-event grant). The add-on creates a second grant on the same event at the higher tier; the effective tier is the
highest, so the plan resolver needs no change. Both SKUs are rows in `billing_prices`, so the 5 can be changed later.

**Extra work then, roughly 2 to 3 days** on top of phase 3a: one seed migration (tier row, key change), one more SKU and the
"add registration page" button on an event's Billing card, the guard `addon_needs_event_grant`, receipts that name the
add-on, the pricing page row and cards, the gating message for the registration page, and pgTAP and Playwright cases (buy
the add-on, buy it twice, buy it with no Per-event grant, refund the add-on alone). A refund of the add-on revokes only that
grant. The risk is complexity for the customer (two prices for one event), not engineering. Owner decision: not for the March pilot;
the registration page ships inside Per-event.

## 6. Security and integrity (hard gates)

- **`security-reviewer` is blocking** on every migration, RPC, Edge Function that touches these tables (Definition of
  Done), with a negative test that a non-member reads zero billing rows, and an organiser of org A cannot start checkout for org B.
- **Webhook:** signature verified before parsing the body; reject any timestamp outside a tolerance; raw body used for
  the signature (no re-serialising); replay protection through the unique provider event id; amount and currency compared with
  the order; unknown order id returns 200 and is logged, never an error that leaks existence.
- **No client-trusted money:** the client sends a SKU and nothing else; amounts come from `billing_prices` at order
  creation and are stored on the order.
- **Idempotency:** a unique key on order creation, on the webhook event, and on each refund.
- **Least privilege:** webhook and reconcile run with the service role but call one `SECURITY DEFINER` function that is
  executable by the service role alone, like `submit_registration`. No API role can write orders, events or grants.
- **Secrets:** Edge Function secrets only; never logged; logs carry order ids and status, not emails or provider payloads.
- **Test mode separation:** the fake adapter and the provider's test keys are refused when `PAYMENT_ENV=live`; orders carry
  an `is_test` flag that renders unmistakably (D9), and a test order can never create a non-test grant.
- **Offline and outbox:** billing is online-only and never queued in the outbox (money must not replay from an offline queue).
- **Scoring and integrity:** nothing in this spec reads or writes scores, results or participants.

## 7. Testing plan

pgTAP: request table closed to API roles, approve is atomic (slug race, double approve), status machine edges, webhook replay
is a no-op, amount mismatch becomes `disputed`, grant windows (annual stacking, per-event cover), refund revokes, all
cross-organisation matrices (`040` tables, `041` RPCs) updated. Vitest: adapter contract tests run against the fake and every
real adapter's fixtures; form validation; Billing states. Playwright: request, admin approve, set password, first-run checklist
(360px), fake-provider checkout success, failure, delayed webhook, double webhook. Manual before rollout: a real test payment
in the provider's sandbox end to end, plus a deliberately bad signature.

## 8. Phasing and rough size

| Phase                      | Ships                                                                                                              | Needs from the owner               | Size                                |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------- | ----------------------------------- |
| **1. Request and approve** | Request form, `org_signup_requests`, Requests admin panel, invite-link welcome, first-run checklist                | Resend already set                 | 1.5 to 2 weeks                      |
| **2. Plans for outsiders** | Grandfathering grants, gating flips, See plans buttons                                                             | Q3b, then the flips (owner action) | 3 to 5 days build + careful rollout |
| **3a. Billing skeleton**   | Prices table, orders, events, status machine, fake adapter, Billing screen, receipts, reconcile, manual route kept | Q8                                 | 2 to 3 weeks                        |
| **3b. Real provider**      | One adapter file, secrets, sandbox test, go-live checklist, refunds in the console                                 | Provider details                   | 3 to 5 days once details arrive     |

3a can start before the provider is chosen because the fake adapter stands in; 3b is the only part that waits. A
`security-reviewer` pass and a `scoring-auditor`-style money review (amounts, rounding, idempotency, grant windows) gate 3a
and 3b separately. Phase 1 can ship to the cloud on its own; the migration is pushed to the cloud by hand after merge (the
standing rule).

## 9. Open questions for the owner (summary)

**Settled (owner, 13 Dec):** Q3 BTC, analytics and report at Per-event or Annual, Branding+ Annual only; the registration page stays inside Per-event for the March pilot (add-on deferred). Q7 refund window is 7 days with the two limits in 5.6. Q1 reply time is 2 working days. Q2 the owner is the only approver. Q4 no complimentary grant;
Brunei stays paid. Q5 founding rate by single-use codes. Q6 refunds only in the console. Q9 no auto-renewal.

**Still open:** none. Before go-live the owner supplies the company registration number (config value).

## 10. Prior work and gaps found in the repo

- The manual payment confirmation (`admin_payment_confirm`, PR for T-GATE.C) and the `payment` grant source already exist.
- No payment provider code, adapter, order table or webhook exists anywhere in `src/`, `supabase/` or the docs. The "online
  payment readiness" item on the owner's list has no repo trace, so this spec treats the provider as a blank.
- Password recovery (D-PW2 to D-PW8) is only partly built; the invite-link flow here needs the set-password screen, so it
  should reuse `recoveryScreen.js` rather than add a second one.

## 11. Build instructions for Codex (the builder)

You are building this spec in the repo `greymattercoffeewerks/Seduh-Score-Next`. A reviewer (Claude, with the owner) checks
your work afterwards, so make it easy to verify. When this section and the repo's own rules disagree, the repo's rules win;
stop and ask.

### 11.1 Read first (before any code)

1. `STATUS.md`, then `CLAUDE.md` (root), including its **Non-negotiables** (tenancy, "trio" banned, the module boundary, `is_test`).
2. The `CLAUDE.md` of every folder you touch (`src/core`, `src/admin`, `src/marketing`, and so on) and `CONVENTIONS.md`
   ("how to add a tenant table", "Migration workflow", "Platform tables and admin functions").
3. `docs/runbooks/provisioning-and-deploy.md`, `docs/runbooks/admin-console.md` and `docs/versioning.md`.
4. This spec, whole. Grep `CHANGELOG.md` and `ROADMAP.md`; do not read them end to end.

### 11.2 Branches and pull requests

- Start every phase from the latest **`dev`** (`git fetch origin dev`, then branch from `origin/dev`). Never branch from `main`, never push to `dev` or `main`.
- **One branch and one PR per phase**, opened **into `dev`**: `feat/onboarding-p1-request` (phase 1), `feat/onboarding-p2-gating` (phase 2),
  `feat/billing-p3a-skeleton` (phase 3a), `feat/billing-p3b-provider` (phase 3b). Do not start a phase until the previous one is merged (the owner merges).
  Keep a PR reviewable: if a phase passes about 1,500 changed lines, split it and say how in the PR.
- **Do not merge your own PR**, do not enable auto-merge, and do not push empty commits or re-open PRs to restart CI.
- Do not edit this spec to change a decision. If you find a mistake or a gap, list it under "Open questions" in the PR.
- Never use `git add -f` on a gitignored path. The folder `Handoffs and Specs/` is local to the owner and is not in git; you will not have it.

### 11.3 Where the work goes

| Concern                                                         | Put it in                                                                                                                                                                              |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public Request-access page and form                             | `src/marketing/` (its own page like the claim page; public, no router; see `src/marketing/CLAUDE.md`) and a new `start/index.html` entry                                               |
| Admin Requests panel                                            | `src/admin/` panel registry (`panels.js`), its own client; nothing outside `src/admin/` may import it                                                                                  |
| Organiser first-run checklist, Billing screen                   | `src/core/` organiser screens (format-agnostic; no import from `src/formats/`)                                                                                                         |
| Pure billing logic (price lookup, status machine, window maths) | `src/core/billing/` as pure functions with unit tests                                                                                                                                  |
| Provider adapters and the fake adapter                          | `supabase/functions/_shared/payment/` (one file per provider, same interface as 5.2)                                                                                                   |
| New Edge Functions                                              | `supabase/functions/org-signup`, `billing-checkout`, `billing-webhook`, `billing-reconcile`, `billing-refund`; thin `index.ts` plus a testable `handler.js`, like `registration-email` |
| Database                                                        | new files in `supabase/migrations/` only                                                                                                                                               |
| Tests                                                           | beside the code (`*.test.js`), `supabase/tests/` (pgTAP, next free number), `tests/e2e/` (Playwright)                                                                                  |

### 11.4 Migrations

- **New files only**, named `YYYYMMDDHHMMSS_description.sql` after the latest existing one. **Never edit a migration already on `main`/`dev`.**
- Every migration ends with a tested `-- rollback:` block, applies cleanly from an empty database, and follows the "how to add a tenant
  table" checklist in `CONVENTIONS.md` (frozen parent trigger, `app.is_org_member`, entries in the `040` table and `041` RPC matrices).
- **Do not apply any migration to the cloud database** (no Supabase MCP `apply_migration`, no `db push --remote`). The owner pushes after merge.
- Never point `supabase db reset` or `db push` at `127.0.0.1:54422`. Use the project scripts below.

### 11.5 Tests you must run, and show

- Lint and format: `npm run lint` and `npm run format:check`; `npm run check:docs` if you touch `STATUS.md` or other tracked docs.
- Unit: `npm test` (the project's Vitest command).
- pgTAP: **`npm run db:test`** only (never a bare `supabase test db`); `npm run db:test -- <file>` for one file.
- E2E: `npm run db:lock -- run -- npm run test:e2e` (Docker running). Phase PRs into `dev` skip e2e in CI, so **you run it locally and paste the result**.
- Re-run only what failed while fixing; run the whole suite once before opening the PR.
- Negative tests are part of done: a non-member reads zero rows; an organiser of org A cannot act on org B; anon reads nothing from the new tables; replayed webhook is a no-op; a mismatched amount is not granted; double approve is refused.

### 11.6 Stop points (do not merge-ready past these without the reviewer)

- **Any RLS policy, RPC, Storage rule or Edge Function change** needs a security review before merge. Mark the PR "Security review required", list every such object in the PR body, and do not request a merge until a reviewer clears it.
- **Scoring, ranking or timing code** is out of scope. Do not touch it.
- **Secrets:** read only from environment or Supabase Edge Function secrets (`PAYMENT_PROVIDER`, `PAYMENT_API_KEY`, `PAYMENT_WEBHOOK_SECRET`, `RESEND_API_KEY`, `TURNSTILE_SECRET_KEY`). Never put a key in code, fixtures, logs, the PR or a chat. Fixtures use obviously fake values.
- **Payment:** phases 3a and 3b use the **fake provider only** until the owner supplies the real provider's details. The fake adapter must refuse to run when `PAYMENT_ENV=live`. Do not guess a real provider's API; write the adapter only when its documentation and sandbox credentials arrive.
- **No new dependency** without saying why in the PR; prefer what the repo already uses.
- **Vocabulary:** the word "trio" is banned in code, strings and comments (an ESLint rule fails it).
- **Do not enable plan keys** for any organisation. Flipping a key is an owner action (see section 4).
- Anything this spec leaves unclear: stop and ask in the PR; do not invent a rule.

### 11.7 Docs and versioning

Add a short `CHANGELOG.md` entry per PR (what shipped and why, the tests, any review still owed), update `STATUS.md`'s "Where we are"
in one line, and add the new owner-facing runbook steps (set-up of secrets, the cloud push order) under `docs/runbooks/`. Bump the version only as
`docs/versioning.md` says; if unsure, leave it and ask. Do not edit the frozen handoff.

### 11.8 PR description checklist (copy into every PR, tick each honestly)

```
## Spec
- [ ] Phase and spec sections implemented: (for example "Phase 1, sections 3.1 to 3.7")
- [ ] Anything in those sections NOT built, and why:

## Database
- [ ] New migrations (file names), each with a tested rollback block
- [ ] No existing migration edited; nothing applied to the cloud
- [ ] New tables/RPCs added to the 040/041 matrices; frozen-parent triggers present
- [ ] Objects needing security review (policies, RPCs, Edge Functions) listed:

## Tests (paste the real output, not a claim)
- [ ] npm run lint / format:
- [ ] npm test:
- [ ] npm run db:test (files added):
- [ ] e2e via db:lock (specs added, 360px first):
- [ ] Negative cases covered: (list)

## Safety
- [ ] No secrets in code, fixtures or logs
- [ ] Fake provider only; refuses PAYMENT_ENV=live
- [ ] No scoring, ranking or timing code touched
- [ ] UI checked at 360px first, then wider, day and night mode

## Docs
- [ ] CHANGELOG entry, STATUS line, runbook steps

## Open questions / spec gaps found
```

### 11.9 Definition of done for a phase

Acceptance criteria demonstrated (a short screen recording or screenshots at 360px, day and night), tests green with the
output pasted, the checklist above complete, security review cleared where required, and the owner's merge. The reviewer will
re-run `npm run db:test` and the e2e suite on your branch, so say anything unusual about your setup.
