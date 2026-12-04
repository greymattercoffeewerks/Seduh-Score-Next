# Organiser results note: spec

_Status: built 2026-12-04 (PR into `dev`). Drafted 2026-11-29; the owner answered the three open questions on 2026-11-29 (all yes, as recommended; see section 8). A `security-reviewer` pass on the migration is needed before it ships._

## 1. The problem, in one example

Throwdown Vol 3's final was played as a 3-way. The public result shows "Note from the organisers: Final played as a 3-way, per the organisers." That note exists only because it was written into the published row by SQL.

`publish_event_results` is an upsert that sets `payload = excluded.payload`. The "Update published results" button rebuilds the payload from the bracket (`buildThrowdownPayload`, `buildCupTasterPayload`), and the rebuilt payload has no `organiserNote`. So the next republish silently deletes the note. There is also no screen to set one (CHANGELOG 4.34.1: "No organiser screen sets it yet").

## 2. Decision: the note lives in its own column, not in the payload

Anything inside `payload` is overwritten on republish. So the note is stored next to the payload and merged into it by the database.

**Migration (forward-only, with a tested rollback block):**

- `public_results` gains `organiser_note text`, `organiser_note_by uuid references auth.users(id)`, `organiser_note_at timestamptz`.
- `check (organiser_note is null or char_length(organiser_note) between 1 and 300)`.
- Backfill: `update public_results set organiser_note = payload->>'organiserNote'` where that is a non-empty string (this keeps the live Vol 3 note). `organiser_note_by` stays null for backfilled rows.
- `app.stamp_public_results_org()` (the existing BEFORE INSERT OR UPDATE trigger that already rewrites `payload`) also does: remove `organiserNote` from the incoming payload, then add it back from `new.organiser_note` when that is not null. Because the trigger runs on every write, the note survives any republish, and a publisher can no longer plant a note by putting it in the payload. A stale `organiserNote` sent in a payload is simply dropped.
- Nothing changes for readers. The public archive, the sheet, the story card and the Seduh ID feed still read `payload.organiserNote`, and `organiserNoteFor()` still trims and cuts to 300.
- Republish (`on conflict do update set payload, published_at, published_by`) never mentions the new columns, so they are untouched. The auto-publish tick (`archive_tick`) only inserts when no row exists, so it starts with no note.

**New RPC `public.set_results_note(p_org_id uuid, p_event_id uuid, p_note text)`**, same posture as its siblings (SECURITY INVOKER, `set search_path = ''`, execute revoked from public, granted to authenticated and service_role):

1. `p_org_id` null or not equal to `app.org_id_for_event(p_event_id)` gives the same "not found" error as `publish_event_results` (no way to tell a wrong org from a missing event).
2. No `public_results` row for the event: error with hint `results_not_published`.
3. Note cleaning, in SQL (never trust the client): trim; collapse CR/LF and tabs to one space; reject other control characters and the invisible text-direction characters (the same set `cleanOrgName` removes); empty after cleaning means "remove the note" (sets all three columns to null); more than 300 characters is refused with hint `note_too_long` (not silently cut).
4. `update public.public_results set organiser_note = ..., organiser_note_by = auth.uid(), organiser_note_at = now() where event_id = p_event_id and org_id = p_org_id`. The trigger then re-merges the payload. `published_at` is not changed (a note is not a republish).
5. Returns `{ note, noteAt }`.

**What the note can and cannot do.** It is text on the public page. It cannot change a place, a score, a name or who is on the podium: the trigger writes one key and only from the column, and no competition table is touched. The server stays the sole authority on results. A test event cannot have a row, so it cannot have a note.

## 3. The screen

A "Note from the organisers" section **inside the existing "Public results" card**, shown only when the result is published. Mount it from one shared component, `src/core/resultsNoteSection.js` (format-agnostic, takes `{ orgId, eventId, note, signal, client }`), used by Throwdown's `publishCard.js` and Cup Taster's report card. A new format gets it by mounting the same section. `core/publicResults.js` gains `setResultsNote()` (the RPC wrapper) and `findPublishedResultForEvent` also returns the three note columns.

Mockups (real PDS tokens; the page that made them is in the project files, `design/results-note/mockup.html`; images in `design/results-note/`): `360-day.png`, `360-night.png`, `desk-day.png`, `desk-night.png`. Checked: no sideways scroll at 360px, both surfaces.

