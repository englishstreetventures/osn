-- A deletion job a replay of the deletion records after a database restore
-- holds: neither deletion sweep reads or claims it until the operator releases
-- it by its key. Two nullable columns, so no stored row changes. Two triggers
-- keep a held job's shape on insert and on update: a 32-hex key, the restore
-- point beside it, and no purge begun. A CHECK would need a copy-and-swap
-- rebuild of the table; the triggers move no rows, and no stored row holds a
-- key yet. Every statement but the two ADDs runs again safely.
ALTER TABLE `deletion_jobs` ADD `replay_hold` text;--> statement-breakpoint
ALTER TABLE `deletion_jobs` ADD `replay_since` integer;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `deletion_jobs_replay_hold_shape` BEFORE INSERT ON `deletion_jobs`
WHEN NEW.`replay_hold` IS NOT NULL AND (length(NEW.`replay_hold`) <> 32 OR NEW.`replay_hold` GLOB '*[^0-9a-f]*' OR NEW.`replay_since` IS NULL OR NEW.`purge_started_at` IS NOT NULL)
BEGIN
	SELECT RAISE(ABORT, 'a held deletion job needs a 32-hex hold key, its restore point, and no purge begun');
END;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `deletion_jobs_replay_hold_shape_update` BEFORE UPDATE OF `replay_hold`, `replay_since`, `purge_started_at` ON `deletion_jobs`
WHEN NEW.`replay_hold` IS NOT NULL AND (length(NEW.`replay_hold`) <> 32 OR NEW.`replay_hold` GLOB '*[^0-9a-f]*' OR NEW.`replay_since` IS NULL OR NEW.`purge_started_at` IS NOT NULL)
BEGIN
	SELECT RAISE(ABORT, 'a held deletion job needs a 32-hex hold key, its restore point, and no purge begun');
END;
