# src/core/ — shared, format-agnostic modules

Root non-negotiables apply here unconditionally, especially the module boundary: nothing
in this directory may import from `src/formats/`, and nothing here should encode
Cup-Taster-specific (or any other format's) assumptions. See
[the repo root CLAUDE.md](../../CLAUDE.md) for the full non-negotiables list and the
delegation table — this file only adds core-specific history and conventions.

## Module history

Done: partition, ranking, advancement, countdown, timeclamp, entitlements (Phase 2);
registry, supabaseClient (T3.1); db, outbox (T3.2); syncState (T3.3); events,
registry.registerEntry (T4.1); dom, errors (T4.3), duration (T4.4) — all three extracted
from a cup-taster screen file on their 2nd verbatim use; export (T4.8 — table spec → CSV;
PDF is the browser's own Print → Save as PDF, not a generated file, deliberately no new
dependency).

`registry` gained `findEntryForPerson`/`setEntryWithdrawn` and `registerEntry` became
idempotent + race-recovering, `dom` gained `labeledField` (extracted from
`setupScreen.js` on its 2nd verbatim use), `errors` gained `UNIQUE_VIOLATION` (hoisted
from `formats/cup-taster/setup.js` so `core/registry.js` could reuse the same
race-recovery shape) — all 2026-08-27, the roster-registration screen's follow-up.

`registry` gained `listPeopleByIds` (chunked by 100) and `updateRosterEntry` (T-HARDEN.roster-edit, 2026-10-07) — the latter calls the format-agnostic `update_roster_entry` RPC (migration `20261007100000`); any format's roster screen can reuse both unedited.

`publish` (T5.1, 2026-08-27) — originally held the generic `publish_session` write
path; its superseded write helpers were removed on 2026-10-11 once both formats used
`publishIntent.js`. It now keeps only the format-agnostic active-session lookup.

`viewer-shell` (T5.2, 2026-08-28) — `mountViewerShell()` watches `live_sessions` per-org
via Supabase Realtime, the project's first realtime usage; renders every holding state
itself, mounts a caller-supplied `renderBody` only once real content exists, same
inversion-of-control shape as `outbox.js`'s handler map; also the first CSS file living
in `core/` rather than a format directory. Gained a `renderBody` cleanup-lifecycle
contract, T5.3 — an optional returned function, called before every re-render's
`body.replaceChildren()` and again on `unmount()`, so a ticking display (`viewerBody.js`'s
live countdown) never outlives the DOM node it mutates. Gained `hasEvent` and
`raceTimeout()`, 2026-08-28 follow-up — distinguishes the `noEvent` holding card from the
renamed `notStarted` one, formerly both collapsed into a single `empty` phase since this
module never read events, only `live_sessions`. `viewer-shell` now has two real consumers
(the projector and phone surfaces, mounted through `src/liveSurfaces.js` since T-BTC.live-routing, 2026-10-09 — see
[src/formats/cup-taster/CLAUDE.md](../formats/cup-taster/CLAUDE.md)) but its own preview
harness's `renderBody` stays a stub, deliberately — that harness proves the shell alone,
not the real content.

`events` gained `findLatestEventForOrg` in that same 2026-08-28 follow-up —
existence-only; `resolve_stage` now writes `events.status` to `concluded` when a terminal
stage resolves, but it remains unsuitable as a "started" signal.
`renderChrome()`'s identity name is a real `<h1>`, not a `<span>`, 2026-08-28
heading-hierarchy follow-up — a visually-hidden equivalent `<h1>` covers
`showChrome:false` (the projector), which has no chrome band to host a visible one in;
both reference one `APP_NAME` constant.

`outbox` gained `buildRpcHandler(client, type)`, 2026-08-29, closing the cross-module
handler-map composition gap surfaced by the T4.3/T4.4 outbox-wiring review. It is pure
RPC-wrapping mechanics (deduplicating near-identical blocks formerly hand-rolled in
write modules), format-agnostic by design, so it lives here rather than in a format; see
[src/formats/cup-taster/CLAUDE.md](../formats/cup-taster/CLAUDE.md)'s `outboxHandlers.js`
entry for the actual composition point.

`timeout` (2026-08-29 follow-up) — `raceTimeout(promise, ms)` + `DEFAULT_LOAD_TIMEOUT_MS`,
extracted from `viewer-shell.js`'s own private identical implementation on its 2nd
verbatim use, closing the `setupScreen.js`/`rosterScreen.js` hung-initial-load gap;
`viewer-shell.js` now imports it instead of keeping its own copy.

`router` (2026-08-30 app-wiring pass) — hand-rolled, hash-based
(`createRouter`/`matchRoute`); no opinion about screens/chrome/format (`route.outlet` and
`onNavigate` are its only two extension points), client resolved once and threaded into
every mount as the single chokepoint every screen gets it through; own `resolveSeq`
staleness guard (mirrors `viewer-shell.js`'s `requestSeq`) protects its own `current`
bookkeeping only. Also does the navigation focus-move (moves focus to the new screen's
own heading, but only if nothing inside that screen's own mount already claimed focus
itself — found missing in `ui-accessibility-reviewer`'s own pass). Gained an
`AbortController`/`signal` mechanism, 2026-09-04 — `resolve()` aborts the PREVIOUS
navigation's controller the instant a newer one starts (not once the stale mount's own
promise settles), threading `signal` into every `route.mount()` call — closes the real
gap `resolveSeq` alone couldn't: a discarded-but-still-in-flight screen's own DOM writes
landing after a newer screen already mounted. Every screen this app ships now checks
`signal?.aborted` before writing to its outlet; see
[src/formats/cup-taster/CLAUDE.md](../formats/cup-taster/CLAUDE.md) for the full
four-reviewer account of closing this across `main.js` and all 13 screens (plus
`viewer-shell.js`, brought in mid-task once review found its own local `mounted` flag
didn't actually cover this case either).

`appShell` (same pass) — `mountAppShell()`: persistent organiser header (app name — a
`<p>`, not an `<h1>`, since every routed screen already owns the page's real `<h1>`; a
different tradeoff than `viewer-shell.js`'s own `renderChrome()`, which IS a real `<h1>`
since nothing else on that audience-facing surface competes with it), an event-name
breadcrumb cached by event id with its own staleness guard, nav links, and a `<main>`
content outlet; the second CSS file living in `core/` rather than a format directory,
after `viewer-shell.css`. Gained a reactive "signed in as {email}" + Sign out control,
2026-08-30 (temporary login screen pass) — subscribed via `client.auth.onAuthStateChange`
rather than a one-time fetch, since the shell mounts once per app lifetime but a sign-in
can happen well after that (the login screen mounts inside THIS shell's own outlet);
unsubscribes in the shell's own `unmount()`. Its breadcrumb fetch (`setNav` ->
`findEvent`) is deliberately NOT gated by `main.js`'s `requireAuth` — RLS, not this UI
gate, is what actually protects that read (found in security review; documented with a
comment at the call site rather than restructured).

`eventBar` (2026-11-17, console UI fixes) — `renderEventBar()`: a breadcrumb ("Events / <event name> / <this screen>",
the leaf unlinked) and the event's section links (`aria-current="page"` on the current one). Pure DOM, format-agnostic:
it is handed plain data and never names a format or a route. `appShell` mounts it between the header and the screen
via `setNav({eventBar})`. Which sections an event has, and which one a route is, is the composition root's call in
`src/eventSections.js` (beside `main.js`; the one place that knows both the routes and the formats). A same-event
`setNav` that lands before the event fetch resolves repaints from `latestEventBar`, never a stale copy. The header's
event name stays plain text, so the breadcrumb is the one link to the event home.

`config` (same pass) — originally `getDefaultOrgId()`, which read `VITE_DEFAULT_ORG_ID` and threw if
unset. Since T-TEN.C2 (2026-10-11) the organiser console takes its organisation from the signed-in person's
memberships (`orgContext`), and `config` only offers `getLegacyAudienceOrgId()`: the one organisation the
anonymous `/live/*` routes still show until T-TEN.D1. It never throws; unset means those routes show an
"out of date" card and the app still boots.

`eventsScreen` (same pass) — events list/create; lives in `core/`, not
`formats/cup-taster/`, since `core/events.js` already treats `format` as caller-supplied
input (`defaultFormat` is a prop, `main.js` is the one file allowed to pass `'cup_taster'`
in) — the "This is test data" checkbox defaults unchecked (D9), the one place in the app
that actually SETS `is_test` rather than just displaying it. `events.js` gained
`listEventsForOrg(orgId, client)`.

`loginScreen` (2026-08-30, temporary login screen pass) — `mountLoginScreen()`: a plain
sign-in form against `auth.signInWithPassword`, explicitly scoped as temporary ahead of
D14's real access control. No sign-up, no password reset, no tier/role gating. Gated in
front of every organiser route by a `requireAuth()` wrapper confined to `main.js` itself
(NOT added to `router.js`, which stays reusable unedited by a future format) —
`#/live/projector` and `#/live/phone` stay unwrapped, since the audience never
authenticates. Both `requireAuth`'s `getSession()` call and `loginScreen`'s own
`signInWithPassword` call race against `core/timeout.js`'s `raceTimeout`/
`DEFAULT_LOAD_TIMEOUT_MS` (found missing in review — without it, a hung connection left
the whole app, or the login form itself, stuck forever with no feedback).

`loginScreen` gained a Show/Hide password toggle (in place, no re-render), submit-time reading of the form (iOS autofill), a one-time retry without surrounding whitespace after an `invalid_credentials` rejection, and clearer wrong-password text (T-HARDEN.login-hardening, 2026-10-07) — see CHANGELOG.md for the account and the unconfirmed root cause.

`team`, `teamScreen`, `setPasswordScreen` (T-HARDEN.team-accounts, 2026-10-08) — owner-managed team logins: `team.js` wraps `team_can_manage`/`team_list_members`/`team_remove_member` and the `team-accounts` Edge Function (create/reset a login with a one-time password); T-HARDEN.team-restore (same day) added `listRemovedTeamMembers`/`restoreTeamMember` (`team_list_removed_members` and the Edge Function's `restore` action; the database keeps a marker per org of who its owner removed, written only by `team_remove_member`, and only a person with a marker for that org and in no org can be restored) and the Team screen's "Removed members" section; `teamScreen.js` is the owner's `#/team` screen; `setPasswordScreen.js` is the gate in front of every console route for anyone signed in with a one-time password (`user_metadata.must_change_password`, checked by `sessionGate.js`'s `mustChangePassword` and enforced in `main.js`'s `requireAuth` — a prompt, not a lock). Authority lives in SQL (migration `20261007120000`), not here. `dom.js` gained `passwordToggle` (Show/Hide, extracted on its second use). `main.js` gained the `/team` route and a Team nav link for owners, asked of the database on every auth event (deliberately not awaited inside `onAuthStateChange`, where supabase-js holds its auth lock). See CHANGELOG.md.

`passwordForm`, `passwordChange`, `passwordRecovery`, `forgotPasswordScreen`, `recoveryScreen`, `changePasswordScreen` (D-PW1, 2026-10-23; `Handoffs and Specs/PASSWORD-RECOVERY-SPEC.md`, local only) - self-service password recovery and change for the ORGANISER console only (the admin console's recovery is D-PW3, not built; `/admin/`'s client keeps `detectSessionInUrl: false`). `passwordForm.js` is the form, its checks (`validateNewPassword`, `describePasswordError(error, { context })`) and the screen skeleton (`mountPasswordFormScreen`: heading focus, double-submit guard, Show/Hide, worded timeout/network failure) that `setPasswordScreen.js` (the one-time-password gate; still re-exports the old names), `recoveryScreen.js` and `changePasswordScreen.js` are thin configurations of. `passwordChange.js` is the one save: `updateUser({ password, data: { must_change_password: false } })`, then `signOut({ scope: 'others' })` (D-PW6; a failed sign-out is reported as `othersSignedOut: false`, not as a failed save), plus `passwordChangeBlockedByAuthenticator` (aal1 session on a login with a verified factor: Supabase would refuse with `insufficient_aal`, so the screens say so BEFORE showing a form; no MFA step is built here). `passwordRecovery.js` has three jobs: `requestPasswordReset` (the answer never depends on whether the address has an account: only no-answer outcomes and the per-connection `over_request_rate_limit` differ, because the per-address limit and a mail-server 5xx only ever happen for a real account; a minimum answer time keeps this form from being the quicker oracle), `readRecoveryArrival`/`takeRecoveryArrival` (the email carries a token hash in the fragment, also used for routing: `main.js`'s `mountApp` takes the arrival and strips it with `replaceState` BEFORE the Supabase client is built and BEFORE the router starts, and again on a later `hashchange`), and `createRecoveryFlow` (one arrival's state, held outside the screen because the router rebuilds screens: confirm / verifying / ready / invalid / mfa / busy / unreachable / done / closed. Only a button press starts `verifyOtp` with type `recovery`, or `setSession` for a legacy implicit link). `requireAuth` shows `recoveryScreen` instead of the console while the flow is open. Routes: `#/forgot-password` (NOT behind the sign-in gate) and `#/account/password` (behind it); the sign-in screen links to the first, the header's account area (`appShell.js`, `.app-shell-auth-link`) to the second. A new screen that ends in a new password uses `mountPasswordFormScreen`, not its own form.

`brandLockup` (T-HARDEN.brand-lockup, 2026-10-08) in `dom.js` — the mark and the wordmark as ONE shared lockup, styled only in `src/ui/tokens/brand.css` (display face, bold, wide-tracked; the mark stands on the wordmark baseline; em sizing via `--brand-lockup-size`). The console header (`appShell`), the phone/projector chrome (`viewer-shell`), the public header and the landing nav all build it; a surface wraps it (home link, `<h1>`) and sets the size, never restyles it. Before this the console set the wordmark in Hanken Grotesk and the public pages in Chakra Petch, with the mark hanging 1-4px low on both. See CHANGELOG.md.

The sync status in the header (T-HARDEN.header-sync-chip, 2026-10-08) is a short **one-line chip** (`.app-shell-sync-chip`: "Synced", "Not synced (3)", "Sync failing (3)", "2 writes lost"), so the sticky header's height never depends on the status; it used to be a reserved full-width row that kept the header two rows tall. The full sentence is the persistent `role=status` node (`.app-shell-sync`), clipped away until a problem chip (a button) is tapped, then an overlay panel that takes no layout space. Keep chip labels short and single-line, never let a status variant change what sets the chip's height, and never put the chip or the panel back in flow — `appShell.test.js` guards the stylesheet. Pending vs stuck must differ in words, not just colour. See CHANGELOG.md.

`stageSurface`, `stageDisplay`, `stageBody`, `stageBand`, `screenDirector`, `pageRotator`, `progressRing`, `countdownDisplay` (T-HARDEN.projector-redesign, 2026-10-08) — the reusable parts of a venue display, all format-agnostic and token-only: `stageSurface.js` (+ `.css`) mounts a body as a full-screen audience surface (`mountStageSurface(root, { body, surfaceClass, orgId, client, signal })`: the dark `stage` mode, a chrome-less `viewer-shell`, teardown; the format's own class goes in `surfaceClass`); `stageDisplay.js` is the frame (a permanent band from `stageBand.js`, one screen from the caller's `selectScreen(payload)`, a footer; `renderScreenFrame()` gives each screen its main area and footer slots) and `stageBody.js` binds it to `viewer-shell`'s `renderBody`/`hasContent` (one display kept across payloads, re-attached to the shell's body each time); `screenDirector.js` decides when to change screen (minimum dwell per screen, `urgent` screens cut in, coalesces to the latest request, updates the same screen in place, `onShown` reports what is actually on show so the band follows it); `pageRotator.js` has `paginate` (keeps a tie together), `pageRange` and the rotator; `progressRing.js` is the page-change ring (wall-clock driven, stepped under reduced motion); `countdownDisplay.js` + `countdownDisplay.css` are the live countdown moved out of Cup Taster's `viewerBody` (its urgent outline lives here so a second format cannot lose it). Sizes come from `--stage-unit` (1% of the screen height, `dvh` where available) for the band and footer and `--stage-fit` (1% of the screen AREA's height, a size container) for what a format puts in the area — a format's screens must use `--stage-fit`, not `vh`, or a banner/odd aspect crops them. A second format's projector is its own `selectScreen`, band and screens on these; nothing here is edited. `dom.js` lost `fitToScreen`. See CHANGELOG.md.

`brandColor` (BR-D1, 2026-10-17; `Handoffs and Specs/BRANDING-SPEC.md` 4.4, local only) — the ONE place an organiser's brand accent colour is decided (applied by `brandSlot`, BR-D2). `brandCssVariables(hex, surface)` takes an untrusted hex and a surface (`'stage'` or `'paper'`) and returns exactly three CSS properties an audience screen may override (`--color-accent`, `--color-accent-hover`, `--color-accent-contrast`), or null for "show it unbranded"; `deriveBrandColors` returns the fuller answer (what was requested, whether it moved, the ratios) for the Branding screen's preview, and a screen never applies that object directly. Pure (no DOM, imports, clock or randomness); it costs about a millisecond a call, so a caller that asks repeatedly keeps the answer per (hex, surface). The guarantee is made at render time, not by what is stored: the accent reaches 4.5:1 against EVERY surface of that mode (the canvas, the card and the sunken band), its text reaches 4.5:1, and the hover state is readable and visibly different; a colour that fails moves the smallest amount (to within 8-bit rounding) in OKLCH (lighter on stage, darker on paper, hue kept) and is measured on the real 8-bit colour returned. Because only those three properties can come out, a brand cannot reach the TEST colour or any status colour (D9). **Stricter than BRANDING-SPEC 4.4**, which sketches 4.5:1 against the mode's canvas only: paper's canvas is not white and an accent also sits on the card and the sunken band (#767676 passes on white, yet the engine returns #545454 on paper). `SURFACES` is frozen and copies the surface tokens from `colors.css`; `brandColor.test.js` fails if they drift. Cost to know: a dark brand colour turns pastel on the stage and a light one turns dark on paper, because one colour has to read as text and line on every surface.

`poweredBy`, `brandSlot` (BR-D2, 2026-10-17; `Handoffs and Specs/BRANDING-SPEC.md` 3, 4.5, local only) — the audience-facing half of branding (fed by `brandDoor`, BR-E1, below). `poweredBy.js` is the ONE place the "Powered by Seduh Score" credit is built and decided (`shouldShowPoweredBy()` returns true, with no argument or setting; a later removal for one organisation, done only on request, would change that one function). `brandSlot.js` turns an untrusted brand (`{ displayName, logoUrl, logoAlt, accentHex }`) into something safe to draw: `normaliseBrand` (name as clean one-line text of at most 60 characters, a logo only if it is a plain `https` address, an accent only if a strict `#rrggbb`; null when there is no name or logo), `renderBrandIdentity` (logo plus name, a failed logo removes itself), `applyBrandColors` (sets exactly the three `brandColor` accent properties and `data-brand` on a root, or clears them). Wired into all three surfaces through the same API: `renderStageBand({ brand })` / `createStageDisplay({ brand })` / `createStageBody({ brand })` (the band shows the brand on the left and the credit after the Live marker; the credit shows even when the format published no band words), `mountViewerShell({ brand })` for the phone (the brand inside the existing `<h1>`, which keeps exactly two chrome children, plus a footer holding the credit; inert on the projector shell), and `mountSplashScreen({ brand })` (brand in place of the mark and wordmark, the credit in its own host at the TOP, outside the pill that a test event hides). Each has `setBrand(brand)`, which mutates in place (never replaces the heading), and clearing it restores the ordinary screen byte for byte. **Unbranded output is unchanged**: the splash pill still says "Powered by Seduh Score" / "Live — Powered by Seduh Score" itself, and drops those words only when the credit has its own element. The credit's own mark is pinned to the credit's text colour (`brandSlot.css`), because the mark is accent-coloured elsewhere and the accent is what a brand overrides. A logo address ending in `.svg`, `.gif` or `.html` is refused (BRANDING-SPEC D-BR6, defence in depth beside the upload path); the name has `dir="auto"` so a right-to-left name is cut at its end; the splash's brand node is `aria-live="off"` inside the polite content region, so a late brand is not announced. The band passes `lockupFallback: false` to `renderBrandIdentity` (its credit already carries the one Seduh Score lockup), the other surfaces keep the default (a logo-only brand whose logo fails falls back to the lockup). The projector's shell (`showChrome: false`) draws the same band (`renderStageBand({ live: false, brand })`) above its own holding cards (connecting, no event, not published yet, connection lost) and removes it the moment a display is live, whose band then carries the brand and credit, so a branded venue screen is never without the credit and never has two. `brandAttribution.test.js` is the contract: every surface, every state and every kind of brand gets exactly one visible credit, and `brandSlot.css` is guarded against any rule that hides, fades or shrinks it. `brandSlot.preview.html` shows all three at once.

`brandDoor` (BR-E1, 2026-10-18; `Handoffs and Specs/BRANDING-SPEC.md` 4.3, local only) — how an audience screen gets the organiser's brand to the BR-D2 surfaces. `askBrandDoor(client, { orgId, eventId })` asks the one narrow database door `public_event_branding(p_org_id, p_event_id)` (it does NOT exist in any database yet: BR-B1) and answers `brand | none | absent | invalid | error`, never throwing; it always sends both arguments, the event null when there is none, so "no such function" is never the answer to a call merely shaped differently from the declaration (the migration must declare `p_event_id` either way). Row fields are `display_name`, `accent_hex`, `logo_url`, `logo_alt`; the answer goes through `normaliseBrand` like every brand. `createBrandSource({ client, orgId, onBrand })` is what a surface runs beside itself: asked after mount and never awaited (**branding never blocks or delays a screen**), one question at a time, asked again when the event changes (`setEventId`) and every 10 minutes, and `onBrand(brand | null)` is called only when the brand really changed. Every failure leaves the screen as it is, and only the door saying "none" takes a brand away (a dropped connection, a missing door, a logo that will not load never do; a logo that will not load shows the name and colour without it, and is tried again). A missing door is quiet and retried on the slow timer, so a screen opened before the migration was pushed finds it later. An answer about an event that is no longer current is dropped. `viewer-shell` and `mountStageSurface` take `onEventChange(eventId)`, `splashScreen` takes `onEvent(event)`, and `formatBody` has `setBrand(brand)` and hands every factory `{ brand }`, which is how a display rebuilt for the next event starts branded: **a new projector body factory must pass its options through to `createStageBody`** (`liveSurfaces.js`'s `PROJECTOR_BODIES`; `brandWiring.test.js` checks it). The composition is `src/liveSurfaces.js` (`mountProjector`, `mountPhone`, and `mountSplash`, which `main.js` mounts for the splash). Not built: the banners (the splash's full-bleed banner and the projector's idle banner screen) and the logo on the printed results sheet.

`momentPlayer`, `rankMovement`, `rankMovementRows`, `stageReveal`, `ordinal`, `mountFooterRing` (T-HARDEN.projector-moments, 2026-10-09) — the "what just happened" half of a venue display, format-agnostic: `momentPlayer.js` plays short moment screens found by a caller's `detectMoments(previous, next)` (a display is sent snapshots, never events, so news is a comparison; `createStageDisplay`/`createStageBody` take it as an optional `detectMoments` and `maxQueuedMoments`) — the first snapshot is only a baseline, a moment pre-empts a held screen and is mounted fresh each play, an `urgent` screen drops the queue (and a snapshot that already shows one is not mined for moments), only the newest `maxQueued` (4) wait, a moment that throws or a detector that throws is skipped and logged and never leaves the display blank; `rankMovement.js` compares two ranked lists by caller-supplied key and position (`entered`/`up`/`down`/`same`; `isRanked` keeps entrants who have not competed out of it; null when two ranked rows share a key) and has `sharedPositions`; `rankMovementRows.js` + `stageMoments.css` draw the rows (New, Up 2, Down 1, Holds, "(tied)", "+N more") in words, with the one-time rise-in, which `stageReveal.js` switches off after the last item so the display's per-payload re-attach cannot replay it; `ordinal.js` is `ordinalLabel` moved out of Cup Taster's `reportScreen`; `mountFooterRing(frame, ms)` in `stageDisplay.js` is the countdown ring in a screen's footer. A second format's projector passes its own detector and screens; nothing here is edited. See CHANGELOG.md.

`formatBody` (T-BTC.live-routing, 2026-10-09) — `createFormatBody({ [format]: () => body })`: one audience surface for whichever format the active `live_sessions` row has. `viewer-shell.js` now tells `hasContent(payload, { format })` and `renderBody(container, payload, { isTest, format })` the row's `format`; `formatBody` builds that format's body lazily, keeps ONE alive, destroys the previous one when the format changes (so a display's timers never run behind another format's screens), and treats a format with no body as having no content (the shell shows "Event not published yet", never another format's screens fed this payload). A factory or `destroy()` that throws is logged, not allowed to wedge the shell; `destroy()` is final (a late realtime event after a failed mount builds nothing). Format slugs are matched with `Object.hasOwn`, so `toString`/`constructor` are not formats. It never names a format; `src/liveSurfaces.js` (outside core, beside `main.js`) is the composition file that registers each format's projector and phone body. `stageSurface.js`'s `surfaceClass` is now unused by production (no format-named class on the shared root).

`publishIntent` (T-BTC.live-publish, 2026-10-09) — `publishIntentHandler(client, buildPayload)`, `enqueuePublishIntent(type, intent)` and `submitPublishIntent(type, intent, handlers)`: the publish-from-an-intent machinery extracted from Cup Taster's `liveSession.js` when BTC became its second user, and now the way every live payload is published. The original direct-payload write helpers were removed from `publish.js` on 2026-10-11; its active-session lookup remains. A format enqueues a small intent (`{ orgId, eventId, format, isTest, ...}`) FIRST, so an offline device still queues it; the format's own `buildPayload(intent)` runs at flush time from fresh state (return `null` for "nothing left to publish"); a snapshot clock taken before the reads is sent as `p_snapshot_at` (publish_session's staleness guard); a failed read is classified (a network drop, an expired session (42501) or a transient SQLSTATE is retried; a missing row, a malformed id or a bug is permanent); a deleted TEST event (PGRST116 on an `isTest` intent) is a no-op while a real event's is reported; the RPC goes through `buildRpcHandler`, with a fresh operation id per attempt. `isTest` is required and boolean (D9). A caller that needs the intent durable before a flush it does not control uses `enqueuePublishIntent` alone. It never names a format.

`stageVocabulary`, `stagePageLoop` (T-BTC.venue-vocabulary, 2026-10-09) — the rest of a venue display's shared vocabulary, extracted from Cup Taster's projector screens when BTC became the second format to need it (a pure refactor, verified markup-for-markup and layout-for-layout): `stageVocabulary.js` (+ `.css`, classes `stage-*`) is `stageKicker`, `stageTitle`, `stageSupport`, the standings page (`renderStandingsHead`, `standingsRangeText`, `renderStandingsTable` taking rows of `{ position, name, suffix, cells }` and columns of `{ className, width }`) and `renderChampion`; `stagePageLoop.js` is `createStagePageLoop(frame, { dwellMs })`, whose `show(pages, { footerFor, onPage })` paints a page's content, its footer label and the ring, rotates by `core/pageRotator.js` (drawing the ring through `mountFooterRing`) and restarts from the first page when shown new ones. All their text is set as text, never markup (a cell may be a node array), a value column's width is set on the cell by the format, `show([])` empties the frame, and neither names a format. Link `stageVocabulary.css` before a format's own screen CSS (a format rule may refine a shared one).

`rankImpact` (T-BTC.projector-screens, 2026-10-09) — the rank-impact logic extracted from Cup Taster's projector moments when BTC became the second user, format-agnostic (it knows rows, keys and positions, never what is ranked): `rankImpactRows(previous, next, { keyOf, positionOf, labelOf, isRanked, topPlace = 5, maxRows = 8 })` gives the rows ranked at `topPlace` or better (ties kept, capped, `more` counting the rest, `moved` saying whether any row changed place; null when two ranked rows share a key); `leadMovement(...)` gives the ranked leaders and whether the lead is the same as before (`{ kind: 'sole' | 'shared', label(s), count, unchanged, namedTogether }`, two names strung together only up to `maxNamesChars`, 40); `topMover(rows, 'up' | 'entered')` picks the biggest climb or the highest newcomer deterministically. The format supplies the words ("takes the lead", "share the lead", "climb to"). `stageMoments.css` gained `.stage-title.stage-move-title` (a two-line headline clamp for the rank screen, two classes so it beats `.stage-title` whatever the load order).

**Rank motion and board placeholder (Petrol V2 P3, 2026-11-08)** — `rankMotion.js` (+ `.css`) is the one format-agnostic FLIP slide and score tick for standings lists: a format marks each row `data-rank-key` and each changed cell `data-rank-value`, then redraws through `withRankMotion(container, redraw)`. It is wired once in `viewer-shell` (every phone body) and `stagePageLoop` (every projector standings page); reduced motion makes it instant, and a duplicated or hidden row is left alone. `skeletonBoard.js` is the hollow, dashed, never-animated, aria-hidden placeholder shown only while connecting, so a slow venue connection does not jump when the real board lands; it draws no names or numbers. Neither module may learn what is ranked.

**Shared projector motion (count-up and champion reveal)** — `countUp.js` counts the first number of a changed standings cell up to its new value ("12 pts" keeps "pts"; "6/8" counts the 6; times and decimals tick) (opt-in `data-rank-value="count"`, set by `renderStandingsTable` on every non-position cell); the real text is in the DOM throughout and the overlay is `aria-hidden` with a fail-safe timer, so a score is never delayed or hidden. Everything that reads a cell's value goes through `cellText` (never raw `textContent`, which would include a running overlay and show "7 pts6 pts"), and a cell has one overlay. A display is rebuilt screen by screen (a result moment, then the table again), so `stageDisplay` keeps a `rankMemory` Map in its context and `stagePageLoop` passes it to `withRankMotion(..., { memory })`: a table mounted fresh counts from the last numbers the room saw. `stageChampionReveal.js` (`revealChampion(main)`) staggers the champion label/name/score/podium in once, called right after a champion screen mounts (`createChampionScreen`, and Cup Taster's and BTC's own champion screens); it sets no timers, because the champion screens are pinned to have none. A new projector screen with standings or a champion gets both by using `renderStandingsTable` and calling `revealChampion`, never its own keyframes. Guess the Bean keeps its own celebration (named exception in `DESIGN.md`).

**TEST banner stays in view (T-BTC.phone-view, 2026-10-10)** — `viewer-shell.css` makes `.viewer-banner-host:not(:empty)` sticky at the top (D9: a long phone page scrolls, and a banner that scrolls away leaves nothing saying the data is not real). A real event has no banner, so nothing is reserved; the projector does not scroll. A stylesheet guard in `viewer-shell.test.js` pins it.

**Display lifecycle (T-BTC.display-lifecycle, 2026-10-09)** — a display belongs to ONE event's session. `viewer-shell` tells `hasContent` and `renderBody` the live row's `eventId` as well as its `format`, and calls its optional `onNoContent(phase)` (idempotently; a throwing callback is logged) when it paints "no live session" (`noEvent`, `notStarted`; not `connecting`, not a lost connection, not `pending`). `formatBody` keys its one live body on format AND event id, so moving to another event, with or without a gap, destroys the old body and builds a fresh one, and `release()` destroys it when the session goes away (not final; `destroy()` is). `stageBody` builds its display on first use and has its own `release()`, so a body used without `formatBody` honours the same contract. `mountStageSurface` and `mountPhone` call `body.release` from `onNoContent`. The point is that a display compares each payload with the previous one to find what just happened, and that must never cross two events.

**The side menu (2026-11-27, 4.31.0)** — `appShell`'s header is a left rail from 1024px (`INLINE_NAV_QUERY`, kept equal to the `min-width: 1024px` block at the end of `appShell.css`) and a top bar with a left drawer below it (a `.app-shell-scrim` node closes it). The panel scrolls inside itself; the header never has `overflow` set, so the notice overlays are not clipped. Never let the drawer or any menu part be wider than the viewport (no sideways scroll at 360px). See CHANGELOG.md.

**Wordmark home link (2026-09-16)** — the header mark and name are now one root-relative
`/` link with the accessible name “Seduh Score home.” The organiser app is served from
`/app/`, so this keeps an explicit exit route available even at sign-in; do not split the
icon and name into separate destinations or leave either as a non-interactive faux brand.

**Cut line, sign-off sheet and positions (Organiser UX S4, 2026-11-11)** — `cutLine.js` draws "the cut" for any ranked list: `describeCut({ ranked, qualifyCount, isLevel, isSettled })` is the pure wording (who is through, which level groups cross the line, whether a group is settled), `levelWords` says a level group in words, and `renderCutLine` is the DOM table with a line after place N, a rail slot for the cards beside it, and collapsible rows below the line. It never sorts or ranks: it draws the order it is handed, and says level and crossing in words, not colour alone. `signOffSheet.js` (`buildSignOff`, `renderSignOffSheet`) is a print-designed A4 page for any format's sign-off: title, status band, rows, notes of settled ties, a not-going-through list, signatories and generated-at. It decides nothing, and a `draft` status prints "NOT FINAL". Its CSS is one commented block at the end of `components.css` (`.ok-signoff*`, `@media print`). `ranking.positionsInOrder(items, isSame)` is the numbering half of `rank()` with no sort, for a caller that already has an order; a format must not copy `rank()`'s numbering instead.

`countryPages`, `countryRecord`, `countryChip`, `qrBlock`, `storyCard` (T-CTY.3 to T-CTY.5, 2026-11-13) — the format-agnostic parts of the Seduh ID country pages (the pages are in `src/marketing/`; see its CLAUDE.md). `countryPages.js` holds the ONE switch `COUNTRY_PAGES_PUBLIC` (false: the pages are for the Board only, spec CP4), the paths and `parseCountryPath`; `countryRecord.js` reads and rebuilds the two anonymous doors; `countryChip.js` is a flag-and-code link that returns null while the switch is off (a caller never tests the switch itself); `qrBlock.js` is a QR code with its address as text; `storyCard.js` draws a 1080 x 1920 share-to-story picture from a spec (`drawStoryCard` takes any 2D context) and shares or saves it, free of anything about countries or formats, so Layer 2 person pages reuse it. `splashScreen` gained an optional `extra(event)` hook (`liveSurfaces.js` decides what it shows, so core never names a format).

**Organiser home (`#/events`, 2026-11-17, v4.17.0 planned)** — the events landing page is three pure-plus-DOM modules and one door. `eventHome.js` is pure (`buildHome`, `findLiveEvent`, `findNextEvent`, `filterByFormat`, `countsLine`, `rowTags`, `collectAttention`); `eventsScreen.js` renders the list and the format filter; `newEventScreen.js` (`#/events/new`) takes its format options from the caller and imports no format. The per-event state line is format wording, so it is built in `src/organiserHome.js` (`describeEventForHome`, which holds BTC's readiness rule through `MIN_JUDGES` from `formats/btc/runSheet.js`) and passed down; core only shows the raw counts from `listEventSummaries` (`events.js`, the `org_event_summaries` door, migration `20261124100000`). A new format adds its facts to that door and its wording to `organiserHome.js`, not to `core/`.

**Projector kit: adding a projector to a format (Throwdown, 2026-11-21).** The venue-display engine is core; a format
writes only its words. Pieces: `stageMatchCard.js` (+ `.css`, `stage-side*`, `stage-vs*`, `stage-chip*`: `renderSide` and
`renderVs`, the two-sided VS card, moved out of BTC's screens), `stageLoopScreen.js` (`createLoopScreen({ key, pagesFor,
signatureOf, dwellMs, footerFor })`: a screen for `screenDirector` that builds pages, shows each `dwellMs` with the footer
and the ring, and rebuilds ONLY when `signatureOf(payload)` changes, so a republish never restarts the loop),
`stageNewResults.js` (`detectNewResults(previous, next, { listOf, keyOf, orderBy })`: results in `next` not in
`previous`, oldest first, nothing without a previous snapshot), `stageChampionScreen.js` (`createChampionScreen({ paint,
minDwellMs = 60000 })`, `paint(payload) -> { name, scoreLine?, podiumLine?, footerStart, footerEnd }`) and
`stageProjector.testkit.js` (`describeProjectorContract`). The recipe, in order:

1. `projectorScreens.js`: `selectScreen(payload)` (champion first, then the loop; null for nothing to show),
   `hasContent` = "`selectScreen` is not null" (the contract test checks they agree), `bandFor(payload)`, `pagesFor(payload)`
   returning `[{ render() -> nodes, label, footer? }]` (leave out a page with nothing to say), then
   `createLoopScreen` and `createChampionScreen`. Sizes come from `--stage-fit`; link `stageVocabulary.css` and
   `stageMatchCard.css` before the format's own sheet in `app/index.html`.
2. `projectorMoments.js`: `detectMoments(previous, next)` returns `[{ screen, payload }]` (use `detectNewResults`; each
   moment screen has a `minDwellMs`, a footer ring from `mountFooterRing`, a rise-in from `revealOnMount` for lists). Key a
   result by its id AND its confirmed time; return `[]` without a previous snapshot.
3. `projectorBody.js`: `createStageBody({ selectScreen, bandFor, hasContent, detectMoments, ...options })`, passing
   `options` through (brand), and register it in `src/liveSurfaces.js`.
4. Test it: `describeProjectorContract(name, { selectScreen, hasContent, samples, worstCases })` (selectScreen and
   hasContent agree; every screen draws, ignores an identical republish and destroys; worst cases render every page
   with the longest names and the fullest page), plus the format's own tests for each page, each moment, "no moment
   without a previous snapshot" and "no replay on a republish". A `*.preview.html` on the real assembler's payloads is
   how the owner checks it at 1920x1080 and 360 px (jsdom has no layout).
5. Words not colour; the TEST banner is the shell's; nothing in core names a format. BTC and Cup Taster still keep their
   own idle loops (a tidy-up for later: they can move to `createLoopScreen` unedited).

`resultsStoryCard` (2026-11-27, 4.32.0) — the results story card: `drawResultsStoryCard(ctx, spec, { theme })` draws a finished competition's podium (winner box, next places as rows, Venue and Date on their own lines, the page address as text, no QR) on the light paper surface over the Petrol grid-lines backdrop; `paperStoryTheme(document.documentElement)` reads the paper tokens (+ `--color-gold-tint`). Format-agnostic like `storyCard.js`, whose size, `wrapLines` and render/share pipeline it uses (`renderStoryCard(spec, { draw })` takes the layout). The content and the Share dialog are in `src/marketing/` (`resultsStory.js`, `resultsShare.js`). A spec field is called `place`, not `rank`, because `no-derived-storage` rejects `rank:`.

`tour` (2026-11-28) — a guided tour any screen can declare (`src/core/tour.js`, look in `src/ui/tokens/tour.css`). A screen gives steps `{ target (CSS selector, optional), title, body }` and calls `scheduleTour` (once per device, a moment after it draws) and `tourHelpButton` + `startTour` (by hand). The target is looked up again after every redraw, so a re-rendering screen is safe; a step whose target is missing is skipped, so a tour may name controls only some events have. The page is made `inert` while a tour runs (so `findTarget` must never treat `[inert]` as hidden). Never auto-starts under `navigator.webdriver` or vitest. `scheduleTour` takes `when` (a screen says its real steps can show; until then nothing starts and the tour is not marked seen). A scrolled-to target clears the sticky header by the height the shell publishes (`--app-shell-header-height`, `headerClearance`), not a fixed number. A tall target gets the tip docked under it and the spotlight clipped where the tip begins (`clipOutside`). Tour ids carry a `.vN`: bump it to show a changed tour again. Format words and anchors live in the format (`formats/throwdown/tours.js`); core knows no format.

## `main.js` (composition root)

Not physically under `core/`, but its conventions live here since it's the wiring that
ties `core/` and the active format together. 2026-08-30 app-wiring pass — was the Phase 0
placeholder until this. The one file allowed to know both "this app is Cup Taster"
(`defaultFormat: 'cup_taster'` passed into `core/eventsScreen.js`) and the full route
table connecting every screen. `mountApp(root, {client, orgId})` builds a
shellRoot/bareRoot split so the two `chrome:false` audience routes (`#/live/projector`,
`#/live/phone`) get the entire root for their own full-bleed styling and never show
organiser nav to an audience. Gained `requireAuth()` (temporary login screen pass,
2026-08-30) — see `loginScreen` above for the full account; `routerRef` is a mutable box
(still null when `buildRoutes()` runs, since `createRouter()` needs the routes it returns
first) read lazily by `requireAuth`'s own `onSignedIn`/retry callbacks, which only ever
fire after `mountApp` has set it.

**BTC app-wiring pass (2026-09-23)** — `main.js` added `mountEventHomeScreen(outlet, eventId,
signal, client)`, a format-aware dispatcher that reads `event.format` and mounts either
`formats/cup-taster/eventDashboardScreen.js` or `formats/btc/eventDashboardScreen.js`. Added
`formatOptions = ['cup_taster', 'btc']` list passed into `core/eventsScreen.js` so organisers
can actually create BTC events through the UI (previously hardcoded `cup_taster` in the create
form, making BTC events impossible to create by hand). Wired all 5 BTC routes
(`/events/:eventId/btc/setup`, `/matches`, `/standings`, `/bracket`,
`/matches/:matchId/scoring`), reusing the same `allOutboxHandlers(client)` composition
`src/formats/cup-taster/outboxHandlers.js` and `src/formats/btc/outboxHandlers.js` already
export. Both scoring routes now pass `allOutboxHandlers` (fixes Cup Taster scoring route,
which was hardcoded to Cup-Taster-only handlers — when a BTC operation queued ahead of a Cup
Taster one, the flush would throw "no handler" and silently stop, head-of-line blocking the
organiser's own Cup Taster operation). `eventsScreen.js` gained optional `formatOptions` prop
(renders `<select>` in create form only when `>1` option; every pre-existing call omitting it
renders byte-identical to before; all tests pass unmodified). See CHANGELOG.md's "BTC
app-wiring pass" entry for full review account.

`orgContext` and `noOrgScreen` (T-TEN.C1, 2026-10-11) — `createOrgContext()` holds which orgs the signed-in
person belongs to (from the `my_orgs()` RPC) and which one the console acts in; `noOrgScreen` is the "this
account isn't part of an organisation" screen. Format-agnostic: no role vocabulary, no format knowledge. Built
as a factory, not a singleton, with an injected client and storage. Two rules worth knowing before editing:
only an empty list or the database's `22P02` means "no organisation" (any other failure keeps the last known
answer), and `refresh()` and every subscriber call are deferred a tick so a call from `onAuthStateChange`
cannot deadlock behind the auth lock. Wired into `main.js` by T-TEN.C2 (below).

T-TEN.C2 (2026-10-11) — the wiring, and what it added to core:

- `main.js`'s `requireAuth` now resolves the organisation (`resolveOrg`: settled answers cost nothing, an
  answer in flight is waited for, a missing or failed one is asked again) before any console route mounts,
  shows the no-organisation screen or a Retry card instead of the console when there is no organisation or
  no answer, and hands each route its `orgId` at mount. An org-context subscriber replaces the console
  (`#/events`, history entry replaced) whenever the person or organisation it was mounted for is no longer in
  force. `mountApp` returns `switchOrg(orgId)` (refused while this device has unsynced operations) and
  `orgContext`. Operations queued on the device are not flushed for a signed-in person who belongs to no
  organisation.
- `orgContext` gained `whenSettled()`, `retry()` and a remembered org list per user (`seduh.orgs.<userId>`,
  used as a `stale` stand-in only when the first question of a visit fails and nothing is known).
- `sessionGate.js` (`mustChangePassword(session)`), `signOut.js` (`signOutWithTimeout`) and `navigation.js`
  (`goToHash`, `replaceHash`) are the one home of what used to be copied across `main.js`, `appShell.js` and
  `orgContext.js`. The header's Sign out reports its failure in a polite status line. `viewer-shell.css` gained
  `.out-of-date-link`, the audience "out of date" card's wrapper.
- See ROADMAP.md's "Known open items from T-TEN.C2" for what C3, C6 and C7 pick up.

T-TEN.C3 (2026-10-11) — the organisation in the header. `appShell` gained an organisation slot in the
header's main row (between the brand and the Menu button; never inside the collapsing panel) and two methods,
`setOrganisation({ orgs, activeOrgId, onSelect })` and `announceOrganisation(text)`. The shell stays
format-agnostic and never decides what a switch means: it is handed the list and a callback that resolves to
`{ ok, message }`, and renders a plain label for one organisation or ONE persistent native select for several
(replacing it would drop a keyboard user's focus; its options are only rebuilt when the list really changed). A
refusal and a quiet announcement share one persistent live region (`#app-shell-org-notice`): a refusal opens as an
overlay under the header (the same recipe as the sync detail, so the header never grows) and is cleared by
Escape, leaving the control, a tap anywhere, or the next choice; an announcement is NEVER cleared by focus
moving, because a successful switch re-mounts the console and the new screen takes focus within milliseconds
(clearing on blur wiped it about 2ms after it was written). `orgLabel.js` names an organisation for places a
person must tell two apart (slug added when a name is shared). `main.js` keeps the slot in step in its org-context
subscriber and announces a deliberate switch ("Now working in …") differently from a change nobody asked for. See
ROADMAP.md's "Known open items from T-TEN.C3".

T-TEN.C4 (2026-10-12) — the Team screen follows the active organisation. `mountTeamScreen` gained `orgName` (the
heading is `teamHeading(orgName)`, "Team for <name>"; the opening text `teamIntro(orgName)` says these are managed
accounts that belong only to this organisation, decision D-T6) and `onLeaveGuard(active)`, told whenever leaving the
screen would lose a one-time password (on show, or its request still in flight); `main.js` refuses `switchOrg`
while it is on (reason `team_open`) and resets it whenever any console screen mounts. `main.js` takes the name from
the SAME snapshot that supplied the id, never from live state. `orgLabel` now trims names and removes invisible
text-direction controls (an unclosed right-to-left override scrambles a sentence the name sits in). The Team link's
own re-ask per organisation is T-TEN.C2's. See ROADMAP.md's "Known open items from T-TEN.C4".

T-TEN.C5 (2026-10-12) — events follow the active organisation. `mountEventsScreen` gained `orgName` (the list
heading is `eventsListHeading(orgName)`, "Events in <name>", the create form's `createEventHeading(orgName)`,
"Create an event in <name>"; plain "Your events" / "Create event" with no name). Create, list and delete already
used the `orgId` the screen was mounted with (T-TEN.C2); publishing deliberately uses the EVENT's own `org_id`,
not the active organisation; the event hub reads live status from the event's own `org_id`. A superseded screen (its signal aborted) does not send create or delete. See ROADMAP.md's "Known open items from T-TEN.C5".

T-TEN.C6 (2026-10-12) — the outbox has an owner. `core/outbox.js` tags every operation with `userId` and `orgId`
at enqueue (the payload's own `p_org_id`/`orgId` wins) and only ever replays, counts (`listPendingOperations`,
`countPendingOperations`) or lists for the sync panel the SIGNED-IN account's operations in the ACTIVE
organisation; everything else is left untouched and reported (`partitionOperations`, one read split three ways).
`main.js` sets the owner (`setOutboxOwner`) on every auth event and organisation change, before the flush that
change may start; `undefined` (never set) is "ownership not in use" (bare tests), `null` is signed out. A question
about one of your OWN just-queued writes ("is it still queued?") must use `listAllOperations()`, never the
filtered list. Signing out with changes waiting is two-step (`signOut.js`'s `unsyncedSignOutWarning`, shown in
the header's overlay notice; the no-organisation screen has its own copy of the flow). See ROADMAP.md's "Known
open items from T-TEN.C6".

T-TEN.C7 (2026-10-12) — a link into another organisation's event. `main.js` (the one file allowed to know both
core and the formats) guards every event-keyed console route for a person in two or more organisations: it
reads the event's `org_id` (`core/events.js`'s `findEventOrgId`; for a BTC match, `formats/btc/matches.js`'s
`findMatchEventId` first), switches the console to it with the ordinary `switchOrg`, and shows the info
notice (`appShell.showNotice`, `dismissNotice`, `clearEventContext`) once the event's screen has focus; not a
member or not there is "Page not found". A found answer is remembered on the device (`cacheGet`/`cacheSet`,
keys `eventOrg:`/`matchEvent:`) and used first, because an event never changes organisation. A new
event-keyed route needs nothing: any route with `:eventId` or `:matchId` goes through `requireAuth`. See
ROADMAP.md's "Known open items from T-TEN.C7".

T-TEN.D1 (2026-10-12) — audience links name the organiser. `core/orgResolver.js`'s `resolveOrgBySlug(slug,
client)` turns a slug into `{ status: 'found', org } | { status: 'not_found' } | { status: 'error', error }` through
`public_org_by_slug`; the three outcomes must stay distinct (an audience must never read "no event tonight" for a
mistyped link, nor "not found" for a dropped connection). It follows the database's own slug rules before asking
(a link that cannot be a slug is "not found" without a request) and remembers only found answers. The routes
(`#/live/:orgSlug/projector|phone|splash`) and the retry card live in `main.js` (`mountAudienceBySlug`: the one
file that knows both core and the formats); the old slug-less links are the legacy shim (`config.js`:
`getLegacyAudienceOrgSlug` first, else `getLegacyAudienceOrgId`). `core/router.js`'s `matchRoute` treats an
undecodable segment as no match. See ROADMAP.md's "Known open items from T-TEN.D1".

