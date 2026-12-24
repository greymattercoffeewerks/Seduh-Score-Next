// Nameplate versioning (CONVENTIONS.md "Versioning", D27). D27 deferred semver until
// "a first real shipped artifact" existed to number — that's now true (production on
// Cloudflare Workers Static Assets, per CLAUDE.md's Repo section), so this activates
// D27's own stated trigger rather than reversing it.
//
// Each build cycle takes a place name spiralling outward from Kiulap, mirroring the
// legacy Seduh Score site's own nameplate convention (see seduhscore.com/bts/) — but
// this is a SEPARATE, fresh spiral starting back at the urban core, not a continuation
// of that site's already-completed Kiulap-through-Seria run: this codebase is a
// from-scratch rewrite (Supabase, offline-first outbox, fixed advancement), not a
// patch on the same one. User decision, 2026-09-05.
//
// APP_VERSION is sourced from package.json (single writer) rather than duplicated here.
// Bumped automatically per task close (kb-sync's own end-of-task step); a MAJOR bump
// (this one, 1.x -> 2.0.0) additionally moves NAMEPLATE to the next point in the spiral
// — reserved for a genuine capability-era boundary (a new format shipping, or a major
// cross-cutting relaunch), not a fixed schedule. See ROADMAP.md's "Version cycle plan"
// for the planned sequence and CONVENTIONS.md's "Versioning" for the full rule.
//
// Kiulap -> Berakas, 2026-09-07: the public marketing landing page (src/marketing/) —
// this cycle's own front door, moving the console to /app/ the same way legacy's own
// Berakas cycle was "the front door — seduhscore.com, an organiser zone... quietly
// turning a personal tool into something a stranger could actually sign into." Jumped
// the queue ahead of the originally-planned v2.0/Gadong (Throwdown) since it shipped
// first — see ROADMAP.md for the reordering.
//
// Berakas -> Gadong, 2026-09-23: BTC (Barista Team Championship, renamed from BBTC
// at the start of Phase T-BTC.2, 2026-09-18) shipped as the platform's second real
// competition format — schema, bracket generation/advancement, five organiser
// screens, and the public marketing site all went live the same day. Not Throwdown,
// which this slot originally assumed — the nameplate tracks ship ORDER, not a
// specific named format, same reordering class as the Berakas jump above. See
// ROADMAP.md's "Version cycle plan" table for the corrected sequence.
//
// Gadong -> Kiarong, 2026-11-09 (v4.0.0): Throwdown shipped on 2026-11-03 as the platform's THIRD competition
// format, which is exactly this rule's trigger, but it went out as a minor (v3.6.0) and the patches piled up behind
// it to v3.6.6 before anyone noticed. The bump catches the number up; it changes no feature. ROADMAP.md had
// reserved Kiarong for "whichever of Throwdown/Liga Seduh ships 3rd". bts/index.html's btsPage.test.js now fails
// when that page's current place or major version disagrees with this file.
//
// Kiarong -> Menglait, 2026-12-07 (v5.0.0): the Admin World console, a relaunch of the operator's side (owner
// decision 2026-11-26: it bumps a major). Menglait had been planned for Liga Seduh; the same decision gave 5.0.0
// and Menglait to whichever shipped first, so Liga Seduh takes the next major and the next unused place.
//
// Menglait -> Jerudong, 2027-01-01 (v6.0.0): Liga Seduh, the fourth format, with a new look for the whole site. JERUDONG IS A
// WORKING NAME until the owner picks the place: change it here, in bts/index.html and in docs/versioning.md together.
import pkg from '../../package.json';

export const APP_VERSION = pkg.version;
export const NAMEPLATE = 'Jerudong';
