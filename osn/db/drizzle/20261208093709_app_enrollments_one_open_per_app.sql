-- At most one open enrolment per account and app, held by making
-- `app_enrollments_active_idx` a partial unique index.
--
-- The index cannot be built over two open rows of one account and app, so
-- the statements before it settle the rows first, without anyone reading
-- them. Where an account holds several open rows of one app, all but its
-- earliest (by `joined_at`, then `id`) close now. Where a pending
-- deletion's restore record (`deletion_jobs.restore`, `$.enrollments`) lists
-- several rows of one app still closed at its `soft_deleted_at`, all but the
-- earliest of those listed rows move one second past that time: the
-- deletion's cancel reopens only listed rows still closed at that time, so it
-- reopens one per app, the one this keeps, and never meets the index. A row
-- the record does not list is never moved, nor chosen. Every other row is
-- untouched.
--
-- The Worker this release replaces checks for an open row and inserts in two
-- statements; until this release replaces it, a join that loses that race
-- meets the index and is refused with nothing stored, and the app asks again.
UPDATE `app_enrollments` SET `left_at` = CAST(strftime('%s', 'now') AS INTEGER)
WHERE `left_at` IS NULL
	AND `id` <> (
		SELECT `kept`.`id` FROM `app_enrollments` AS `kept`
		WHERE `kept`.`account_id` = `app_enrollments`.`account_id`
			AND `kept`.`app` = `app_enrollments`.`app`
			AND `kept`.`left_at` IS NULL
		ORDER BY `kept`.`joined_at`, `kept`.`id`
		LIMIT 1
	);--> statement-breakpoint
UPDATE `app_enrollments` SET `left_at` = `left_at` + 1
WHERE `left_at` = (
		SELECT `job`.`soft_deleted_at` FROM `deletion_jobs` AS `job`
		WHERE `job`.`account_id` = `app_enrollments`.`account_id`
	)
	AND `id` IN (
		SELECT `listed`.`value`
		FROM `deletion_jobs` AS `job`, json_each(`job`.`restore`, '$.enrollments') AS `listed`
		WHERE `job`.`account_id` = `app_enrollments`.`account_id`
	)
	AND `id` <> (
		SELECT `kept`.`id` FROM `app_enrollments` AS `kept`
		WHERE `kept`.`account_id` = `app_enrollments`.`account_id`
			AND `kept`.`app` = `app_enrollments`.`app`
			AND `kept`.`left_at` = `app_enrollments`.`left_at`
			AND `kept`.`id` IN (
				SELECT `listed`.`value`
				FROM `deletion_jobs` AS `job`, json_each(`job`.`restore`, '$.enrollments') AS `listed`
				WHERE `job`.`account_id` = `kept`.`account_id`
			)
		ORDER BY `kept`.`joined_at`, `kept`.`id`
		LIMIT 1
	);--> statement-breakpoint
DROP INDEX `app_enrollments_active_idx`;--> statement-breakpoint
CREATE UNIQUE INDEX `app_enrollments_active_idx` ON `app_enrollments` (`account_id`,`app`) WHERE "app_enrollments"."left_at" IS NULL;
