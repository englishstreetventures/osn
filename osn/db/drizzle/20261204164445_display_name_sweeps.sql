CREATE TABLE `display_name_sweeps` (
	`run_id` text PRIMARY KEY NOT NULL,
	`dry_run` integer NOT NULL,
	`cursor` text,
	CONSTRAINT "display_name_sweeps_dry_run_ck" CHECK(dry_run IN (0, 1))
);
