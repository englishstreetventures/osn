CREATE TABLE `billing_customers` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_ref` text NOT NULL UNIQUE,
	`provider_customer_id` text UNIQUE,
	`trial_used_at` integer,
	`pending_checkout_session_id` text,
	`pending_checkout_plan_id` text,
	`pending_checkout_currency` text,
	`pending_checkout_nonce` text,
	`pending_checkout_started_at` integer,
	`next_access_boundary_at` integer,
	`access_lock_until` integer,
	`access_version` integer DEFAULT 0 NOT NULL,
	`access_applied_version` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `billing_grants` (
	`customer_ref` text NOT NULL,
	`feature_id` text NOT NULL,
	`source` text NOT NULL,
	`granted_by` text NOT NULL,
	`expires_at` integer,
	`created_at` integer NOT NULL,
	CONSTRAINT `billing_grants_pk` PRIMARY KEY(`customer_ref`, `feature_id`),
	CONSTRAINT `billing_grants_customer_fk` FOREIGN KEY (`customer_ref`) REFERENCES `billing_customers`(`customer_ref`),
	CONSTRAINT "billing_grants_source_check" CHECK("source" IN ('comp'))
);
--> statement-breakpoint
CREATE TABLE `billing_subscriptions` (
	`provider_subscription_id` text PRIMARY KEY NOT NULL,
	`customer_ref` text NOT NULL,
	`plan_id` text,
	`provider_price_id` text NOT NULL,
	`interval` text,
	`status` text NOT NULL,
	`currency` text NOT NULL,
	`current_period_start` integer,
	`current_period_end` integer,
	`trial_end` integer,
	`past_due_since` integer,
	`cancel_at_period_end` integer DEFAULT 0 NOT NULL,
	`paid_period_start` integer,
	`paid_period_end` integer,
	`fetch_started_at` integer NOT NULL,
	`reconciled_at` integer,
	CONSTRAINT `billing_subscriptions_customer_fk` FOREIGN KEY (`customer_ref`) REFERENCES `billing_customers`(`customer_ref`)
);
--> statement-breakpoint
CREATE TABLE `billing_webhook_events` (
	`event_id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`outcome` text NOT NULL,
	`processing_until` integer,
	`received_at` integer NOT NULL,
	CONSTRAINT "billing_webhook_events_outcome_check" CHECK("outcome" IN ('processing', 'processed', 'ignored'))
);
--> statement-breakpoint
CREATE INDEX `billing_customers_boundary_idx` ON `billing_customers` (`next_access_boundary_at`);--> statement-breakpoint
CREATE INDEX `billing_subscriptions_customer_idx` ON `billing_subscriptions` (`customer_ref`);--> statement-breakpoint
CREATE INDEX `billing_subscriptions_trial_due_idx` ON `billing_subscriptions` (`status`,`trial_end`);--> statement-breakpoint
CREATE INDEX `billing_subscriptions_period_due_idx` ON `billing_subscriptions` (`current_period_end`) WHERE "billing_subscriptions"."status" NOT IN ('canceled', 'incomplete_expired');--> statement-breakpoint
CREATE INDEX `billing_subscriptions_unconfirmed_idx` ON `billing_subscriptions` (`status`,`current_period_start`);--> statement-breakpoint
CREATE INDEX `billing_webhook_events_received_idx` ON `billing_webhook_events` (`received_at`);