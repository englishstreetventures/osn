CREATE TRIGGER `weddings_tier_values` BEFORE INSERT ON `weddings`
WHEN NEW.`tier` NOT IN ('ivory', 'gold', 'crimson') OR NEW.`tier_source` NOT IN ('purchase', 'comp', 'code', 'migration')
BEGIN
	SELECT RAISE(ABORT, 'wedding tier or its source is not a known value');
END;
--> statement-breakpoint
CREATE TRIGGER `weddings_tier_values_update` BEFORE UPDATE OF `tier`, `tier_source` ON `weddings`
WHEN (NEW.`tier` NOT IN ('ivory', 'gold', 'crimson') AND NEW.`tier` IS NOT OLD.`tier`) OR (NEW.`tier_source` NOT IN ('purchase', 'comp', 'code', 'migration') AND NEW.`tier_source` IS NOT OLD.`tier_source`)
BEGIN
	SELECT RAISE(ABORT, 'wedding tier or its source is not a known value');
END;
--> statement-breakpoint
CREATE TRIGGER `wedding_hosts_role_values` BEFORE INSERT ON `wedding_hosts`
WHEN NEW.`role` NOT IN ('host', 'owner', 'editor', 'viewer', 'helper') OR NEW.`run_sheet_scope` NOT IN ('own', 'full')
BEGIN
	SELECT RAISE(ABORT, 'seat role or run sheet scope is not a known value');
END;
--> statement-breakpoint
CREATE TRIGGER `wedding_hosts_role_values_update` BEFORE UPDATE OF `role`, `run_sheet_scope` ON `wedding_hosts`
WHEN (NEW.`role` NOT IN ('host', 'owner', 'editor', 'viewer', 'helper') AND NEW.`role` IS NOT OLD.`role`) OR (NEW.`run_sheet_scope` NOT IN ('own', 'full') AND NEW.`run_sheet_scope` IS NOT OLD.`run_sheet_scope`)
BEGIN
	SELECT RAISE(ABORT, 'seat role or run sheet scope is not a known value');
END;
--> statement-breakpoint
CREATE TRIGGER `families_source_value` BEFORE INSERT ON `families`
WHEN NEW.`source` NOT IN ('import', 'manual')
BEGIN
	SELECT RAISE(ABORT, 'household source is not a known value');
END;
--> statement-breakpoint
CREATE TRIGGER `families_source_value_update` BEFORE UPDATE OF `source` ON `families`
WHEN NEW.`source` NOT IN ('import', 'manual') AND NEW.`source` IS NOT OLD.`source`
BEGIN
	SELECT RAISE(ABORT, 'household source is not a known value');
END;
--> statement-breakpoint
CREATE TRIGGER `guests_source_values` BEFORE INSERT ON `guests`
WHEN NEW.`source` NOT IN ('import', 'manual') OR NEW.`email_source` NOT IN ('guest', 'organiser_attested')
BEGIN
	SELECT RAISE(ABORT, 'guest or email source is not a known value');
END;
--> statement-breakpoint
CREATE TRIGGER `guests_source_values_update` BEFORE UPDATE OF `source`, `email_source` ON `guests`
WHEN (NEW.`source` NOT IN ('import', 'manual') AND NEW.`source` IS NOT OLD.`source`) OR (NEW.`email_source` NOT IN ('guest', 'organiser_attested') AND NEW.`email_source` IS NOT OLD.`email_source`)
BEGIN
	SELECT RAISE(ABORT, 'guest or email source is not a known value');
END;
--> statement-breakpoint
CREATE TRIGGER `tasks_due_source_value` BEFORE INSERT ON `tasks`
WHEN NEW.`due_source` NOT IN ('manual', 'template')
BEGIN
	SELECT RAISE(ABORT, 'task due date source is not a known value');
END;
--> statement-breakpoint
CREATE TRIGGER `tasks_due_source_value_update` BEFORE UPDATE OF `due_source` ON `tasks`
WHEN NEW.`due_source` NOT IN ('manual', 'template') AND NEW.`due_source` IS NOT OLD.`due_source`
BEGIN
	SELECT RAISE(ABORT, 'task due date source is not a known value');
END;
