# "Email me my Seduh ID link": cloud steps and how it works

Owner steps only; nothing here has been applied to the cloud. Values never go in chat, a PR or a message.

**Two ways the email reaches a ticked registrant**

1. At publish, for people who already have a Seduh ID: the organiser's browser makes the event claim link and calls `claim-invite-send`. The email links to the event page (`/id/claim/#event/<token>`).
2. The sweep, for everyone else (first-time competitors): `claim-invite-sweep` runs every few minutes, finds ticked registrants whose Seduh ID now exists (after the results feed is reviewed), mints their own one-time 72 hour link and emails it. It never replaces a link that is already open (an organiser's link is respected) and marks a registrant sent only after Resend accepted the email.

**Cloud steps, in this order** (safe to stop after any step; until step 4 the sweep simply sends nothing)

1. Apply migrations `20270129100000`, `20270129110000`, `20270129120000` (compare with `list_migrations` first).
2. Deploy `seduh-event-claim`, `claim-invite-send`, `claim-invite-sweep` with `verify_jwt = false` (see `supabase/config.toml`).
3. `RESEND_API_KEY` is already set. Set `CLAIM_INVITE_CRON_SECRET` (a long random value) as an Edge Function secret.
4. Schedule it, the same way as `billing-reconcile` (docs/runbooks/billing.md): a pg_cron job every 10 minutes calling `net.http_post` on `/functions/v1/claim-invite-sweep` with the header `x-claim-cron` set to the secret (keep the secret in Vault, not in the job text).

**Known limits.** A first-timer is emailed within about ten minutes of their Seduh ID being created, and not before the results are at least ten minutes old. BTC is not offered at all (no tick box, no invites): BTC results are not in the Seduh ID record yet, so a team member could never find their name. Revisit when BTC joins the feed. A person who ticked but is not named in a podium-only publish is not listed on the event page, and the sweep still emails them their own link once their ID exists. If a run dies between minting a link and emailing it, that person is skipped until the link expires (72 hours), then re-minted.

**What keeps this safe.** The sweep emails a link, it grants nothing: the person still passes the claim step (`claim_seduh_id`). A registration's email is typed by the registrant and the phone is not verified, so the defence is the claim step's `email_edited` review, which sends such a claim to Admin approval instead of completing it. That depends on `app.seduh_claim_settings.review_mode = 'on'` (owner SQL; never turn it off in the cloud) and on every roster-seeding path leaving the person's `email_edited_at` stamped. A stranger who registers with someone else's phone can still occupy that person's one pending claim slot until Admin rejects it (squatting); Admin sees it in the claims queue. If an email went out but the database lost the "sent" mark, one extra email follows after 72 hours.

**Not yet tested with real sending.** Every test fakes Resend. Before telling organisers about the tick box, send one real email of each kind to an address you control: (1) publish a test-run real event (not a test event) whose registration you ticked, with a Seduh ID already linked, and check the event-link email; (2) wait for the sweep and check the personal-link email. Check both arrive, the buttons open the claim page, and a claim ends in Admin approval or the claim code step as expected. Watch the function logs (counts and codes only) for `claim_sweep_send_failed`.
