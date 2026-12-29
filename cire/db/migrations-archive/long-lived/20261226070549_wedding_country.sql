-- The country a couple is based in, as an ISO 3166 code, or NULL. The API holds
-- the list of codes; the CHECK holds only the shape.
--
-- The setup page that asks for it comes between partner and month, so the two
-- triggers that hold the step list are made again with it. No stored step
-- changes, and a Worker from before this file reads and writes as it did.
ALTER TABLE `weddings` ADD `country` text CONSTRAINT `weddings_country_ck` CHECK(country IS NULL OR country GLOB '[A-Z][A-Z]');
--> statement-breakpoint
DROP TRIGGER `weddings_onboarding_step_known`;
--> statement-breakpoint
CREATE TRIGGER `weddings_onboarding_step_known` BEFORE INSERT ON `weddings`
WHEN NEW.`onboarding_step` NOT IN ('partner', 'country', 'month', 'size', 'plan')
BEGIN
	SELECT RAISE(ABORT, 'wedding onboarding step is not a known step');
END;
--> statement-breakpoint
DROP TRIGGER `weddings_onboarding_step_known_update`;
--> statement-breakpoint
CREATE TRIGGER `weddings_onboarding_step_known_update` BEFORE UPDATE OF `onboarding_step` ON `weddings`
WHEN NEW.`onboarding_step` IS NOT OLD.`onboarding_step` AND NEW.`onboarding_step` NOT IN ('partner', 'country', 'month', 'size', 'plan')
BEGIN
	SELECT RAISE(ABORT, 'wedding onboarding step is not a known step');
END;
