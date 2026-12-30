CREATE TABLE `__new_guest_comms_log` (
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
	CONSTRAINT "guest_comms_log_kind_ck" CHECK(kind in ('address_confirmation','address_saved','save_the_date','invite_live','rsvp_chaser','rsvp_reminder','event_update')),
	CONSTRAINT "guest_comms_log_result_ck" CHECK(result in ('sent','failed','unknown','not_sent','skipped'))
);
--> statement-breakpoint
INSERT INTO `__new_guest_comms_log` (`id`, `wedding_id`, `guest_id`, `kind`, `result`, `reason`, `via_account`, `created_at`) SELECT `id`, `wedding_id`, `guest_id`, `kind`, `result`, `reason`, `via_account`, `created_at` FROM `guest_comms_log`;
--> statement-breakpoint
DROP TABLE `guest_comms_log`;
--> statement-breakpoint
ALTER TABLE `__new_guest_comms_log` RENAME TO `guest_comms_log`;
--> statement-breakpoint
CREATE INDEX `guest_comms_log_wedding_idx` ON `guest_comms_log` (`wedding_id`,`created_at`);
--> statement-breakpoint
CREATE INDEX `guest_comms_log_guest_idx` ON `guest_comms_log` (`guest_id`,`kind`,`created_at`);
