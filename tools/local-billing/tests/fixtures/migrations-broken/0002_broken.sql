CREATE TABLE `fixture_partial` (
	`id` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
INSERT INTO `fixture_missing` (`id`) VALUES ('x');
