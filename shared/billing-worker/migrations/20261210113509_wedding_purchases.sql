CREATE TABLE `billing_purchases` (
	`id` text PRIMARY KEY NOT NULL,
	`consumer` text NOT NULL,
	`reference` text NOT NULL,
	`product_id` text NOT NULL,
	`currency` text NOT NULL,
	`amount_total` integer,
	`amount_tax` integer,
	`amount_refunded_by_person` integer DEFAULT 0 NOT NULL,
	`price_id` text NOT NULL,
	`return_hash` text NOT NULL,
	`automatic_tax` integer NOT NULL,
	`provider_session_id` text,
	`provider_payment_intent_id` text,
	`provider_refund_id` text,
	`status` text NOT NULL,
	`acknowledged_status` text,
	`expires_at` integer NOT NULL,
	`status_changed_at` integer NOT NULL,
	`last_notified_at` integer,
	`next_check_at` integer,
	`refund_requested_at` integer,
	`refund_attempts` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "billing_purchases_status_check" CHECK("status" IN ('open', 'expired', 'paid', 'completed', 'refunding', 'refunded', 'refund_failed', 'refunded_by_person')),
	CONSTRAINT "billing_purchases_acknowledged_status_check" CHECK("acknowledged_status" IS NULL OR "acknowledged_status" IN ('open', 'expired', 'paid', 'completed', 'refunding', 'refunded', 'refund_failed', 'refunded_by_person'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `billing_purchases_reference_idx` ON `billing_purchases` (`consumer`,`reference`);--> statement-breakpoint
CREATE UNIQUE INDEX `billing_purchases_session_idx` ON `billing_purchases` (`provider_session_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `billing_purchases_payment_intent_idx` ON `billing_purchases` (`provider_payment_intent_id`);--> statement-breakpoint
CREATE INDEX `billing_purchases_waiting_idx` ON `billing_purchases` (`last_notified_at`) WHERE "billing_purchases"."status" IN ('paid', 'refunded', 'refund_failed', 'refunded_by_person') AND ("billing_purchases"."acknowledged_status" IS NULL OR "billing_purchases"."acknowledged_status" <> "billing_purchases"."status");--> statement-breakpoint
CREATE INDEX `billing_purchases_due_idx` ON `billing_purchases` (`next_check_at`) WHERE ("billing_purchases"."status" IN ('open', 'refunding') OR ("billing_purchases"."status" = 'refund_failed' AND "billing_purchases"."next_check_at" IS NOT NULL));