T-TEN.D2 (2026-10-12) — the audience screens no longer read the `events` table. `findLatestEventForOrg`
(core/events.js) calls the RPC `public_event_summary(p_org_id)` and returns its first row (id, name, event_date,
is_test) or null; an answer that is not a list is a failure to ask, never "no event". A new anonymous screen must
use it (or another narrow door), never `from('events')`: T-TEN.D6 removes the anon read. Test fakes for the
audience surfaces should answer `rpc('public_event_summary')` and RECORD a table read as a violation instead of
throwing (the callers swallow errors as "no event"). See ROADMAP.md's "Known open items from T-TEN.D2".

T-TEN.D3 (2026-10-12) — whose result is it. `publishedOrgName(payload)` (core/publicResults.js) reads the `org_name`
the database stamps into every published result and cleans it with `cleanOrgName` (core/orgLabel.js: the one
place that strips invisible text-direction controls from an organisation's name). Anything public that shows
an organisation's name uses these two, as text. The results sheet asks for one event
(`findPublishedResultForEvent`); the archive page still downloads every payload (ROADMAP: threshold). See
ROADMAP.md's "Known open items from T-TEN.D3".

T-TEN.D4 (2026-10-13) — audience links. `audienceHash(slug, surface)` and `audienceLinksFor(slug)` (main.js) build
the slug-qualified `#/live/<slug>/<surface>` links, absolute for the page served; the organiser's menu and the
Events screen's "Share with your audience" card (`core/audienceLinksCard.js`, with a lazily loaded QR on the phone
view) both use them, for any organisation with a slug. The card is built once and re-appended across redraws so
its live status line is never replaced. See ROADMAP.md's "Known open items from T-TEN.D4".

