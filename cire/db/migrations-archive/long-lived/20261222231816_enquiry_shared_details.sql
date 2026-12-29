-- What a couple chose to send with a vendor enquiry, as it was when they sent
-- it: the events by day (and by name, when they sent that too) as a JSON list,
-- the suburb or town they typed, a guest number, and, where a name was sent, the
-- version of the words beside that choice. Every column is nullable and an
-- enquiry sent before this file holds NULL in all four, so a Worker before it
-- reads and writes as it did.
ALTER TABLE `vendor_enquiries` ADD `shared_events` text;
--> statement-breakpoint
ALTER TABLE `vendor_enquiries` ADD `shared_area` text;
--> statement-breakpoint
ALTER TABLE `vendor_enquiries` ADD `shared_guest_count` integer CONSTRAINT `vendor_enquiries_guest_count_ck` CHECK(shared_guest_count IS NULL OR shared_guest_count BETWEEN 1 AND 10000);
--> statement-breakpoint
ALTER TABLE `vendor_enquiries` ADD `shared_names_consent_version` text;
