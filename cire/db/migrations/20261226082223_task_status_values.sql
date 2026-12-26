-- Hold the value set of a checklist task's status in the database. A row already
-- stored is not read or written, and an update that leaves the value as it is
-- passes.
CREATE TRIGGER `tasks_status_value` BEFORE INSERT ON `tasks`
WHEN NEW.`status` NOT IN ('open', 'done')
BEGIN
	SELECT RAISE(ABORT, 'task status is not a known value');
END;
--> statement-breakpoint
CREATE TRIGGER `tasks_status_value_update` BEFORE UPDATE OF `status` ON `tasks`
WHEN NEW.`status` NOT IN ('open', 'done') AND NEW.`status` IS NOT OLD.`status`
BEGIN
	SELECT RAISE(ABORT, 'task status is not a known value');
END;
