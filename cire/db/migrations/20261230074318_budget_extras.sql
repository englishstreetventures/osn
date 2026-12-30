-- A budget line that came from the list of often-missed costs keeps that cost's
-- key, and the unique index is what stops two presses at once making two lines.
-- budget_extra_dismissals holds the costs a wedding has said it does not need.
CREATE TABLE `budget_extra_dismissals` (
	`wedding_id` text NOT NULL,
	`extra_key` text NOT NULL,
	`dismissed_at` integer NOT NULL,
	CONSTRAINT `budget_extra_dismissals_pk` PRIMARY KEY(`wedding_id`, `extra_key`),
	CONSTRAINT `fk_budget_extra_dismissals_wedding_id_weddings_id_fk` FOREIGN KEY (`wedding_id`) REFERENCES `weddings`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `budget_items` ADD `extra_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `budget_items_wedding_extra_unique` ON `budget_items` (`wedding_id`,`extra_key`) WHERE extra_key IS NOT NULL;
