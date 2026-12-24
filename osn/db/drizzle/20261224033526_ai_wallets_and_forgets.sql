CREATE TABLE `ai_forgets` (
	`kind` text NOT NULL,
	`id` text NOT NULL,
	`queued_at` integer NOT NULL,
	`failed_at` integer,
	CONSTRAINT `ai_forgets_pk` PRIMARY KEY(`kind`, `id`),
	CONSTRAINT "ai_forgets_kind_ck" CHECK(kind IN ('wallet', 'profile'))
);
--> statement-breakpoint
CREATE TABLE `ai_wallets` (
	`account_id` text PRIMARY KEY NOT NULL,
	`wallet_id` text NOT NULL UNIQUE,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_ai_wallets_account_id_accounts_id_fk` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE CASCADE
);
