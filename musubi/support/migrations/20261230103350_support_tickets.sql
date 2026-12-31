CREATE TABLE `limits` (
	`kind` text NOT NULL,
	`day` text NOT NULL,
	`cap` integer NOT NULL,
	`raised_at` integer NOT NULL,
	`cleared_at` integer,
	`last_answer` text,
	CONSTRAINT `limits_pk` PRIMARY KEY(`kind`, `day`),
	CONSTRAINT "limits_kind_check" CHECK("kind" IN ('cire_mail', 'cire_free_ai', 'signed_out_tickets'))
);
--> statement-breakpoint
CREATE TABLE `messages` (
	`seq` integer PRIMARY KEY AUTOINCREMENT,
	`id` text NOT NULL,
	`ticket_id` text NOT NULL,
	`author` text NOT NULL,
	`send_key` text,
	`body` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_messages_ticket_id_tickets_id_fk` FOREIGN KEY (`ticket_id`) REFERENCES `tickets`(`id`) ON DELETE CASCADE,
	CONSTRAINT "messages_author_check" CHECK("author" IN ('customer', 'support'))
);
--> statement-breakpoint
CREATE TABLE `outbox` (
	`key` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`message_id` text,
	`state` text NOT NULL,
	`tries` integer DEFAULT 0 NOT NULL,
	`unsure` integer DEFAULT 0 NOT NULL,
	`send_after` integer,
	`claimed_at` integer,
	`last_code` text,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_outbox_message_id_messages_id_fk` FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON DELETE CASCADE,
	CONSTRAINT "outbox_kind_check" CHECK("kind" IN ('answer', 'owner_tickets', 'owner_limit')),
	CONSTRAINT "outbox_state_check" CHECK("state" IN ('pending', 'sending', 'sent', 'failed')),
	CONSTRAINT "outbox_message_check" CHECK(("kind" = 'answer') = ("message_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE `tickets` (
	`id` text PRIMARY KEY NOT NULL,
	`reference` text NOT NULL,
	`product` text NOT NULL,
	`sender` text NOT NULL,
	`profile_id` text,
	`reply_to` text,
	`send_key` text NOT NULL,
	`page` text NOT NULL,
	`subject_kind` text,
	`subject_id` text,
	`subject_name` text,
	`reason` text,
	`limit_kind` text,
	`limit_day` text,
	`status` text NOT NULL,
	`read_at` integer,
	`created_at` integer NOT NULL,
	`last_message_at` integer NOT NULL,
	`waiting_since` integer NOT NULL,
	CONSTRAINT "tickets_product_check" CHECK("product" IN ('cire', 'musubi')),
	CONSTRAINT "tickets_sender_check" CHECK("sender" IN ('host', 'vendor', 'account', 'guest', 'signed_out')),
	CONSTRAINT "tickets_subject_kind_check" CHECK("subject_kind" IN ('wedding', 'listing')),
	CONSTRAINT "tickets_reason_check" CHECK("reason" IN ('plan_full')),
	CONSTRAINT "tickets_limit_kind_check" CHECK("limit_kind" IN ('cire_mail')),
	CONSTRAINT "tickets_status_check" CHECK("status" IN ('new', 'answered', 'closed')),
	CONSTRAINT "tickets_profile_check" CHECK(("sender" IN ('host', 'vendor', 'account')) = ("profile_id" IS NOT NULL)),
	CONSTRAINT "tickets_reply_to_check" CHECK("sender" IN ('host', 'vendor', 'account') OR "reply_to" IS NOT NULL),
	CONSTRAINT "tickets_limit_check" CHECK(("limit_kind" IS NULL) = ("limit_day" IS NULL)),
	CONSTRAINT "tickets_subject_check" CHECK(("subject_id" IS NULL) = ("subject_name" IS NULL)),
	CONSTRAINT "tickets_subject_named_check" CHECK("subject_id" IS NULL OR "subject_kind" IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `messages_id_idx` ON `messages` (`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `messages_send_key_idx` ON `messages` (`ticket_id`,`send_key`);--> statement-breakpoint
CREATE INDEX `messages_ticket_idx` ON `messages` (`ticket_id`);--> statement-breakpoint
CREATE INDEX `outbox_state_idx` ON `outbox` (`state`,`created_at`);--> statement-breakpoint
CREATE INDEX `outbox_message_idx` ON `outbox` (`message_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `tickets_reference_idx` ON `tickets` (`reference`);--> statement-breakpoint
CREATE UNIQUE INDEX `tickets_send_key_idx` ON `tickets` (`product`,`send_key`);--> statement-breakpoint
CREATE INDEX `tickets_person_idx` ON `tickets` (`product`,`profile_id`,`last_message_at`);--> statement-breakpoint
CREATE INDEX `tickets_status_idx` ON `tickets` (`status`,`last_message_at`);--> statement-breakpoint
CREATE INDEX `tickets_waiting_idx` ON `tickets` (`status`,`waiting_since`,`id`);--> statement-breakpoint
CREATE INDEX `tickets_limit_idx` ON `tickets` (`limit_kind`,`limit_day`,`status`,`waiting_since`,`id`) WHERE "tickets"."limit_kind" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `tickets_waiting_limit_idx` ON `tickets` (`limit_kind`,`limit_day`,`waiting_since`) WHERE "tickets"."status" = 'new' AND "tickets"."limit_kind" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `tickets_sender_idx` ON `tickets` (`sender`,`created_at`);--> statement-breakpoint
CREATE INDEX `tickets_reply_to_idx` ON `tickets` (lower("reply_to"));--> statement-breakpoint
CREATE INDEX `tickets_subject_idx` ON `tickets` (`subject_id`) WHERE "tickets"."subject_id" IS NOT NULL;