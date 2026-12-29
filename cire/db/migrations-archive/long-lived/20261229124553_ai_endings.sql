CREATE TABLE `ai_endings` (
	`wedding_id` text NOT NULL,
	`profile_id` text NOT NULL,
	`queued_at` integer NOT NULL,
	`failed_at` integer,
	CONSTRAINT `ai_endings_pk` PRIMARY KEY(`wedding_id`, `profile_id`)
);
