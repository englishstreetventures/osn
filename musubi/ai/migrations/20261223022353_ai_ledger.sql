CREATE TABLE `calls` (
	`product` text NOT NULL,
	`call_id` text NOT NULL,
	`attempt` text NOT NULL,
	`paid_by` text NOT NULL,
	`feature` text NOT NULL,
	`model` text NOT NULL,
	`profile_id` text,
	`group_id` text,
	`fund_id` text NOT NULL,
	`permission_id` text,
	`free` integer NOT NULL,
	`free_owner` text,
	`held` integer NOT NULL,
	`charged` integer DEFAULT 0 NOT NULL,
	`counted` integer DEFAULT 0 NOT NULL,
	`input_tokens` integer,
	`output_tokens` integer,
	`outcome` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `calls_pk` PRIMARY KEY(`product`, `call_id`),
	CONSTRAINT "calls_paid_by_check" CHECK("paid_by" IN ('included', 'own', 'shared')),
	CONSTRAINT "calls_free_check" CHECK("free" IN (0, 1)),
	CONSTRAINT "calls_outcome_check" CHECK("outcome" IN ('open', 'ok', 'declined', 'unavailable', 'expired'))
);
--> statement-breakpoint
CREATE TABLE `day_spend` (
	`day` integer PRIMARY KEY,
	`spent` integer NOT NULL,
	`free_spent` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `free_use` (
	`product` text NOT NULL,
	`profile_id` text NOT NULL,
	`spent` integer NOT NULL,
	CONSTRAINT `free_use_pk` PRIMARY KEY(`product`, `profile_id`)
);
--> statement-breakpoint
CREATE TABLE `fund_changes` (
	`source` text PRIMARY KEY NOT NULL,
	`fund_id` text NOT NULL,
	`amount` integer NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_fund_changes_fund_id_funds_id_fk` FOREIGN KEY (`fund_id`) REFERENCES `funds`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `funds` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`wallet_id` text,
	`product` text,
	`group_id` text,
	`amount` integer NOT NULL,
	`starts_at` integer,
	`ends_at` integer,
	`free` integer NOT NULL,
	`owner_profile` text,
	`as_of` integer,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_funds_wallet_id_wallets_id_fk` FOREIGN KEY (`wallet_id`) REFERENCES `wallets`(`id`) ON DELETE CASCADE,
	CONSTRAINT "funds_kind_check" CHECK("kind" IN ('plan', 'credits', 'included')),
	CONSTRAINT "funds_free_check" CHECK("free" IN (0, 1)),
	CONSTRAINT "funds_holder_check" CHECK(("kind" = 'included' AND "product" IS NOT NULL AND "group_id" IS NOT NULL AND "wallet_id" IS NULL) OR ("kind" <> 'included' AND "product" IS NULL AND "group_id" IS NULL AND "wallet_id" IS NOT NULL)),
	CONSTRAINT "funds_dates_check" CHECK(("kind" = 'plan' AND "starts_at" IS NOT NULL AND "ends_at" IS NOT NULL AND "starts_at" < "ends_at") OR ("kind" <> 'plan' AND "starts_at" IS NULL AND "ends_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE `permissions` (
	`id` text PRIMARY KEY NOT NULL,
	`wallet_id` text NOT NULL,
	`product` text NOT NULL,
	`loan` integer NOT NULL,
	`profile_id` text,
	`group_id` text,
	`monthly_limit` integer NOT NULL,
	`created_at` integer NOT NULL,
	`ended_at` integer,
	CONSTRAINT `fk_permissions_wallet_id_wallets_id_fk` FOREIGN KEY (`wallet_id`) REFERENCES `wallets`(`id`) ON DELETE CASCADE,
	CONSTRAINT "permissions_loan_check" CHECK("loan" IN (0, 1)),
	CONSTRAINT "permissions_live_ids_check" CHECK("ended_at" IS NOT NULL OR ("profile_id" IS NOT NULL AND ("loan" = 0 OR "group_id" IS NOT NULL)))
);
--> statement-breakpoint
CREATE TABLE `wallets` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `calls_fund_idx` ON `calls` (`fund_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `calls_permission_idx` ON `calls` (`permission_id`,`created_at`) WHERE "calls"."permission_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `calls_open_idx` ON `calls` (`created_at`) WHERE "calls"."outcome" = 'open';--> statement-breakpoint
CREATE INDEX `calls_named_idx` ON `calls` (`created_at`) WHERE "calls"."profile_id" IS NOT NULL OR "calls"."group_id" IS NOT NULL OR "calls"."free_owner" IS NOT NULL OR "calls"."permission_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `calls_group_idx` ON `calls` (`group_id`) WHERE "calls"."group_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `calls_profile_idx` ON `calls` (`profile_id`) WHERE "calls"."profile_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `calls_free_owner_idx` ON `calls` (`free_owner`) WHERE "calls"."free_owner" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `fund_changes_fund_idx` ON `fund_changes` (`fund_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `funds_included_idx` ON `funds` (`product`,`group_id`) WHERE "funds"."kind" = 'included';--> statement-breakpoint
CREATE UNIQUE INDEX `funds_credits_idx` ON `funds` (`wallet_id`) WHERE "funds"."kind" = 'credits';--> statement-breakpoint
CREATE INDEX `funds_wallet_idx` ON `funds` (`wallet_id`);--> statement-breakpoint
CREATE INDEX `funds_owner_idx` ON `funds` (`owner_profile`);--> statement-breakpoint
CREATE UNIQUE INDEX `permissions_own_idx` ON `permissions` (`product`,`profile_id`) WHERE "permissions"."loan" = 0 AND "permissions"."ended_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `permissions_loan_idx` ON `permissions` (`wallet_id`,`product`,`group_id`) WHERE "permissions"."loan" = 1 AND "permissions"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX `permissions_wallet_idx` ON `permissions` (`wallet_id`);--> statement-breakpoint
CREATE INDEX `permissions_group_idx` ON `permissions` (`group_id`);--> statement-breakpoint
CREATE INDEX `permissions_profile_idx` ON `permissions` (`profile_id`);