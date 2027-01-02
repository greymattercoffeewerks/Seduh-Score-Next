import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describeAdminError, ADMIN_ERROR_COPY, GENERIC_ERROR } from './adminErrors.js';

// The hints the console can meet are READ FROM the migrations and the admin-accounts function, not typed here.
// Every `hint = '...'` in a migration and every `hint: '...'` in the function must either have words in
// ADMIN_ERROR_COPY or be listed below as NOT for the console, with the reason. A new hint therefore fails this
// test until someone decides which it is, instead of showing the operator the generic sentence by accident.

const REPO = process.cwd();

function hintsInMigrations() {
  const dir = join(REPO, 'supabase', 'migrations');
  const found = new Set();
  for (const name of readdirSync(dir).filter((file) => file.endsWith('.sql'))) {
    for (const match of readFileSync(join(dir, name), 'utf8').matchAll(
      /\bhint\s*=\s*'([a-z_]+)'/g,
    )) {
      found.add(match[1]);
    }
  }
  return found;
}

function hintsInAdminFunction() {
  const source = readFileSync(
    join(REPO, 'supabase', 'functions', 'admin-accounts', 'handler.js'),
    'utf8',
  );
  // the Approve route's Worker answers its own stable hints too (worker/adminApi.js: fail(status, 'hint'))
  const worker = readFileSync(join(REPO, 'worker', 'adminApi.js'), 'utf8');
  return new Set([
    ...[...source.matchAll(/\bhint:\s*'([a-z_]+)'/g)].map((match) => match[1]),
    ...[...worker.matchAll(/\bfail\(\d+,\s*'([a-z_]+)'\)/g)].map((match) => match[1]),
  ]);
}

