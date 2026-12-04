-- When a web session's profile columns (handle, display name, avatar) were
-- last taken from OSN: sign-in, or the refresh the session probe makes once
-- they are five minutes old. Nullable: a row written before this column reads
-- as never checked, and the next probe refreshes it. A Worker from before this
-- column does not name it, so its inserts leave it NULL.
ALTER TABLE `pulse_web_sessions` ADD `profile_checked_at` integer;