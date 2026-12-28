CREATE TABLE `profile_apps` (
	`id` text PRIMARY KEY NOT NULL,
	`profile_id` text NOT NULL,
	`app` text NOT NULL,
	`scope` text,
	`enabled_at` integer NOT NULL,
	`disabled_at` integer,
	CONSTRAINT `fk_profile_apps_profile_id_users_id_fk` FOREIGN KEY (`profile_id`) REFERENCES `users`(`id`) ON DELETE CASCADE,
	CONSTRAINT `profile_apps_profile_app_uq` UNIQUE(`profile_id`,`app`)
);
--> statement-breakpoint
ALTER TABLE `oauth_clients` ADD `app` text CONSTRAINT `oauth_clients_app_ck` CHECK(app IS NULL OR (app IN ('pulse', 'zap', 'cire') AND is_first_party = 1));--> statement-breakpoint
CREATE UNIQUE INDEX `oauth_clients_app_idx` ON `oauth_clients` (`app`);--> statement-breakpoint
CREATE INDEX `oauth_consents_profile_idx` ON `oauth_consents` (`profile_id`);--> statement-breakpoint
UPDATE `oauth_clients` SET `app` = 'cire' WHERE `client_id` = 'cid_cire' AND `is_first_party` = 1;
--> statement-breakpoint
INSERT INTO `profile_apps` (`id`, `profile_id`, `app`, `scope`, `enabled_at`, `disabled_at`)
SELECT 'pap_' || lower(hex(randomblob(6))), `m`.`id`, coalesce(`c`.`app`, `o`.`client_id`), `o`.`scope`, `o`.`granted_at`, NULL
FROM `oauth_consents` AS `o`
JOIN `users` AS `m` ON `m`.`account_id` = `o`.`account_id` AND `m`.`is_default` = 1
LEFT JOIN `oauth_clients` AS `c` ON `c`.`client_id` = `o`.`client_id`
WHERE `o`.`revoked_at` IS NULL AND (`c`.`is_first_party` = 1 OR `o`.`profile_id` = `m`.`id`)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO `profile_apps` (`id`, `profile_id`, `app`, `scope`, `enabled_at`, `disabled_at`)
SELECT 'pap_' || lower(hex(randomblob(6))), `m`.`id`, `e`.`app`, NULL, min(`e`.`joined_at`), NULL
FROM `app_enrollments` AS `e`
JOIN `users` AS `m` ON `m`.`account_id` = `e`.`account_id` AND `m`.`is_default` = 1
WHERE `e`.`left_at` IS NULL OR EXISTS (
	SELECT 1 FROM `deletion_jobs` AS `j`,
		json_each(CASE WHEN json_valid(`j`.`restore`) THEN `j`.`restore` ELSE '{}' END, '$.enrollments') AS `r`
	WHERE `j`.`account_id` = `e`.`account_id` AND `j`.`soft_deleted_at` = `e`.`left_at` AND `r`.`value` = `e`.`id`
)
GROUP BY `m`.`id`, `e`.`app`
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO `profile_apps` (`id`, `profile_id`, `app`, `scope`, `enabled_at`, `disabled_at`)
SELECT 'pap_' || lower(hex(randomblob(6))), `u`.`id`, coalesce(`c`.`app`, `o`.`client_id`), `o`.`scope`, `o`.`granted_at`, `o`.`revoked_at`
FROM `oauth_consents` AS `o`
LEFT JOIN `oauth_clients` AS `c` ON `c`.`client_id` = `o`.`client_id`
JOIN `users` AS `u` ON `u`.`account_id` = `o`.`account_id`
	AND CASE WHEN `c`.`is_first_party` = 1 THEN `u`.`is_default` = 1 ELSE `u`.`id` = `o`.`profile_id` END
WHERE `o`.`revoked_at` IS NOT NULL
ON CONFLICT DO NOTHING;
