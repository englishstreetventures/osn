-- The month a wedding is in, in place of its date, and how far its couple is
-- through setup. Each month comes from the date, and stays empty where the date
-- is not one. Open starter tasks are re-dated once, from the wedding's first
-- event in or after its month, or else from the month's 1st.
--
-- Every new column is nullable and wedding_date stays, kept in step by the two
-- triggers at the end, so a Worker before this file reads and writes as it did.
--
-- The step list is a trigger pair, not a CHECK, so a later file can widen it
-- without rebuilding weddings.
ALTER TABLE `weddings` ADD `wedding_month` text CONSTRAINT `weddings_wedding_month_ck` CHECK(wedding_month IS NULL OR wedding_month GLOB '[0-9][0-9][0-9][0-9]-0[1-9]' OR wedding_month GLOB '[0-9][0-9][0-9][0-9]-1[0-2]');
--> statement-breakpoint
ALTER TABLE `weddings` ADD `onboarding_step` text;
--> statement-breakpoint
ALTER TABLE `weddings` ADD `onboarding_completed_at` integer CONSTRAINT `weddings_onboarding_completed_ck` CHECK(onboarding_completed_at IS NULL OR onboarding_step IS NOT NULL);
--> statement-breakpoint
UPDATE `weddings` SET `wedding_month` = substr(`wedding_date`, 1, 7) WHERE date(substr(`wedding_date`, 1, 7) || '-01') = substr(`wedding_date`, 1, 7) || '-01';
--> statement-breakpoint
UPDATE `tasks` SET `due_at` = date(coalesce(
	(SELECT min(substr(due_event.start_at, 1, 10)) FROM `events` due_event JOIN `weddings` due_wedding ON due_wedding.id = due_event.wedding_id
		WHERE due_event.wedding_id = `tasks`.`wedding_id`
		AND date(substr(due_event.start_at, 1, 10)) = substr(due_event.start_at, 1, 10)
		AND (due_wedding.wedding_month IS NULL OR substr(due_event.start_at, 1, 10) >= due_wedding.wedding_month || '-01')),
	(SELECT month_wedding.wedding_month || '-01' FROM `weddings` month_wedding WHERE month_wedding.id = `tasks`.`wedding_id`)
), `due_offset_days` || ' days') WHERE `due_source` = 'template' AND `status` = 'open' AND `due_offset_days` IS NOT NULL;
--> statement-breakpoint
CREATE TRIGGER `weddings_onboarding_step_known` BEFORE INSERT ON `weddings`
WHEN NEW.`onboarding_step` NOT IN ('partner', 'month', 'size', 'plan')
BEGIN
	SELECT RAISE(ABORT, 'wedding onboarding step is not a known step');
END;
--> statement-breakpoint
CREATE TRIGGER `weddings_onboarding_step_known_update` BEFORE UPDATE OF `onboarding_step` ON `weddings`
WHEN NEW.`onboarding_step` IS NOT OLD.`onboarding_step` AND NEW.`onboarding_step` NOT IN ('partner', 'month', 'size', 'plan')
BEGIN
	SELECT RAISE(ABORT, 'wedding onboarding step is not a known step');
END;
--> statement-breakpoint
-- For one release a Worker before this file may still serve, or serve again
-- after a rollback. These two keep the old date and the month in step, until
-- englishstreetventures/osn#2979 drops them with the date.
CREATE TRIGGER `weddings_date_sets_month` AFTER UPDATE OF `wedding_date` ON `weddings`
WHEN NEW.`wedding_date` IS NOT OLD.`wedding_date` AND substr(NEW.`wedding_date`, 1, 7) IS NOT NEW.`wedding_month`
BEGIN
	UPDATE `weddings` SET `wedding_month` = iif(date(substr(NEW.`wedding_date`, 1, 7) || '-01') = substr(NEW.`wedding_date`, 1, 7) || '-01', substr(NEW.`wedding_date`, 1, 7), NULL) WHERE `id` = NEW.`id`;
END;
--> statement-breakpoint
CREATE TRIGGER `weddings_month_sets_date` AFTER UPDATE OF `wedding_month` ON `weddings`
WHEN NEW.`wedding_month` IS NOT OLD.`wedding_month` AND substr(NEW.`wedding_date`, 1, 7) IS NOT NEW.`wedding_month`
BEGIN
	UPDATE `weddings` SET `wedding_date` = NEW.`wedding_month` || '-01' WHERE `id` = NEW.`id`;
END;