T-TEN event-link guard (2026-10-13) — a person with ONE organisation is asked too (`placeOwnOrgEventRoute` in main.js):
an event (or BTC match) link that is not theirs, or not there, is "Page not found" instead of a screen that fails to
load with a Retry that cannot work. Gentler than the several-organisation path, because there is nothing to switch to:
the whole question has one 2.5-second budget and ANY failure (offline, error, timeout, a stand-in organisation list)
opens the screen as it always did; answers are remembered on the device, a match's event first. See ROADMAP.md's "Known
open items from the event-link guard".

T-TEN.D5 (2026-10-13) — the audience-isolation Playwright project (`dev-audience`): `tests/e2e/audience-isolation.spec.js`
and `tests/e2e/support/tenants.js` (`createTenant`, `localStack`, `addMember`, `createLoneUser`; the helpers sign a
service-role token with the published LOCAL secret and refuse anything that is not localhost). Two organisations
with live events, anonymous browsers on slug links: each sees only its own organiser's event.

T-TEN.D6 (2026-10-13) — the anonymous contract (`20261013100000_tenancy_anon_contract.sql`): `events_read_public` and
anon's `events` privileges are gone; `live_sessions` reads only ACTIVE rows to anon and authenticated, and writes are
authenticated-only. Anything an audience screen needs about an event comes through a narrow door; a test fake that
queries `events` as anon is a bug, not a missing mock. The splash prefers the LIVE event
(`public_event_summary`: live, non-test, newest).

