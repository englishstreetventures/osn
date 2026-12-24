DROP INDEX `calls_profile_idx`;--> statement-breakpoint
DROP INDEX `calls_free_owner_idx`;--> statement-breakpoint
CREATE INDEX `calls_profile_idx` ON `calls` (`profile_id`,`created_at`) WHERE "calls"."profile_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `calls_free_owner_idx` ON `calls` (`free_owner`,`created_at`) WHERE "calls"."free_owner" IS NOT NULL;