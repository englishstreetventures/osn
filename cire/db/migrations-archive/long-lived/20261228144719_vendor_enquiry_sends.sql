-- When a wedding last opened a new enquiry to a listing, and when that listing
-- was last emailed about it. The listing has no foreign key, and nothing here
-- names the couple's vendor row, so a row lives until its wedding goes or a
-- Worker deletes it. Every enquiry stored before this file gets its row below.
-- A Worker before it neither reads nor writes the table.
CREATE TABLE `vendor_enquiry_sends` (
	`wedding_id` text NOT NULL,
	`directory_vendor_id` text NOT NULL,
	`opened_at` integer NOT NULL,
	`email_at` integer,
	CONSTRAINT `vendor_enquiry_sends_pk` PRIMARY KEY(`wedding_id`, `directory_vendor_id`),
	CONSTRAINT `fk_vendor_enquiry_sends_wedding_id_weddings_id_fk` FOREIGN KEY (`wedding_id`) REFERENCES `weddings`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `vendor_enquiry_sends_wedding_opened_idx` ON `vendor_enquiry_sends` (`wedding_id`,`opened_at`);--> statement-breakpoint
-- `email_at` is the later of the two emails the mail service is known to have
-- taken. An email enquiry with a try behind it and none taken holds no time of
-- that try, so it gets `updated_at`. Each try sets that, and so do other writes,
-- so it is no earlier than the last try: the next email may be held back too
-- long, never too short.
INSERT INTO `vendor_enquiry_sends` (`wedding_id`, `directory_vendor_id`, `opened_at`, `email_at`)
SELECT `wedding_id`, `directory_vendor_id`, `created_at`,
  CASE WHEN `routing` = 'email' AND `email_attempts` > 0 AND `emailed_at` IS NULL THEN `updated_at`
    ELSE max(coalesce(`emailed_at`, `unclaimed_emailed_at`), coalesce(`unclaimed_emailed_at`, `emailed_at`)) END
FROM `vendor_enquiries`;
