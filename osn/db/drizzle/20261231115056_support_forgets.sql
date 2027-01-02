CREATE TABLE `support_forgets` (
	`profile_id` text PRIMARY KEY NOT NULL,
	`queued_at` integer NOT NULL,
	`answered_at` integer,
	`failed_at` integer
);