// Raised by something the admin console never calls, or never shows as such.
const NOT_FOR_THE_CONSOLE = {
  // Results-only hosting (20261230100000): raised to the organiser by submit_results_only and the public_results guard.
  results_only_door_required:
    'public_results guard, raised to an organiser writing a results-only row',
  // Open Seduh ID sign-up (20270128100000): raised by join_seduh_id to the signed-in person on the public claim page.
  join_closed: 'join_seduh_id, the public sign-up page',
  join_full: 'join_seduh_id, the public sign-up page',
  join_not_started: 'join_seduh_id, the public sign-up page',
  bad_country: 'join_seduh_id, the public sign-up page',
  signed_out: 'join_seduh_id, the public sign-up page',
  consent_required: 'submit_results_only, organiser surface',
  name_required: 'submit_results_only, organiser surface',
  placings_invalid: 'submit_results_only, organiser surface',
  placings_too_many: 'submit_results_only, organiser surface',
  not_results_only: 'submit_results_only, organiser surface',
  test_event: 'submit_results_only, organiser surface',
  submission_locked: 'submit_results_only, organiser surface',
  event_invalid: 'Organiser checkout',
  event_already_covered: 'Organiser checkout',
  code_unavailable: 'Organiser checkout',
  checkout_pending: 'Organiser checkout',
  // admin_record_account_create (service role only): the Edge Function logs these and answers account_record_failed.
  account_not_new: 'logged by admin-accounts, surfaced as account_record_failed',
  already_recorded: 'logged by admin-accounts, surfaced as account_record_failed',
  // The daily notification door (20270105100000): raised only to the scheduled Worker that holds the key.
  waiting_key_required: 'waiting_digest, the scheduled Worker; not an admin console call',
  // The anonymous public-results door.
  payload_too_large: 'public results publishing, not the console',
  entitlement_required:
    'entitlement hooks refuse an organiser write; the organiser surface has no copy for them yet (G-C2)',
  entitlement_cap_reached:
    'entitlement hooks, raised to the organiser console users, not the admin console',
  // The roster edit RPC (update_roster_entry) and the owner-run phone migration guard.
  phone_invalid: 'update_roster_entry, the organiser roster edit; not an admin console call',
  people_phone_not_repaired:
    'raised only by the owner-run people_phone_e164 migration guard, never over the API',
  // Seduh ID link (T-ID.B2): the guard on people.global_person_id (organiser roster writes) and the owner-run FK guard.
  global_person_id_database_only:
    'people guard trigger, raised to an organiser writing the roster; not an admin console call',
  people_global_person_id_unknown:
    'raised only by the owner-run people_global_person_id_fkey migration guard, never over the API',
  // Seduh ID backfill (T-ID.B4): owner-run function, refuses an API role.
  // Seduh ID archive feed (T-ID.D1): owner-run functions, refuse an API role; never a console call.
  seduh_feed_owner_only:
    'raised only to an API role calling an owner-run Seduh ID feed function; never an admin console call',
  seduh_feed_ids_required:
    'raised only to the database owner running the feed or its undo without result ids; never an admin console call',
  seduh_backfill_owner_only:
    'raised only to an API role calling the owner-run identity backfill; never an admin console call',
  // Archive tick box (T-ARC.3): the organiser's own RPC, never an admin console call.
  archive_listing_invalid:
    'raised to an organiser calling set_archive_listing with a null choice; not an admin console call',
  archive_listing_closed:
    'raised to an organiser whose event archive entry is already decided; not an admin console call',
  archive_event_is_test:
    'raised to an organiser choosing the archive listing of a test event; not an admin console call',
  archive_status_invalid:
    'archive_event_status refusing a NULL event list; the organiser panel never sends one, never an admin console call',
  archive_status_too_many:
    'archive_event_status refusing more than 200 ids; the organiser panel caps its list, never an admin console call',
  archive_tick_owner_only:
    'raised only to an API role calling the owner-run archive tick; never an admin console call',
  // The archive snapshot staging door (T-ARC.2): the organiser's browser, through the outbox; no copy is shown, the call is silent.
  archive_payload_invalid:
    'stage_archive_payload refusing a snapshot that can never be valid; the organiser client never builds one, never an admin console call',
  archive_payload_too_large:
    'stage_archive_payload refusing a snapshot over 64 KB; the organiser client never builds one, never an admin console call',
  // The BTC format's own RPCs.
  bracket_advanced: 'BTC format',
  demo_event_not_found: 'BTC format',
  demo_not_btc: 'BTC format',
  demo_stage_invalid: 'BTC format',
  demo_not_test: 'BTC format',
  demo_roster_format: 'BTC format',
  demo_wrong_format: 'BTC format',
  demo_roster_failed: 'BTC format',
  btc_match_round_invalid: 'BTC format',
  btc_prior_round_open: 'BTC format',
  btc_redraw_blocked: 'BTC format',
  btc_redraw_later_round: 'BTC format',
  btc_redraw_nothing: 'BTC format',
  btc_redraw_scored: 'BTC format',
  btc_round_bracket_exists: 'BTC format',
  btc_round_event_not_found: 'BTC format',
  btc_round_exists: 'BTC format',
  btc_round_incomplete: 'BTC format',
  btc_round_invalid: 'BTC format',
  btc_round_matches_invalid: 'BTC format',
  btc_round_seed_mode: 'BTC format',
  seeding_bracket_exists: 'BTC format',
  seeding_event_not_found: 'BTC format',
  seeding_group_incomplete: 'BTC format',
  seeding_group_invalid: 'BTC format',
  seeding_not_tied: 'BTC format',
  seeding_preliminary_open: 'BTC format',
  seeding_reason_required: 'BTC format',
  seeding_reason_too_long: 'BTC format',
  tiebreak_match_not_found: 'BTC format',
  tiebreak_not_tied: 'BTC format',
  tiebreak_unconfirmed: 'BTC format',
  // Liga Seduh's own functions (organiser screens only; never an admin console call).
  liga_setup_locked: 'Liga Seduh format',
  liga_judge_pick_invalid: 'Liga Seduh format',
  liga_match_not_voted: 'Liga Seduh format',
  liga_match_decided: 'Liga Seduh format',
  liga_cup_invalid: 'Liga Seduh format',
  liga_votes_too_many: 'Liga Seduh format',
  liga_draw_shape: 'Liga Seduh format',
  liga_draw_unknown_brewer: 'Liga Seduh format',
  liga_draw_repeat_brewer: 'Liga Seduh format',
  liga_draw_repeat_pair: 'Liga Seduh format',
  liga_draw_missing_brewer: 'Liga Seduh format',
  liga_draw_sizes: 'Liga Seduh format',
  liga_rounds_invalid: 'Liga Seduh format',
  liga_devices_invalid: 'Liga Seduh format',
  final_started: 'Liga Seduh format',
  liga_round_played: 'Liga Seduh format',
  liga_judges_invalid: 'Liga Seduh format',
  liga_scoring_started: 'Liga Seduh format',
  liga_seed_invalid: 'Liga Seduh format',
  liga_too_few_brewers: 'Liga Seduh format',
  liga_rounds_mismatch: 'Liga Seduh format',
  liga_too_many_rounds: 'Liga Seduh format',
  liga_stage_invalid: 'Liga Seduh format',
  liga_votes_invalid: 'Liga Seduh format',
  liga_revote_not_needed: 'Liga Seduh format',
  liga_judge_not_needed: 'Liga Seduh format',
  liga_devices_off: 'Liga Seduh format',
  liga_device_invalid: 'Liga Seduh format',
  liga_seat_invalid: 'Liga Seduh format',
  liga_result_changed: 'Liga Seduh format',
  liga_brewer_not_found: 'Liga Seduh format',
  liga_already_withdrawn: 'Liga Seduh format',
  liga_use_redraw: 'Liga Seduh format',
  liga_mid_round: 'Liga Seduh format',
  liga_brewer_exists: 'Liga Seduh format',
  liga_no_rounds_left: 'Liga Seduh format',
  liga_final_exists: 'Liga Seduh format',
  liga_rounds_incomplete: 'Liga Seduh format',
  liga_final_judges_missing: 'Liga Seduh format',
  liga_settlement_invalid: 'Liga Seduh format',
  liga_nothing_to_settle: 'Liga Seduh format',
  liga_final_field_mismatch: 'Liga Seduh format',
  liga_final_field_short: 'Liga Seduh format',
  liga_absent_not_allowed: 'Liga Seduh format',
  liga_votes_recorded: 'Liga Seduh format',
  liga_absent_taken: 'Liga Seduh format',
  // The Throwdown format's own functions (organiser screens only; never an admin console call).
  td_setup_locked: 'Throwdown format',
  td_slot_empty: 'Throwdown format',
  td_match_decided: 'Throwdown format',
  event_window_locked: 'Throwdown format',
  td_judge_count_invalid: 'Throwdown format',
  td_seeding_invalid: 'Throwdown format',
  td_module_invalid: 'Throwdown format',
  td_module_unknown: 'Throwdown format',
  td_module_dependency: 'Throwdown format',
  td_already_started: 'Throwdown format',
  td_seed_invalid: 'Throwdown format',
  td_draw_empty: 'Throwdown format',
  td_seeding_mismatch: 'Throwdown format',
  td_draw_shape: 'Throwdown format',
  td_draw_duplicate: 'Throwdown format',
  td_draw_entry: 'Throwdown format',
  td_draw_incomplete: 'Throwdown format',
  td_slot_invalid: 'Throwdown format',
  td_match_not_ready: 'Throwdown format',
  td_votes_level: 'Throwdown format',
  td_votes_incomplete: 'Throwdown format',
  td_votes_full: 'Throwdown format',
  td_match_bye: 'Throwdown format',
  td_match_solo: 'Throwdown format',
  td_match_not_solo: 'Throwdown format',
  td_solo_outcome_invalid: 'Throwdown format',
  td_solo_elimination_off: 'Throwdown format',
  td_solo_reason_invalid: 'Throwdown format',
  td_solo_invalid: 'Throwdown format',
  td_next_round_started: 'Throwdown format',
  td_third_place_changed: 'Throwdown format',
  td_scoresheet_invalid: 'Throwdown scoresheet',
  td_match_scored: 'Throwdown scoresheet',
  td_match_not_scored: 'Throwdown scoresheet',
  td_seat_invalid: 'Throwdown scoresheet',
  td_cup_invalid: 'Throwdown scoresheet',
  td_line_unknown: 'Throwdown scoresheet',
  td_points_invalid: 'Throwdown scoresheet',
  td_sheet_invalid: 'Throwdown scoresheet',
  td_sheet_cups: 'Throwdown scoresheet',
  td_sheet_line_unknown: 'Throwdown scoresheet',
  td_sheet_incomplete: 'Throwdown scoresheet',
  td_sheet_points_invalid: 'Throwdown scoresheet',
  td_sheets_incomplete: 'Throwdown scoresheet',
  td_organiser_pick_required: 'Throwdown scoresheet',
  td_organiser_pick_unneeded: 'Throwdown scoresheet',
  td_leader_changed: 'Throwdown format',
  td_tiebreak_slot: 'Throwdown format',
  td_redemption_invalid: 'Throwdown redemption',
  // Seduh ID claiming (T-ID2.B3a): the organiser's and the competitor's own screens (B3b); never an admin console call.
  no_identity: 'Seduh ID claim',
  no_open_link: 'Seduh ID claim',
  bad_input: 'Seduh ID claim',
  link_invalid: 'Seduh ID claim',
  link_used: 'Seduh ID claim',
  link_expired: 'Seduh ID claim',
  handle_invalid: 'Seduh ID claim',
  handle_reserved: 'Seduh ID claim',
  handle_taken: 'Seduh ID claim',
  adult_required: 'Seduh ID claim',
  account_exists: 'Seduh ID claim',
  admin_cannot_claim: 'Seduh ID claim',
  organiser_cannot_claim: 'Seduh ID claim',
  email_mismatch: 'Seduh ID claim',
  claim_pending: 'Seduh ID claim',
  // A claimed person's own record (T-ID2.D-a): the competitor's RPCs; D-b's "My Seduh ID" screens map them to words. Never an admin call.
  no_account: 'Seduh ID own record',
  bad_year: 'Seduh ID own record',
  bad_kind: 'Seduh ID own record',
  bad_role: 'Seduh ID own record',
  bad_placement: 'Seduh ID own record',
  too_many_entries: 'Seduh ID own record',
  bad_valid_until: 'Seduh ID own record',
  too_many_courses: 'Seduh ID own record',
  too_many_cafes: 'Seduh ID own record',
  not_available: 'Seduh ID own record',
  not_current: 'Seduh ID own record',
  not_found: 'Seduh ID own record',
  team_not_found: 'Seduh ID own record',
  already_linked: 'Seduh ID own record',
  too_many_links: 'Seduh ID own record',
  already_disputed: 'Seduh ID not mine',
  not_undoable: 'Seduh ID not mine',
  too_many_disputes: 'Seduh ID not mine',
  too_many_people: 'People screen tidy-up',
  bad_setting: 'Seduh ID own record',
  bad_path: 'Seduh ID photo',
  no_object: 'Seduh ID photo',
  photo_too_big: 'Seduh ID photo',
  photo_bad_type: 'Seduh ID photo',
  note_too_long: 'results note (organiser screen, core/resultsNoteSection.js)',
  note_bad_character: 'results note (organiser screen, core/resultsNoteSection.js)',
  results_not_published: 'results note (organiser screen, core/resultsNoteSection.js)',
  registration_bad_request: 'competitor registration (public form and organiser screens)',
  registration_not_found: 'competitor registration (public form and organiser screens)',
  registration_not_open: 'competitor registration (public form and organiser screens)',
  registration_closed: 'competitor registration (public form and organiser screens)',
  registration_full: 'competitor registration (public form and organiser screens)',
  registration_event_closed: 'competitor registration (public form and organiser screens)',
  registration_invalid: 'competitor registration (public form and organiser screens)',
  registration_already_registered: 'competitor registration (public form and organiser screens)',
  registration_too_busy: 'competitor registration (public form and organiser screens)',
  registration_format: 'competitor registration (public form and organiser screens)',
  registration_fee_date: 'competitor registration (public form and organiser screens)',
  registration_on_roster: 'competitor registration (public form and organiser screens)',
  registration_not_ready: 'competitor registration (public form and organiser screens)',
  registration_roster_ref: 'competitor registration (public form and organiser screens)',
  registration_roster_taken: 'competitor registration (public form and organiser screens)',
  registration_name_taken: 'competitor registration (public form and organiser screens)',
  registration_withdrawn: 'competitor registration (public form and organiser screens)',
  registration_email_limit: 'competitor registration (public form and organiser screens)',
  // Organiser branding (BR-B1): the organiser's writer functions; BR-F1's Branding screen maps them to words.
  branding_not_allowed: 'organiser branding',
  branding_invalid: 'organiser branding',
  event_closed: 'organiser branding (a closed Per-event window)',
  request_exists: 'public request form',
  code_invalid: 'public request form',
  sponsor_permission: 'organiser branding (a sponsor logo added without the permission tick)',
  // Multi-device judging (20261228105000): the organiser's judging panel and the judge's phone, built in later phases.
  already_submitted: 'multi-device judging (judge phone and organiser panel)',
  config_invalid: 'multi-device judging (judge phone and organiser panel)',
  config_locked: 'multi-device judging (judge phone and organiser panel)',
  config_missing: 'multi-device judging (judge phone and organiser panel)',
  definition_invalid: 'multi-device judging (judge phone and organiser panel)',
  device_not_approved: 'multi-device judging (judge phone and organiser panel)',
  device_not_found: 'multi-device judging (judge phone and organiser panel)',
  grant_invalid: 'multi-device judging (judge phone and organiser panel)',
  grant_required: 'multi-device judging (judge phone and organiser panel)',
  head_exists: 'multi-device judging (judge phone and organiser panel)',
  not_all_in: 'multi-device judging (judge phone and organiser panel)',
  not_head: 'multi-device judging (judge phone and organiser panel)',
  pass_invalid: 'multi-device judging (judge phone and organiser panel)',
  pass_not_found: 'multi-device judging (judge phone and organiser panel)',
  pass_unavailable: 'multi-device judging (judge phone and organiser panel)',
  pin_not_confirmed: 'multi-device judging (judge phone and organiser panel)',
  role_map_invalid: 'multi-device judging (judge phone and organiser panel)',
  seat_not_found: 'multi-device judging (judge phone and organiser panel)',
  sheet_invalid: 'multi-device judging (judge phone and organiser panel)',
  sheet_not_found: 'multi-device judging (judge phone and organiser panel)',
  subject_not_found: 'multi-device judging (judge phone and organiser panel)',
  unit_confirmed: 'multi-device judging (judge phone and organiser panel)',
  unit_invalid: 'multi-device judging (judge phone and organiser panel)',
  unit_not_found: 'multi-device judging (judge phone and organiser panel)',
  unit_not_open: 'multi-device judging (judge phone and organiser panel)',
  // Seduh Sessions (20270213100000): the host's Sessions screens and the guest's phone, not the admin console.
  bad_buy: 'Seduh Sessions (host screens and guest phone)',
  bad_samples: 'Seduh Sessions (host screens and guest phone)',
  bad_score: 'Seduh Sessions (host screens and guest phone)',
  bad_tier: 'Seduh Sessions (host screens and guest phone)',
  code_clash: 'Seduh Sessions (host screens and guest phone)',
  nickname_required: 'Seduh Sessions (host screens and guest phone)',
  not_in_tier: 'Seduh Sessions (host screens and guest phone)',
  sample_not_open: 'Seduh Sessions (host screens and guest phone)',
  session_ended: 'Seduh Sessions (host screens and guest phone)',
  session_full: 'Seduh Sessions (host screens and guest phone)',
  too_fast: 'Seduh Sessions (host screens and guest phone)',
  wrong_phase: 'Seduh Sessions (host screens and guest phone)',
  // instant organiser sign-up (20270216100000): raised only inside a service-role door that the org-signup Edge Function
  // calls; the function turns any failure into "queued for review", so the console never sees it
  // the same door names an address another request is waiting on; /start/ shows it, the console never does
  slug_taken: 'instant organiser sign-up (the /start/ form translates it)',
  signup_account_changed: 'instant organiser sign-up (service-role door, answered as "queued")',
  // owner SQL only: granting a hand-picked Seduh ID badge
  badge_not_manual: 'Seduh ID badges (owner SQL grants, never the console)',
};

