CREATE TABLE `support_forgets` (
	`kind` text NOT NULL,
	`id` text NOT NULL,
	`asked_at` integer NOT NULL,
	`answered_at` integer,
	`failed_at` integer,
	CONSTRAINT `support_forgets_pk` PRIMARY KEY(`kind`, `id`),
	CONSTRAINT "support_forgets_kind_ck" CHECK(kind in ('person','wedding'))
);
