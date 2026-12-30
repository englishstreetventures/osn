-- The vendor a budget line is with. Lines from before this file are with nobody
-- until a couple says so: a name that matches is not proof. A deleted vendor
-- leaves its lines and their payments behind. The column is nullable, so a
-- Worker before this file reads and writes as it did.
ALTER TABLE `budget_items` ADD `vendor_id` text REFERENCES vendors(id) ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX `budget_items_vendor_idx` ON `budget_items` (`vendor_id`) WHERE vendor_id IS NOT NULL;
