CREATE TABLE `pulse_enrollment_notices` (
	`account_id` text PRIMARY KEY NOT NULL,
	`state` text NOT NULL,
	`requested_at` integer NOT NULL,
	`sent_at` integer
);
--> statement-breakpoint
CREATE INDEX `pulse_enrollment_notices_unsent_idx` ON `pulse_enrollment_notices` (`sent_at`,`requested_at`);--> statement-breakpoint
ALTER TABLE `pulse_deletion_jobs` DROP COLUMN `enrollment_notify_done_at`;