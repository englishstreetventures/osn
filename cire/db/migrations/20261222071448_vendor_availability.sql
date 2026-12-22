-- What a vendor says of each day on its directory listing's calendar, for the
-- couple's event days in directory browse. A day with no row is unknown. A new
-- table only, so a Worker before this file runs as it did.
CREATE TABLE `vendor_availability` (
	`directory_vendor_id` text NOT NULL,
	`date` text NOT NULL,
	`status` text NOT NULL,
	CONSTRAINT `vendor_availability_pk` PRIMARY KEY(`directory_vendor_id`, `date`),
	CONSTRAINT `fk_vendor_availability_directory_vendor_id_directory_vendors_id_fk` FOREIGN KEY (`directory_vendor_id`) REFERENCES `directory_vendors`(`id`) ON DELETE CASCADE,
	CONSTRAINT "vendor_availability_status_ck" CHECK(status in ('available','tentative','booked','blocked'))
);
