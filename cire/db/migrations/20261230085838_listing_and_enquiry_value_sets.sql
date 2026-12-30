CREATE TRIGGER `directory_vendors_listed_value` BEFORE INSERT ON `directory_vendors`
WHEN NEW.`listed` NOT IN ('draft', 'live')
BEGIN
	SELECT RAISE(ABORT, 'listing state is not a known value');
END;
--> statement-breakpoint
CREATE TRIGGER `directory_vendors_listed_value_update` BEFORE UPDATE OF `listed` ON `directory_vendors`
WHEN NEW.`listed` NOT IN ('draft', 'live') AND NEW.`listed` IS NOT OLD.`listed`
BEGIN
	SELECT RAISE(ABORT, 'listing state is not a known value');
END;
--> statement-breakpoint
CREATE TRIGGER `vendor_enquiries_status_value` BEFORE INSERT ON `vendor_enquiries`
WHEN NEW.`status` NOT IN ('open', 'quoted', 'closed')
BEGIN
	SELECT RAISE(ABORT, 'enquiry status is not a known value');
END;
--> statement-breakpoint
CREATE TRIGGER `vendor_enquiries_status_value_update` BEFORE UPDATE OF `status` ON `vendor_enquiries`
WHEN NEW.`status` NOT IN ('open', 'quoted', 'closed') AND NEW.`status` IS NOT OLD.`status`
BEGIN
	SELECT RAISE(ABORT, 'enquiry status is not a known value');
END;