describe('the hint copy covers every hint the console can meet', () => {
  const all = new Set([...hintsInMigrations(), ...hintsInAdminFunction()]);

  it('reads a believable set of hints from the repository', () => {
    expect(all.size).toBeGreaterThan(30);
    for (const known of ['admin_required', 'last_owner', 'org_slug_taken', 'email_taken']) {
      expect(all.has(known)).toBe(true);
    }
  });

  it('every hint is either given words or explicitly not for the console', () => {
    const unclassified = [...all].filter(
      (hint) => !Object.hasOwn(ADMIN_ERROR_COPY, hint) && !Object.hasOwn(NOT_FOR_THE_CONSOLE, hint),
    );
    expect(unclassified).toEqual([]);
  });

  it('nothing is both given words and listed as not for the console', () => {
    expect(Object.keys(NOT_FOR_THE_CONSOLE).filter((hint) => hint in ADMIN_ERROR_COPY)).toEqual([]);
  });

  it('no stray copy for a hint that no longer exists anywhere', () => {
    expect(Object.keys(ADMIN_ERROR_COPY).filter((hint) => !all.has(hint))).toEqual([]);
  });

  it('the exclusion list names no hint that no longer exists', () => {
    expect(Object.keys(NOT_FOR_THE_CONSOLE).filter((hint) => !all.has(hint))).toEqual([]);
  });
});

