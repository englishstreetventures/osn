CREATE TABLE `service_account_keys` (
	`key_id` text PRIMARY KEY NOT NULL,
	`service_id` text NOT NULL,
	`public_key_jwk` text NOT NULL,
	`registered_at` integer NOT NULL,
	`expires_at` integer,
	`revoked_at` integer,
	CONSTRAINT `fk_service_account_keys_service_id_service_accounts_service_id_fk` FOREIGN KEY (`service_id`) REFERENCES `service_accounts`(`service_id`)
);
--> statement-breakpoint
CREATE TABLE `service_accounts` (
	`service_id` text PRIMARY KEY NOT NULL,
	`allowed_scopes` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `service_account_keys_service_idx` ON `service_account_keys` (`service_id`);