CREATE TABLE `vendor_invite_counts` (
	`day` text NOT NULL,
	`tag` text NOT NULL,
	`invites` integer NOT NULL,
	CONSTRAINT `vendor_invite_counts_pk` PRIMARY KEY(`day`, `tag`)
);
