# The daily "what is waiting for you" phone notification

A Cloudflare Cron Trigger (00:00 UTC = 08:00 Brunei) runs `worker/waitingDigest.js`. It asks `public.waiting_digest()` for seven
counts and posts one line to [ntfy](https://ntfy.sh) when at least one is above zero. Numbers only, no names. Tapping it opens the
admin overview, which still needs Cloudflare Access and your authenticator code.

It does nothing until all of the steps below are done. Migration `20270105100000_waiting_digest` must be in the cloud first.

## Switching it on (owner)

1. Make two long random strings (PowerShell, run once for each):

   ```powershell
   -join ((48..57) + (65..90) + (97..122) | Get-Random -Count 40 | ForEach-Object {[char]$_})
   ```

   One is the **key**, the other the **topic** (16 to 64 letters, digits, `-` or `_`). The topic is the only address of your
   notification: anyone who knows it can read your messages and can also send you fake ones, so do not share it.

2. In the Supabase SQL editor, store the key's hash and switch it on (paste the key where shown):

   ```sql
   update app.waiting_digest_settings
      set key_hash = encode(sha256(convert_to('PASTE-THE-KEY', 'UTF8')), 'hex'), enabled = true;
   ```

3. In the repository folder, set the Worker secrets (each command asks for the value):

   ```powershell
   npx wrangler secret put WAITING_DIGEST_KEY
   ```

   ```powershell
   npx wrangler secret put NTFY_TOPIC
   ```

   `SUPABASE_URL` and `SUPABASE_ANON_KEY` are already Worker settings if Seduh ID Approve has been set up; if not, add them the same
   way.

4. Install the **ntfy** app on your phone (Google Play or F-Droid), choose "Subscribe to topic" and enter the topic. On an Honor
   phone, allow the app to run in the background (Settings, Battery, App launch: ntfy, "Manage manually", all three on), or the
   system may delay the message.

## Switching it off

`update app.waiting_digest_settings set enabled = false;` stops it at once. To change the key or topic, repeat steps 2 and 3.

## If nothing arrives

No message is normal when nothing is waiting. Otherwise check the Worker's logs in the Cloudflare dashboard: the handler answers
one of `not_configured`, `bad_topic`, `refused` (key or `enabled` wrong), `unreachable`, `nothing_waiting`, `ntfy_refused`,
`ntfy_unreachable` or `sent`.
