-- Hold the value sets of a reply's status and consent source in the database.
-- A row already stored is not read or written; an update that leaves the value
-- as it is passes, and NULL is left to each column's NOT NULL.
CREATE TRIGGER `rsvps_status_value` BEFORE INSERT ON `rsvps`
WHEN NEW.`status` NOT IN ('attending', 'declined', 'maybe')
BEGIN
	SELECT RAISE(ABORT, 'rsvp status is not a known value');
END;
--> statement-breakpoint
CREATE TRIGGER `rsvps_status_value_update` BEFORE UPDATE OF `status` ON `rsvps`
WHEN NEW.`status` NOT IN ('attending', 'declined', 'maybe') AND NEW.`status` IS NOT OLD.`status`
BEGIN
	SELECT RAISE(ABORT, 'rsvp status is not a known value');
END;
--> statement-breakpoint
CREATE TRIGGER `rsvps_consent_source_value` BEFORE INSERT ON `rsvps`
WHEN NEW.`consent_source` NOT IN ('guest', 'organiser_attested', 'inviter_attested')
BEGIN
	SELECT RAISE(ABORT, 'rsvp consent source is not a known value');
END;
--> statement-breakpoint
CREATE TRIGGER `rsvps_consent_source_value_update` BEFORE UPDATE OF `consent_source` ON `rsvps`
WHEN NEW.`consent_source` NOT IN ('guest', 'organiser_attested', 'inviter_attested') AND NEW.`consent_source` IS NOT OLD.`consent_source`
BEGIN
	SELECT RAISE(ABORT, 'rsvp consent source is not a known value');
END;
