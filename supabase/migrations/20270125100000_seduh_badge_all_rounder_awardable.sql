-- Seduh ID badges: All-Rounder becomes awardable (follow-up to 5.18.2).
--
-- Owner decision 2026-12-25: Liga Seduh counts towards All-Rounder, "recorded results in three formats". NOTHING in the rule
-- changes: app.seduh_badge_state already counts the distinct `format` values of the person's recorded rows, and
-- app.seduh_recorded_rows has accepted format 'liga_seduh' since 20270118100000_seduh_liga_profile.sql, so a published Liga
-- result is the third format beside Cup Taster and Throwdown. This migration only flips the catalogue flag, so the badge stops
-- showing as "Not awarded yet" and shows its progress ("2 of 3").
--
-- ORDER: apply AFTER 20270118100000_seduh_liga_profile (Liga on the profile), with Liga going live. Without it no Liga row can reach
-- a profile, so the badge would be awardable but only reachable through Cup Taster, Throwdown and nothing else.
-- No function, grant or policy changes.

update app.seduh_badge_defs set awardable = true where badge_key = 'all_rounder';

-- rollback:
--   update app.seduh_badge_defs set awardable = false where badge_key = 'all_rounder';
