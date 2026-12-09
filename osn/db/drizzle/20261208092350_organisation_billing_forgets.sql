-- Organisations whose billing the billing Worker has still to forget. The
-- statements that delete an organisation queue its row in the same batch;
-- osn-api's drain deletes a row once the Worker's forget answers ok: true.
-- A new table, so no stored row changes.
CREATE TABLE `organisation_billing_forgets` (
	`organisation_id` text PRIMARY KEY NOT NULL,
	`queued_at` integer NOT NULL,
	`failed_at` integer
);
--> statement-breakpoint
CREATE INDEX `organisation_billing_forgets_order_idx` ON `organisation_billing_forgets` (`failed_at`,`queued_at`);