Event-selection guards (2026-10-13) — `core/publish.js`'s `findLiveElsewhere` (fail-open, 2.5 s) and `takeOverWarning`:
starting a heat (Cup Taster `timingScreen`) or confirming a match (BTC `scoringScreen`) while another event of the
organisation is live shows a warning card with a two-tap "Replace it and start heat" and a Cancel, and publishing
replaces the one active live session an organisation can have. The warning never blocks on a slow or failed check.
Accessibility patterns that bit here: a live region is never `display:none` (collapse it instead), a `.btn` needs its
own `[hidden]` rule, and the warning is linked with `aria-describedby`.

T-TEN.E1 (2026-10-13) — the cross-organisation negative matrices (`supabase/tests/040`, `041`) and the freeze on the
remaining parents (`20261013140000`, `042`). They run as side-effect-free probes (sentinel-rollback sub-transactions)
and must hold on a database with narrow privileges (production) AND broad ones (CI's default).

T-TEN.E2 (2026-10-13) — the console Playwright project (`dev-tenancy`, `tests/e2e/organiser-tenancy.spec.js`): real
organisations A, B and C and people in one, two or no organisation drive the switcher, event-link guard, team screen
and take-over warning in a real browser.

T-TEN.E3 (2026-10-13) — security and performance pass: advisors classified, the cheap findings migrated
(`20261013150000`), and the full-surface security review's first finding closed by `20261013160000` (the membership gate
on six cross-reference triggers, test `045`). Measured: every query the app asks takes 0.3 to 4 ms at 5,000 events and
160,000 heat entries; an UNFILTERED read of a leaf table costs about 0.2 ms per row (33 s for all heat entries), so a
new report or export reads through a `SECURITY DEFINER` function that checks the caller once (as `get_dispute_pack`
does). See ROADMAP.md's "Known open items from T-TEN.E3".

