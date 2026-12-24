-- The main profile is the account's oldest: lowest `created_at`, then lowest
-- `id`. `is_default` marks it.
--
-- An account whose main profile is another is settled here, without anyone
-- reading the rows. The first statement clears the mark on a main profile
-- that is not the oldest, the second puts it on every oldest profile without
-- it. They run in that order because `users_one_default_per_account` refuses
-- a second mark. An account whose main profile is its oldest is untouched.
UPDATE `users` SET `is_default` = 0
WHERE `is_default` = 1
	AND `id` <> (
		SELECT `oldest`.`id` FROM `users` AS `oldest`
		WHERE `oldest`.`account_id` = `users`.`account_id`
		ORDER BY `oldest`.`created_at`, `oldest`.`id`
		LIMIT 1
	);--> statement-breakpoint
UPDATE `users` SET `is_default` = 1
WHERE `is_default` = 0
	AND `id` = (
		SELECT `oldest`.`id` FROM `users` AS `oldest`
		WHERE `oldest`.`account_id` = `users`.`account_id`
		ORDER BY `oldest`.`created_at`, `oldest`.`id`
		LIMIT 1
	);
