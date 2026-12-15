CREATE TABLE `email_confirmations` (
	`wedding_id` text NOT NULL,
	`email_hash` text NOT NULL,
	`requested_at` integer,
	`requests` integer DEFAULT 0 NOT NULL,
	`confirmed_at` integer,
	CONSTRAINT `email_confirmations_pk` PRIMARY KEY(`wedding_id`, `email_hash`),
	CONSTRAINT `fk_email_confirmations_wedding_id_weddings_id_fk` FOREIGN KEY (`wedding_id`) REFERENCES `weddings`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `guest_comms_log` (
	`id` text PRIMARY KEY NOT NULL,
	`wedding_id` text NOT NULL,
	`guest_id` text NOT NULL,
	`kind` text NOT NULL,
	`result` text NOT NULL,
	`reason` text,
	`via_account` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_guest_comms_log_wedding_id_weddings_id_fk` FOREIGN KEY (`wedding_id`) REFERENCES `weddings`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_guest_comms_log_guest_id_guests_id_fk` FOREIGN KEY (`guest_id`) REFERENCES `guests`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `guest_account_links` ADD `account_email` text;--> statement-breakpoint
ALTER TABLE `guest_account_links` ADD `email_notice_version` text;--> statement-breakpoint
ALTER TABLE `guest_account_links` ADD `mail_stopped_at` integer;--> statement-breakpoint
CREATE INDEX `guest_comms_log_wedding_idx` ON `guest_comms_log` (`wedding_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `guest_comms_log_guest_idx` ON `guest_comms_log` (`guest_id`,`kind`);