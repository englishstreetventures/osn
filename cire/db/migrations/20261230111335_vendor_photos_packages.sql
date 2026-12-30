CREATE TABLE `directory_vendor_packages` (
	`id` text PRIMARY KEY NOT NULL,
	`directory_vendor_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`price_minor` integer,
	`currency` text,
	`price_kind` text,
	`position` integer NOT NULL,
	CONSTRAINT `fk_directory_vendor_packages_directory_vendor_id_directory_vendors_id_fk` FOREIGN KEY (`directory_vendor_id`) REFERENCES `directory_vendors`(`id`) ON DELETE CASCADE,
	CONSTRAINT "directory_vendor_packages_price_ck" CHECK((price_minor IS NULL AND currency IS NULL AND price_kind IS NULL) OR (price_minor IS NOT NULL AND currency IS NOT NULL AND price_kind IS NOT NULL AND price_minor >= 0 AND price_kind in ('from','per_person','fixed')))
);
--> statement-breakpoint
CREATE TABLE `directory_vendor_photos` (
	`id` text PRIMARY KEY NOT NULL,
	`directory_vendor_id` text NOT NULL,
	`image_key` text NOT NULL UNIQUE,
	`card_image_key` text NOT NULL UNIQUE,
	`alt_text` text DEFAULT '' NOT NULL,
	`position` integer NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_directory_vendor_photos_directory_vendor_id_directory_vendors_id_fk` FOREIGN KEY (`directory_vendor_id`) REFERENCES `directory_vendors`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `vendor_photo_transforms` (
	`period` text NOT NULL,
	`org_id` text NOT NULL,
	`used` integer NOT NULL,
	CONSTRAINT `vendor_photo_transforms_pk` PRIMARY KEY(`period`, `org_id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `directory_vendor_packages_vendor_position_uniq` ON `directory_vendor_packages` (`directory_vendor_id`,`position`);--> statement-breakpoint
CREATE INDEX `directory_vendor_photos_vendor_position_idx` ON `directory_vendor_photos` (`directory_vendor_id`,`position`,`id`);