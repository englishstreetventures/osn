CREATE TABLE `guest_mail_waiting` (
	`guest_id` text NOT NULL,
	`kind` text NOT NULL,
	`saved_at` integer NOT NULL,
	`send_id` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`unsure_since` integer,
	CONSTRAINT `guest_mail_waiting_pk` PRIMARY KEY(`guest_id`, `kind`),
	CONSTRAINT `fk_guest_mail_waiting_guest_id_guests_id_fk` FOREIGN KEY (`guest_id`) REFERENCES `guests`(`id`) ON DELETE CASCADE,
	CONSTRAINT "guest_mail_waiting_kind_ck" CHECK(kind in ('address_confirmation','address_saved','save_the_date','invite_live','rsvp_chaser','rsvp_reminder','event_update'))
);
--> statement-breakpoint
CREATE INDEX `guest_mail_waiting_next_idx` ON `guest_mail_waiting` (`next_at`);