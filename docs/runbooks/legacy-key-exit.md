# Leaving Supabase's legacy API keys (go-live checklist)

Written 22 Dec 2026. Supabase is retiring the legacy `anon` and `service_role` keys. Its migration guide says they keep working "until the end of 2026" (another source says early 2027; no exact date found), so **plan for 31 Dec 2026** and check the dashboard banner under Settings, API Keys. Both key kinds work side by side, so this can be done one step at a time and undone at every step until the final one (and even that can be re-activated).

**What changed in code** (PR "Prepare billing functions to leave legacy Supabase keys" and the follow-up PR "Move every Edge Function, the Worker and the widget off legacy keys"; merge the first one first):

- Every Edge Function reads its keys through `supabase/functions/_shared/keys.js`: a named secret key (`billing` for billing, else `default`) from `SUPABASE_SECRET_KEYS`, the publishable key from `SUPABASE_PUBLISHABLE_KEYS`, and only if those are missing the legacy variables. A malformed value refuses (503) rather than falling back.
- Every function is `verify_jwt = false`. Supabase's built-in check only understands legacy keys. Each function proves its caller itself (list in `supabase/config.toml`). The five **public doors** (`judge-door`, `registration-submit`, `registration-email`, `org-signup`, `seduh-claim`) now ask `requireProjectKey`: the request must carry one of the project's public keys (publishable, or the legacy anon key while it exists), else 401 `invalid_key`. This replaces the gateway's old "caller holds the project key" check; it was never proof of who the person is.
- The web app, the Cloudflare Worker and the Android widget need no rename: only the **value** of `VITE_SUPABASE_ANON_KEY` / `SUPABASE_ANON_KEY` / `supabase.anonKey` changes to the `sb_publishable_...` key. The widget used to send the key as a Bearer token too; it now sends a publishable key in `apikey` only. (Installed supabase-js is 2.112.3, which does the same.)
- `pp-diag` is a retired diagnostic deployed only in the cloud (answers 410). **Delete it** during step 2 so it does not need a plan.

**Not changed, and why.** Local scripts (`supabase/tests/manual/*`, CI, `npm run db:*`) use the local stack's own demo keys and are unaffected. The database never used these keys. pgTAP is unaffected.

## Checklist (Firdaus approves once; Claude does the deploys and checks on that word)

Each step says what to do, how to know it worked, and how to undo it. Stop after any step if something looks wrong.

**Step 0. Prepare (changes nothing).**

1. Dashboard, Settings, API Keys, "Publishable and secret API keys": a `default` publishable key already exists. If there is no secret key, click **Create new API keys**. Add a second secret key named `billing`.
2. Edge Functions, Secrets: confirm `SUPABASE_SECRET_KEYS` and `SUPABASE_PUBLISHABLE_KEYS` are listed (Supabase adds them; you add nothing). Do not copy any key value into chat or a PR.
3. Claude records every function's current version number (`list_edge_functions`) in the PR, for rollback.
4. Merge the billing PR, then the follow-up PR, into `dev`. A PC session runs `npm run db:lock -- run -- npm run test:e2e` on the follow-up head first (the local stack runs these functions, so the public doors are exercised).

**Step 1. Deploy the functions (the real switch).** Claude deploys all twelve functions from `dev` with `verify_jwt: false` (checkout, callback, reconcile, refund, team-accounts, admin-accounts, seduh-claim, judge-door, registration-email, registration-submit, org-signup, branding-promote) and deletes `pp-diag`. They start using the new keys at once; the app still sends the legacy anon key, which the doors still accept. The reconcile job keeps running only if the `BILLING_CRON_SECRET` set-up in `billing.md` is complete (the job sends `x-billing-cron`); if not, it is refused, exactly as today. Smoke tests, with `$URL` the project URL and `$PUB` the publishable key (do not paste either into chat):

```
curl -s -X POST $URL/functions/v1/judge-door -H 'Content-Type: application/json' -d '{}'                    # 401 invalid_key
curl -s -X POST $URL/functions/v1/judge-door -H "apikey: $PUB" -H 'Content-Type: application/json' -d '{}'  # 4xx from the function itself (pass_unavailable / bad request), NOT invalid_key
curl -s -X POST $URL/functions/v1/billing-reconcile -H "apikey: $PUB" -d '{}'                              # 400 billing_unavailable (no cron secret)
```

Then in the app: one judge-phone sign-in, one organiser "send it again" registration email, one team-member password reset, one claim-link request, and one `/app/#/billing-test` checkout. Check function logs for `Invalid JWT` or `invalid_key` against a real browser.
_Undo:_ redeploy the recorded previous versions with `verify_jwt: true`. The legacy keys are still enabled, so nothing else is needed.