Shared with the admin console (2026-10-16, a refactor that changed no behaviour) — four primitives that the organiser console and `src/admin/` each had their own copy of: `oneTimePasswordCard.js` (+ `.css`) is the card that shows a one-time password once (heading, label, the password, caller paragraphs, Copy, optional Done, a copy-status line). The caller picks the ids (`idPrefix`, with per-id overrides for ids that already exist), the classes (which of Copy and Done is the main button differs between the Team screen and the admin console), the copy-failed words, and `isStillShown()` (the Team screen answers false after unmount, so a card left in the page copies nothing); `clipboard.js` `copyText(text)` is the one clipboard write (a boolean, never throws); `edgeFunction.js` `invokeEdgeFunction(client, name, body, { timeoutMs })` is the transport for an Edge Function and reduces every failure to raw `{ status, hint, payload, timedOut, offline }` (the Team screen shows `payload.error`, the admin console takes `status` and `hint` only and never the text); `email.js` `isEmailShaped(raw)` is the one email-shape check. A new screen that copies, calls an Edge Function or asks for an email uses these rather than its own.

`phone` (T-ID.A3 client half, 2026-10-29; `Handoffs and Specs/PHONE-CHECKER-DESIGN.md`, local only) — the one place a typed phone becomes a canonical `+` E.164 string. `parsePhone(raw, { country, storedPhone })` answers `{ ok, phone }` or `{ ok: false, code }` (codes in `PHONE_ERROR_CODES`, words in `phoneErrorMessage`; a caller maps the CODE, never the text). libphonenumber-js (`/min`, MIT, exact version in the lockfile; a deliberate exception to the no-new-dependency habit, about +30 KB gzip in the `/app/` chunk only) owns the per-country facts and runs on the client only; the policy is ours: with no country chosen a bare number is accepted only as a complete Brunei number (`^[2-578]\d{6}$`, or `673` + that), everything else bare is `needs_country_code`; with a country chosen it is read there; only `+` and `00` mean international (011 is refused; 0011 and 001 are never stripped, they read as `00` plus the rest and are accepted only if that is a valid number); an extension or two numbers are refused. `storedPhone` is the edit rule: an unchanged stored value is checked for SHAPE only. `E164_PATTERN` is textually the database's pattern (the database stays shape-only and never interprets a number). `core/registry.js` calls it in every function that writes `people.phone` (`createPerson`, `registerPerson`, `updateRosterEntry`) and throws `PhoneError` (code in `.hint`), so a second caller cannot skip it. `tests/fixtures/phone-cases.json` is the one source for the vitest cases, the pinned library-bump snapshot and `supabase/tests/060b_phone_fixture_cases.sql` (a generated pgTAP test with the cases embedded: every `canonical` case passes `app.is_e164` and is stored unchanged by `update_roster_entry`, every `refuse` case answers `phone_invalid`; `npm run fixtures:phone`; a vitest test fails when the SQL is stale). A library bump that changes any pinned output is an identity-key decision, never a silent merge. To add or change a country rule: edit `phone.js`, add the case to `phone-cases.json` (set `db` to `canonical`, `refuse` or `skip`), run `npm run fixtures:phone`. To bump the library: change the version, run the tests; any difference in `libraryBumpSnapshot` is the decision above, so stop and ask the owner rather than updating the snapshot.

