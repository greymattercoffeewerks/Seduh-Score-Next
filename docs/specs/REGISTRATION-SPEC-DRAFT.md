# Competitor registration: spec and build plan (draft, 2026-12-08)

Owner-approved design: the "Competitor registration: proposed design" artifact (form, thank-you page, email, setup wizard,
organiser list). This file is the build plan. It is the repo's only registration spec; any older D-G16 spec is local-only.

## Owner decisions

- Each registration emails the participant a unique **reference number**. Organisers use it to collect fees themselves.
  **Seduh Score takes, holds and checks no payment.**
- Reference: random, `SS-XXXX-XXXX` (alphabet without 0 O 1 I L U), unique per event, organiser may set a 2 to 6 character prefix.
- Email through **Resend**. Owner says it is configured; not found in the repo or project memory (open: where the key and domain live).
- **One engine, a field list per event type.** BTC = team name + 4 competitors. Cup Taster, Throwdown = one person.
- Organiser setup wizard: who registers (anyone with the link, or invited only), place limit, closing date, fee rule.
- **Fee received** = a tick and a date, the organiser's own note. Fee rule: none, deadline (hours after registering), or open.
  Deadline passed and no tick = `lapsed`, not seeded onto the roster; a late tick reinstates. Open + no tick waits.
  Only a `ready` registration may be seeded. Status is derived, never stored.
- 18+ for every competitor; details go to the organiser only; nothing shared with third parties.

## Phases

1. **Pure logic (built, #642):** `core/registrationRef.js`, `core/registrationGate.js`, `core/registrationEngine.js`
   (+ `PERSON_SPEC`), `formats/btc/registrationSpec.js`, with unit tests.
2. **Database (built, migration `20261213100000`; not in the cloud yet):** tables `event_registrations` (+ members as jsonb or child table),
   `registration_settings` per event; tenant rules from CLAUDE.md (parent frozen, `app.is_org_member`, entries in
   pgTAP `040` and `041`); anonymous door `public.submit_registration` (SECURITY DEFINER, rate limited, honeypot, issues the
   reference, checks open/closed/full/18+); organiser RPCs: list, tick fee received (with date), withdraw, seed to roster
   (reuses `registerEntry`). `security-reviewer` and `schema-guardian` are hard gates.
3. **Email (built, `supabase/functions/registration-email`; not deployed yet):** Edge Function `registration-email` (service role + Resend), sends the confirmation with the reference, the fee
   note and the deadline; resend button for organisers. Sender domain and key as secrets, never in the repo.
4. **Screens:** organiser setup wizard and Registrations list; public `#/register/<org>/<event>` form and thank-you page.
   360px first. Petrol tokens.
5. **Release:** cloud migration push is manual (CLAUDE.md), then deploy the function, then a live test with a test event.

## Open

- Resend: sender `registrations@send.seduhscore.com`, key in the Edge Function secret `RESEND_API_KEY` (owner sets it; never in the repo or chat).
- **Decided (owner, 2026-12-08):** Cloudflare Turnstile on the public form, checked server-side by the `registration-submit` Edge Function before anything is written or emailed (secret `TURNSTILE_SECRET_KEY`; the page's site key is the build variable `VITE_TURNSTILE_SITE_KEY`). `submit_registration` is service-role only, so the check cannot be skipped.
- **Decided (owner, 2026-12-08):** an organiser tick box "Auto-release unpaid places after the deadline" (deadline fee rule only). Off (default): a lapsed registration keeps its place until the organiser withdraws it. On: it stops counting against the place limit and the same email may register again. A late fee tick still reinstates it, even if that takes the event over its limit (the organiser's call). Who may register if "invited only" (private link token, like the claim link).
- Whether a registration may be edited by the participant (proposed: no, ask the organiser).
