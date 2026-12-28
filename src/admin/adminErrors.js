// Hint -> words (spec section 5). The database is the authority on what went wrong; the console only
// translates its stable `hint` into a sentence. Nothing here matches on a message: messages can change, hints
// are the contract (CONVENTIONS.md).
export const GENERIC_ERROR = 'Something went wrong. Nothing was changed. Try again.';

export const ADMIN_ERROR_COPY = Object.freeze({
  void_window_closed:
    'The provider no longer allows a cancel. Refund it in the Pocket Pay portal, then record it here.',
  override_required: 'Outside the refund policy. Enter an override reason.',
  signup_owner_required: 'Only the designated owner can decide requests.',
  link_request_closed: 'That request is no longer waiting. Refresh the list.',
  identity_claim_waiting: 'Somebody is waiting to claim these results. Decide that claim first.',
  link_request_empty: 'There is nothing to join. Reject this request.',
  identity_open_dispute: 'Decide the open dispute on these Seduh IDs first.',
  signup_closed: 'This request was decided or expired. Refresh the list.',
  signup_too_soon:
    'This email already had a login. Approve it an hour or more after the request came in.',
  signup_account_changed:
    'The login for this email changed since the request. Reject it and ask them to send it again.',
  admin_required: 'This account does not have access to the admin console.',
  admin_mfa_required: 'Verify with your authenticator app to continue.',
  admin_session_ended: 'Your session ended. Sign in again.',
  admin_self_target: 'You cannot change your own access here. Use SQL if you really need to.',
  org_name_invalid: 'The name must be 1 to 80 characters, with no hidden or control characters.',
  org_slug_invalid:
    'The link name must be 3 to 40 letters and digits, with single hyphens between them.',
  org_slug_reserved: 'That link name is reserved. Choose another.',
  org_slug_taken: 'That link name is already used by another organisation.',
  org_owner_not_found: 'No active account matches that. Check the email.',
  member_user_not_found: 'No active account matches that. Check the email.',
  email_ambiguous:
    'More than one account matches that email. Look it up in the Supabase dashboard.',
  member_exists: 'That account is already in this organisation.',
  member_not_found: 'That person is not a member of this organisation.',
  member_role_invalid: 'Choose owner or organiser.',
  org_not_found: 'That organisation no longer exists.',
  last_owner: 'An organisation must keep at least one owner. Promote another member first.',
  member_password_unset:
    'This account already belongs to an organisation, or was removed from one, so someone else may know its password. Only continue if you have confirmed that the person set their own password (tick the box), or create a fresh login instead.',
  email_taken: 'That email already has an account. Choose "Use an existing account" instead.',
  account_record_failed:
    'The login could not be recorded, so it was removed. Nothing was changed. Try again.',
  account_stranded:
    'The login was created but could not be recorded or removed. Note the email and ask the operator to look at it.',
  tier_invalid: 'Choose Per-event or Annual. The Community plan needs no grant.',
  source_invalid: 'That kind of grant is not allowed here.',
  note_invalid: 'The note is too long, or has characters that are not plain text.',
  window_invalid:
    'The dates do not work. A Per-event plan is five days in Brunei time that include the competition date, and an end must be in the future.',
  event_grant_tier_invalid: 'A plan for one event is always a Per-event plan.',
  event_not_found: 'That event is not in this organisation any more.',
  event_date_required:
    'This event has no date, so a five-day plan cannot be placed around it. Set its date first.',
  grant_exists: 'That event already has a plan that is still running.',
  reason_required: 'Give a reason. It is logged.',
  seduh_number_unknown: 'No Seduh ID has that number.',
  reason_too_long: 'The reason is too long (500 characters at most).',
  grant_not_found: 'That plan no longer exists.',
  grant_revoked: 'That plan was revoked, so it cannot be extended.',
  grant_open_ended: 'That plan has no end, so there is nothing to extend.',
  already_extended: 'That plan was already extended. Extend the latest one.',
  enforced_invalid: 'Say whether the key is on or off.',
  confirm_mismatch:
    'The number of affected organisations changed since the preview. Preview again before turning the key on.',
  entitlement_key_unknown: 'That key does not exist.',
  entitlement_key_not_cap: 'That key has no limit.',
  snapshot_absent:
    'That event has not gone live yet, so its plan has not been fixed and there is nothing to raise.',
  snapshot_downgrade: 'An event’s plan only goes up. Its plan is already as high as it can be.',
  amount_required: 'Write the amount and reference of the payment.',
  amount_too_long: 'The payment note is too long (200 characters at most).',
  weeks_out_of_range: 'That number of weeks is not allowed. Reload the page.',
  category_invalid: 'That filter is not one the audit log knows. Reload the page.',
  feed_not_queued: 'That podium is no longer waiting. Refresh the list.',
  seduh_feed_console_off:
    'Approving from the console is switched off. The owner turns it on in SQL.',
  seduh_feed_mode_off: 'The Seduh ID feed is off, so nothing can be approved.',
  feed_plan_changed:
    'The people on this podium changed since the preview. Nothing was done. Open Approve again.',
  edge_gate_required: 'Approve only works through the admin page. Reload the page and try again.',
  edge_gate_unset: 'Approve is not set up yet: the owner has not stored the edge key.',
  access_required: 'Your Cloudflare sign-in ended. Reload the page, sign in, and try again.',
  login_required: 'Your console session is missing. Sign in again.',
  not_configured: 'Approve is not set up on the server yet.',
  bad_origin: 'Approve was refused because the request did not come from this page.',
  method_not_allowed: 'Approve was refused. Reload the page and try again.',
  bad_request:
    'Approve was refused because the request was not valid. Reload the page and try again.',
  upstream_unreachable:
    'The server could not be reached, so this may not have been done. Refresh the list before trying again.',
  identity_not_found: 'No open item matches that person. Refresh the list.',
  identity_self_merge: 'A Seduh ID cannot be merged into itself.',
  identity_cycle: 'One of those was already merged. Refresh the list.',
  identity_opted_out: 'An opted-out Seduh ID is never merged.',
  identity_both_claimed: 'Both are claimed accounts. Merging accounts is owner SQL (runbook).',
  identity_merged_claimed:
    'The side to be merged away holds an account or a reserved number. That is owner SQL (runbook).',
  identity_open_request: 'Finish the open privacy request for this person first.',
  identity_not_candidate: 'That pair is no longer a merge candidate. Refresh the list.',
  identity_account_open:
    'This person still has an open account. The owner closes it in SQL first (runbook), then complete the request.',
  person_not_found: 'That link is no longer there. Refresh the page.',
  not_linked: 'That person is not linked to a Seduh ID any more.',
  dispute_not_found: 'That dispute no longer exists. Refresh the list.',
  dispute_link_open:
    'This person is still linked to someone entered in that event. Open them, unlink that organisation, then decide again.',
  dispute_closed: 'That dispute was already decided. Refresh the list.',
  decision_invalid: 'Choose approve or reject.',
  submission_not_found: 'That results-only submission no longer exists.',
  status_invalid:
    'That is not a list this screen can show. Pick submitted, approved, rejected or withdrawn.',
  submission_changed:
    'That submission was changed after you opened it. Open it again and review the new version.',
  already_reviewed: 'That results-only submission was already reviewed.',
  outcome_invalid: 'Choose one of the two decisions.',
  kind_invalid: 'Choose the kind of request.',
  received_in_future: 'The received date cannot be in the future.',
  request_not_found: 'That request no longer exists. Refresh the list.',
  request_closed: 'That request is already finished. Refresh the list.',
  link_revoked:
    'The organiser cancelled this person’s link while the claim waited. Reject the claim.',
  identity_unavailable: 'That Seduh ID can no longer be claimed. Reject the claim.',
  identity_claimed: 'That Seduh ID has already been claimed by someone else. Reject the claim.',
  refusal_not_found: 'That refused claim is gone or too old. Refresh the list.',
  refusal_closed:
    'That claim is no longer stuck: the link ended, the ID was claimed or a claim is waiting. Refresh the list.',
  email_in_use:
    'That email is already on another person in this organisation. Ask the organiser to sort out the duplicate first.',
  login_unconfirmed: 'The login email was never confirmed, so it cannot be accepted.',
  nothing_to_change:
    'No roster email in this organisation needs changing. The email may sit with another organisation: ask that organiser.',
  step_invalid: 'That step is not allowed. Reload the page.',
  account_state_unknown:
    'We could not confirm whether the login was created. Look the email up before trying again.',
});

export function describeAdminError(error) {
  const hint = error?.hint;
  return typeof hint === 'string' && Object.hasOwn(ADMIN_ERROR_COPY, hint)
    ? ADMIN_ERROR_COPY[hint]
    : GENERIC_ERROR;
}