describe('describeAdminError', () => {
  it.each(Object.keys(ADMIN_ERROR_COPY))('has its own plain sentence for %s', (hint) => {
    const text = describeAdminError({ hint });
    expect(text).toBe(ADMIN_ERROR_COPY[hint]);
    expect(text).not.toBe(GENERIC_ERROR);
    expect(text.length).toBeGreaterThan(10);
  });

  it('falls back to the generic sentence for an unknown, missing or non-string hint', () => {
    for (const error of [{ hint: 'new_unlisted_hint' }, {}, null, undefined, { hint: 7 }]) {
      expect(describeAdminError(error)).toBe(GENERIC_ERROR);
    }
  });

  it('never matches on message text, and never returns an inherited object property', () => {
    expect(describeAdminError({ message: 'org_slug_taken' })).toBe(GENERIC_ERROR);
    expect(describeAdminError({ hint: 'toString' })).toBe(GENERIC_ERROR);
    expect(describeAdminError({ hint: '__proto__' })).toBe(GENERIC_ERROR);
  });

  it('copy mentions no raw SQLSTATE, table or function names', () => {
    for (const text of Object.values(ADMIN_ERROR_COPY)) {
      expect(text).not.toMatch(/\b(42501|22023|23505|P0001|app\.|public\.|auth\.|rpc)\b/);
    }
  });
});

it.each([
  [
    'submission_changed',
    'That submission was changed after you opened it. Open it again and review the new version.',
  ],
  ['already_reviewed', 'That results-only submission was already reviewed.'],
  ['submission_not_found', 'That results-only submission no longer exists.'],
])('explains %s safely', (hint, message) => {
  expect(describeAdminError({ hint, message: 'private' })).toBe(message);
});
