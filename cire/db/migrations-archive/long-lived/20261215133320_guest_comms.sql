CREATE TABLE `email_confirmation_asks` (
	`wedding_id` text NOT NULL,
	`mailbox_hash` text NOT NULL,
	`claim_id` text,
	`requested_at` integer,
	`requests` integer DEFAULT 0 NOT NULL,
	CONSTRAINT `email_confirmation_asks_pk` PRIMARY KEY(`wedding_id`, `mailbox_hash`),
	CONSTRAINT `fk_email_confirmation_asks_wedding_id_weddings_id_fk` FOREIGN KEY (`wedding_id`) REFERENCES `weddings`(`id`) ON DELETE CASCADE,
	CONSTRAINT "email_confirmation_asks_requests_ck" CHECK(requests >= 0)
);
--> statement-breakpoint
CREATE TABLE `email_confirmations` (
	`wedding_id` text NOT NULL,
	`email_hash` text NOT NULL,
	`confirmed_at` integer NOT NULL,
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
	CONSTRAINT `fk_guest_comms_log_guest_id_guests_id_fk` FOREIGN KEY (`guest_id`) REFERENCES `guests`(`id`) ON DELETE CASCADE,
	CONSTRAINT "guest_comms_log_kind_ck" CHECK(kind in ('address_confirmation','save_the_date','invite_live','rsvp_chaser','rsvp_reminder','event_update')),
	CONSTRAINT "guest_comms_log_result_ck" CHECK(result in ('sent','failed','unknown','not_sent','skipped'))
);
--> statement-breakpoint
ALTER TABLE `guest_account_links` ADD `account_email` text;--> statement-breakpoint
ALTER TABLE `guest_account_links` ADD `email_notice_version` text;--> statement-breakpoint
ALTER TABLE `guest_account_links` ADD `mail_stopped_at` integer;--> statement-breakpoint
ALTER TABLE `guests` ADD `email_confirm_after` integer;--> statement-breakpoint
CREATE INDEX `guest_comms_log_wedding_idx` ON `guest_comms_log` (`wedding_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `guest_comms_log_guest_idx` ON `guest_comms_log` (`guest_id`,`kind`,`created_at`);--> statement-breakpoint
CREATE INDEX `owner_notice_budget_day_idx` ON `owner_notice_budget` (`day`);--> statement-breakpoint
CREATE TRIGGER `email_suppressions_reason_known` BEFORE INSERT ON `email_suppressions`
WHEN NEW.`reason` NOT IN ('guest_removed', 'guest_corrected', 'guest_removed_own', 'unsubscribed', 'account_stopped')
BEGIN
	SELECT RAISE(ABORT, 'suppression reason is not one cire writes');
END;
--> statement-breakpoint
CREATE TRIGGER `email_suppressions_reason_known_update` BEFORE UPDATE OF `reason` ON `email_suppressions`
WHEN NEW.`reason` NOT IN ('guest_removed', 'guest_corrected', 'guest_removed_own', 'unsubscribed', 'account_stopped')
BEGIN
	SELECT RAISE(ABORT, 'suppression reason is not one cire writes');
END;
--> statement-breakpoint
CREATE TRIGGER `guest_account_links_email_noticed` BEFORE INSERT ON `guest_account_links`
WHEN NEW.`account_email` IS NOT NULL AND NEW.`email_notice_version` IS NULL
BEGIN
	SELECT RAISE(ABORT, 'account email needs the version of the notice shown');
END;
--> statement-breakpoint
CREATE TRIGGER `guest_account_links_email_noticed_update` BEFORE UPDATE OF `account_email`, `email_notice_version` ON `guest_account_links`
WHEN NEW.`account_email` IS NOT NULL AND NEW.`email_notice_version` IS NULL
BEGIN
	SELECT RAISE(ABORT, 'account email needs the version of the notice shown');
END;
