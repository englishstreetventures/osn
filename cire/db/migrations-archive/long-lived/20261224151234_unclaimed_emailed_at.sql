-- When the mail service took an email about an enquiry to a listing nobody owns,
-- so the couple are told their message went by email only when it did. Every row
-- stored before this file holds NULL and reads as a message that has not reached
-- the vendor. A Worker before it neither reads nor writes the column.
ALTER TABLE `vendor_enquiries` ADD `unclaimed_emailed_at` integer;