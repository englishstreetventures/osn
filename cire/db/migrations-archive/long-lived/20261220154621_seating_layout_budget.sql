-- The D1 rows each wedding's room arranging spends per UTC day, for the
-- API's daily ceiling on layout writes (seating_copy_budget's shape, plus the
-- last request's token). A new table only, so a Worker before this file runs
-- as it did.
CREATE TABLE `seating_layout_budget` (
	`wedding_id` text NOT NULL,
	`day` text NOT NULL,
	`spent` integer DEFAULT 0 NOT NULL,
	`write_token` text,
	CONSTRAINT `seating_layout_budget_pk` PRIMARY KEY(`day`, `wedding_id`),
	CONSTRAINT `fk_seating_layout_budget_wedding_id_weddings_id_fk` FOREIGN KEY (`wedding_id`) REFERENCES `weddings`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `seating_layout_budget_wedding_idx` ON `seating_layout_budget` (`wedding_id`);