**Organiser kit (Organiser UX stage S1, 2026-11-10)** — `statusBand`, `countryFlag`, `runSheet`, `eventWarnings`, `liveCard`, `recordsCard` (+ `kitLink.safeHref`), the format-agnostic cards an organiser's event page is built from; spec `docs/specs/ORGANISER-UX-SPEC-DRAFT.md` (section 3a). Each has a pure part (tested with fixtures shaped like BTC and like Cup Taster) and a thin DOM part. The format supplies data, core renders: `runSheet` takes `[{ id, label, status, count, progress, nextAction, blockedReason }]` and picks the one primary next step (`deriveNextStep`: first phase not done with an action; a `waiting` phase is skipped), `eventWarnings` takes `[{ id, severity, text, href, actionLabel }]`, `liveCard` takes the live state, the links and a `takeOver()` callback, `recordsCard` takes `[{ label, filename, build }]` and saves through `core/export.js`. `statusBand` is the one place that decides the band: `is_test` keeps the violet `.is-test-banner` unchanged, `is_shadow` gets the graphite/amber beta band ("Seduh Score ABTC Beta Test", one constant); no flag, no band (`is_shadow` is not in the database yet); never both (TEST wins); never violet for beta. `countryFlag` shows a 24x16 flag (aria-hidden) plus the code as text for every code in `country.js`; the SVGs are `core/flags/` (flag-icons 7.2.3, MIT, licence beside them, no CDN), loaded lazily by `import.meta.glob`. Styles: `.ok-*` in `src/ui/tokens/components.css` (square corners, no shadows, the cut corner only on the one `.btn-primary.btn-lg`, mono figures); `.ok-dashboard` is the tablet-landscape grid (a 380px rail from 64rem). `audienceLinksCard` now exports `loadQrFactory`/`qrSvg` for `liveCard`. A format wires these in its own screen (BTC: stage S2); nothing here is edited to port one. `organiserKit.preview.html` shows tablet landscape and phone 360 side by side.

