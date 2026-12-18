-- How an enquiry reaches its vendor: `thread`, a conversation in Cire (or one
-- waiting for its vendor), or `email`, the whole enquiry sent to a vendor
-- without a subscription as an email. Every enquiry before this column is a
-- thread, and so is every row a Worker before it inserts, which names no
-- `routing`.
ALTER TABLE `vendor_enquiries` ADD `routing` text DEFAULT 'thread' NOT NULL CONSTRAINT `vendor_enquiries_routing_ck` CHECK(routing in ('thread','email'));
--> statement-breakpoint
-- The daily hand-off's queue holds threads only: an email enquiry keeps its
-- message in `pending_body` with no chat, and is never handed to Zap.
DROP INDEX IF EXISTS `vendor_enquiries_buffered_idx`;
--> statement-breakpoint
CREATE INDEX `vendor_enquiries_buffered_idx` ON `vendor_enquiries` (`updated_at`,`id`) WHERE status = 'open' AND routing = 'thread' AND zap_chat_id IS NULL AND pending_body IS NOT NULL;
--> statement-breakpoint
-- An `email` enquiry whose email the transport has not accepted yet holds the
-- time it may next be tried; the daily sweep tries it again. Null once sent,
-- and always on a thread.
ALTER TABLE `vendor_enquiries` ADD `email_due_at` integer CONSTRAINT `vendor_enquiries_email_due_ck` CHECK(email_due_at IS NULL OR routing = 'email');
--> statement-breakpoint
-- Whether an email enquiry's email carries the couple's address, with Reply
-- going to them: so for an enquiry routed to email as the couple sent it,
-- never for one the daily sweep turned into an email afterwards.
ALTER TABLE `vendor_enquiries` ADD `email_carries_address` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
-- When the transport first accepted the enquiry's email. Written once.
ALTER TABLE `vendor_enquiries` ADD `emailed_at` integer;
--> statement-breakpoint
-- How many sends of the email were tried; the sweep stops after a few.
ALTER TABLE `vendor_enquiries` ADD `email_attempts` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
-- When the sweep stopped trying an email it could not send. Such an email is
-- neither owed nor sent.
ALTER TABLE `vendor_enquiries` ADD `email_failed_at` integer CONSTRAINT `vendor_enquiries_email_failed_ck` CHECK(email_failed_at IS NULL OR (email_due_at IS NULL AND emailed_at IS NULL));
--> statement-breakpoint
-- A hand-off to Zap in flight: until this time only the writer that set it
-- hands the enquiry over.
ALTER TABLE `vendor_enquiries` ADD `handoff_until` integer;
--> statement-breakpoint
-- The sweep's queue of emails still owed, least recently tried first.
CREATE INDEX `vendor_enquiries_email_due_idx` ON `vendor_enquiries` (`updated_at`,`id`) WHERE email_due_at IS NOT NULL;