**Step 2. Reconcile job (billing).** Run the `cron.alter_job` SQL in `billing.md` ("Moving the billing functions off the legacy keys", step 4), confirm a 200 in `net._http_response`, then delete the Vault secret `billing_cron_key`.
_Undo:_ re-create `billing_cron_key` and put the `Authorization` header back in the job (harmless; the function ignores it).

**Step 3. Switch the app, Worker and widget to the publishable key.** Only after Step 1 is verified (a publishable key is refused by a function still on `verify_jwt = true`).

1. Cloudflare, the Worker's **Builds** variables: set `VITE_SUPABASE_ANON_KEY` to the publishable key, then **Retry build** on the latest `main` build (a dev build lacks the `VITE_` variables and blanks `/admin/`; see `cloudflare-worker-settings` notes). Preview builds get no variables.
2. Cloudflare Worker **runtime** variables (the first card on Settings, not Builds): set `SUPABASE_ANON_KEY` to the publishable key. It is used by Seduh ID Approve and the waiting digest, both of which already send it in `apikey` only.
3. Android widget: put the publishable key in `local.properties` (`supabase.anonKey`), rebuild and reinstall. Old installed builds carry the legacy key and stop working when it is switched off.
4. Check: sign in at `/app/`, open `/admin/` (Approve screen loads), open a public live link, load the registration form and submit a test.
   _Undo:_ set the three values back to the legacy anon key (still enabled) and retry the build.

**Step 4. Look for stragglers, then switch the legacy keys off.** There is no usage indicator, so Claude queries the API gateway logs (`query_logs`) for requests still presenting a legacy key, for a day. Zero legacy requests from real clients means ready. Then deactivate `anon` and `service_role` under Settings, API Keys, "Legacy API keys", at a quiet moment, never during a live event. Re-run the Step 1 smoke tests and the in-app checks above.
_Undo:_ re-activate the legacy keys in the same place (the guide says this is possible).

## Rollback summary

| Problem seen                                                        | Do this                                                                    |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| A function answers `Invalid JWT` or 401 for real users after Step 1 | Redeploy its recorded previous version with `verify_jwt: true`             |
| App or Worker broken after Step 3                                   | Put the legacy anon key back in the three places and retry the build       |
| Anything broken after Step 4                                        | Re-activate the legacy keys (instant), then find the straggler in the logs |

## Risks Claude could not check from here

- The Android change is untested (no Android build available); it is a header change only.
- The cloud's `verify_jwt` is set per deploy; confirm in the dashboard (Edge Functions, each function, "Verify JWT") after Step 1.
- A key set that has a `billing` secret key but whose value is rotated later needs only a new secret in the dashboard; no code change.

## Lesson from the live switch (27 Dec 2026): `PUBLIC_KEYS_EXTRA`

On the first live run, every public door (registration-submit, registration-email, org-signup, seduh-claim, judge-door)
answered 401 `invalid_key`, although the site sent the project's enabled legacy anon key. The key the runtime injects as
`SUPABASE_ANON_KEY` was not the string clients send, so the exact-match gate in `_shared/keys.js` refused it. The five doors
were put back on the previous version (commit 2d4a0a4) until this fix.

Fix: the gate also accepts every key listed in the Edge Function secret `PUBLIC_KEYS_EXTRA` (comma or space separated;
public keys only, never a secret or service key). Before redeploying the five doors on this code, the owner sets it
(Supabase, Edge Functions, Secrets) to the legacy anon key that the site and the Android widget send, plus the publishable
key if they like. When the legacy keys are switched off, take the old anon key out of it. Never log or paste it.

### Proving the five doors before visitors depend on them

1. Owner sets `PUBLIC_KEYS_EXTRA` (Supabase, Edge Functions, Secrets) to the legacy anon key clients send. Never paste it in chat.
2. Redeploy ONE door first: `registration-submit`, from the commit of this fix, with the JWT check off. Check its version.
3. Register on a test event (own email) from the live site with the OLD key still in the build: expect a 200 in the function log and the email. Then send a request with the new publishable key (the site after Step 5, or `curl -H "apikey: <publishable>"` run by the owner): also 200. A request with no key or a wrong key: 401.
4. Only then redeploy `registration-email`, `org-signup`, `seduh-claim`, `judge-door`, and repeat the app checks.
5. Back-out for any door: redeploy 2d4a0a4 for it (JWT check on again).