**Grouped match list (Organiser UX S3, 2026-11-11, v4.3.0)** — `groupedMatchList.js`, spec U2. Pure: `groupItems`, `summarizeGroup`, `isGroupCollapsed` (a group whose rows are all done starts collapsed; an override always wins). DOM: `renderGroupedMatchList`, which takes `items`, `groupKey`, `groupLabel`, `rowView` (`{number, sides[], score, meta, status{label,tone}, actions}`, any number of sides, joined by `sideJoiner`, default "vs"), plus optional `filter` (unused by BTC), `overrides` (a Map the caller owns) and `onToggle`. The list keeps no state. Styles: the S3 BLOCK at the end of `components.css` (`.ok-groups`, `.ok-group*`, `.ok-row*`). BTC is the first user (`src/formats/btc/matchesScreen.js`).

`consoleSurface`, `needsYou`, `runStrip` (BTC night dashboard, 2026-11-26, 4.30.0; spec `docs/specs/BTC-NIGHT-DASHBOARD-SPEC.md`) — format-agnostic parts for an organiser screen at night. `consoleSurface.js`: night is `data-surface="stage"` on a node (`applyConsoleSurface`, `restoreSurface` puts back what was there, so a screen restores it on unmount), the choice is a per-device `localStorage` convenience whose every read and write is wrapped in try/catch (storage blocked means day), and `buildSurfaceSwitch` is a compact `role="switch"` pill ("Night" and a small track; the state is `aria-checked`, read from the page at each tap). Since 9 Dec the rule is app-wide (`initConsoleSurface`, the shell's one switch, `public/theme-init.js` before paint, `shell.setPageNight` per route): see CONVENTIONS.md, "Night mode". `needsYou.js`: the same `[{ id, severity, text, href, actionLabel }]` as `eventWarnings` (it reuses `normaliseWarnings`) drawn as Petrol's `.queue`; an urgent row carries a `.status` word because the edge is colour only. `runStrip.js`: the same phases as `runSheet` drawn as `.runsheet`, current step `aria-current="step"`. None names a format. The switch's CSS is `core/consoleSurface.css`, the only place it is styled (moved out of BTC's stylesheet when the public registration form became its second user; that form uses `resolvePublicSurface`: the device's choice, else its colour scheme).

`arches`, `dashboardBand`, `viewerHero` (V6 look, 2026-12-24) — the green opening bands. `buildDashboardBand` takes the parts
`runSheet` and `runStrip` already built; `createPhaseFold()` is made once per mounted dashboard so a person's open or closed
"All phases" survives a repaint. `createViewerHero()` is also made once per mounted body: it remembers the last result, so the
gold line draws for a new one and stays still on a repeat. `won` is the caller's claim, from the payload's own winner flag, never
from a comparison made in the hero. Rules: `src/ui/tokens/DESIGN.md`, "Petrol RON 98".

`screenBand.css`, `openScreens.css`, `openBody.css` (V6 look, 2026-12-25) — the band and the open body of every organiser screen.
They style shared class names only and never name a rule of a format. How a screen joins: `CONVENTIONS.md`, the V6 look bullet.

`archiveStaging.js` — prepares the podium the public archive publishes 24 hours after an event ends. A registry holds one builder per
format (PR 830). Rules: `CONVENTIONS.md`, "Archive pipeline".
