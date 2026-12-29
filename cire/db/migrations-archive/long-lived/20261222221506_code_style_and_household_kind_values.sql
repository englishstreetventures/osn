-- Hold the value sets of a wedding's code style and a household's kind in the
-- database. A row already stored is not read or written; an update that leaves
-- the value as it is passes, and NULL is left to each column's NOT NULL.
CREATE TRIGGER `weddings_code_style_value` BEFORE INSERT ON `weddings`
WHEN NEW.`code_style` NOT IN ('simple', 'secure')
BEGIN
	SELECT RAISE(ABORT, 'wedding code style is not a known value');
END;
--> statement-breakpoint
CREATE TRIGGER `weddings_code_style_value_update` BEFORE UPDATE OF `code_style` ON `weddings`
WHEN NEW.`code_style` NOT IN ('simple', 'secure') AND NEW.`code_style` IS NOT OLD.`code_style`
BEGIN
	SELECT RAISE(ABORT, 'wedding code style is not a known value');
END;
--> statement-breakpoint
CREATE TRIGGER `families_kind_value` BEFORE INSERT ON `families`
WHEN NEW.`kind` NOT IN ('guest', 'host')
BEGIN
	SELECT RAISE(ABORT, 'household kind is not a known value');
END;
--> statement-breakpoint
CREATE TRIGGER `families_kind_value_update` BEFORE UPDATE OF `kind` ON `families`
WHEN NEW.`kind` NOT IN ('guest', 'host') AND NEW.`kind` IS NOT OLD.`kind`
BEGIN
	SELECT RAISE(ABORT, 'household kind is not a known value');
END;
