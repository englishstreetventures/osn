-- Hold the value sets of a change's status and kind in the database. A row
-- already stored is not read or written, and an update that leaves the value as
-- it is passes.
CREATE TRIGGER `imports_status_value` BEFORE INSERT ON `imports`
WHEN NEW.`status` NOT IN ('preview', 'applied', 'reverted')
BEGIN
	SELECT RAISE(ABORT, 'import status is not a known value');
END;
--> statement-breakpoint
CREATE TRIGGER `imports_status_value_update` BEFORE UPDATE OF `status` ON `imports`
WHEN NEW.`status` NOT IN ('preview', 'applied', 'reverted') AND NEW.`status` IS NOT OLD.`status`
BEGIN
	SELECT RAISE(ABORT, 'import status is not a known value');
END;
--> statement-breakpoint
CREATE TRIGGER `imports_kind_value` BEFORE INSERT ON `imports`
WHEN NEW.`kind` NOT IN ('import', 'editor')
BEGIN
	SELECT RAISE(ABORT, 'import kind is not a known value');
END;
--> statement-breakpoint
CREATE TRIGGER `imports_kind_value_update` BEFORE UPDATE OF `kind` ON `imports`
WHEN NEW.`kind` NOT IN ('import', 'editor') AND NEW.`kind` IS NOT OLD.`kind`
BEGIN
	SELECT RAISE(ABORT, 'import kind is not a known value');
END;
