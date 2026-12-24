-- Who holds an upgrade's payment: `stripe_platform`, Cire's own Stripe
-- account, or `billing_worker`, the billing Worker. Every purchase before this
-- column was paid on Cire's account, and so is every one a Worker before it
-- inserts, which names no `billing_shape`.
ALTER TABLE `wedding_upgrade_purchases` ADD `billing_shape` text DEFAULT 'stripe_platform' NOT NULL CONSTRAINT `wedding_upgrade_purchases_billing_shape_ck` CHECK(billing_shape in ('stripe_platform','billing_worker'));
--> statement-breakpoint
-- The same for the refund record, which outlives its wedding and so its purchase row.
ALTER TABLE `platform_refunds` ADD `billing_shape` text DEFAULT 'stripe_platform' NOT NULL CONSTRAINT `platform_refunds_billing_shape_ck` CHECK(billing_shape in ('stripe_platform','billing_worker'));