| State                    | What the person sees                                                                                                                                                                                                                         |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. Published, no note    | Hint line ("Optional. One short line shown with the results, for example if a round was played differently. It never changes any place or score.") and an **Add a note** button.                                                             |
| B. Editing               | Labelled textarea (max 300), live counter "43 / 300", "How it will look" preview using the public wording, **Cancel** and **Save note**. Counter is tied to the field with `aria-describedby`. Save is disabled while empty and not changed. |
| C. Saved                 | The note in a read-only box, "Shown on the public results. Kept when you update the results. Removed if you unpublish.", **Edit note** and **Remove note**, and a polite status line "Note saved. It is on the public results now."          |
| D. Unpublish with a note | Unpublish asks first: "This also deletes the note from the organisers. If you publish again later, you will need to write it again." Buttons **Keep published** and **Unpublish and delete note**. With no note, Unpublish works as today.   |
| Not published            | The section is not shown. One line instead: "You can add a note from the organisers once the results are published."                                                                                                                         |
| Test event               | Section not shown (the card already says test events are never published).                                                                                                                                                                   |

Behaviour:

- Saving is its own action. It does not need "Update published results" and does not touch the standings, so a note can be added without republishing anything.
- Pressing "Update published results" keeps the note (this is the fix). The success line adds "Your note was kept." when one exists.
- Errors use the card's existing `describePublishError` path with plain words: `results_not_published` ("Publish the results first."), `note_too_long` ("Keep it to 300 characters."), a rejected character ("The note has a character that cannot be shown. Remove it and try again."). Focus moves to the status region on an error, as the card does now.
- A person who opens the card in two tabs: last save wins; the note is one value, not a history.
- Remove note asks nothing (it is easy to type again) and reads "Note removed."
- Accessibility: tap targets 44px, no placeholder-only label, focus returns to the button that opened the editor, textarea is `maxlength=300` for typing but the server is the check, reduced motion has nothing to respect (no animation).
- Copy is plain and uses the existing phrase "Note from the organisers", so what they type is what the public sees under that heading.

## 4. Tests the build must include

- pgTAP: republish keeps the note; republish with `organiserNote` in the payload does not change it; a non-member gets zero rows and the standard refusal from `set_results_note` (add to the `041` RPC matrix; the column is on an existing tenant table, so `040` needs no new entry); another organisation's event id gets the same "not found"; unpublished event refused; 301 characters refused; control and bidi characters refused; whitespace-only removes; backfill moves an existing `organiserNote`; unpublish then publish gives no note; rollback block verified in a transaction.
- Unit: the shared section (all states above, counter, error words, focus), `setResultsNote` wrapper, both mounts.
- Playwright (run locally before the PR is ready): publish, add a note, republish, the public archive still shows it, at 360px.

## 5. Review gates

`security-reviewer` (new RPC plus a trigger change on an anon-readable table: hard gate, with the independent check), `schema-guardian` (constraint, rollback), `ui-accessibility-reviewer` at 360px, `module-boundary-checker` (the shared section sits in `core/` and names no format), `test-auditor`, `code-reviewer`. No scoring code changes, so no `scoring-auditor`.

## 6. Known limits to hand the reviewer

- An organisation member can already write `public_results` directly through the table grant (RLS limits it to their own organisation). They could set `organiser_note` that way, skipping the RPC's cleaning, though the length check constraint still applies. That is the same trust as editing `payload` today. Option to close it: move the note write into a SECURITY DEFINER path and revoke direct update. The reviewer should decide; this spec does not assume it.
- The note has an editor and a time, but no edit history. A public statement can be changed quietly. See open question 2.

## 7. Not in this change

Notes on a single placing or competitor, rich text or links, a note on unpublished events, a note on the live audience screens, a translated note.

## 8. Decisions (owner, 2026-11-29: yes to all three)

1. **Unpublish deletes the note** (the row goes). Recommended: yes, with the warning in state D. The alternative is a side table that keeps the note across unpublish, which is more code for a rare case.
2. **Edit history.** Recommended: show a small "Updated <date>" under the note on the public page, using `organiser_note_at`, so a changed note is visibly dated. The alternative is no date and no history (simplest, and a quiet edit is invisible).
3. **Who may write it.** Recommended: any member of the organisation, as for publishing today. Alternative: owner and admin roles only.
