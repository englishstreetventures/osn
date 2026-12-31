-- The invite code of each household a change deletes, as its row stood then: a
-- revert reads it for the households it makes again. `household_id` is the
-- deleted row's id, so it has no foreign key. A household deleted before this
-- file has no row, and comes back with a new code. A Worker before it neither
-- reads nor writes the table.
CREATE TABLE `removed_households` (
	`wedding_id` text NOT NULL,
	`public_id` text NOT NULL,
	`household_id` text NOT NULL,
	`name_key` text NOT NULL,
	`code_changed_at` integer,
	`created_at` integer NOT NULL,
	`deactivated_at` integer,
	`removed_at` integer NOT NULL,
	CONSTRAINT `removed_households_pk` PRIMARY KEY(`wedding_id`, `public_id`),
	CONSTRAINT `fk_removed_households_wedding_id_weddings_id_fk` FOREIGN KEY (`wedding_id`) REFERENCES `weddings`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `removed_households_household_idx` ON `removed_households` (`household_id`);