CREATE TABLE `wedding_replay_holds` (
	`wedding_id` text NOT NULL,
	`since` integer NOT NULL,
	`deleted_at` integer NOT NULL,
	`placed_at` integer NOT NULL,
	`released_at` integer,
	`key` text NOT NULL UNIQUE,
	CONSTRAINT `wedding_replay_holds_pk` PRIMARY KEY(`wedding_id`, `since`),
	CONSTRAINT `fk_wedding_replay_holds_wedding_id_weddings_id_fk` FOREIGN KEY (`wedding_id`) REFERENCES `weddings`(`id`) ON DELETE CASCADE
);
