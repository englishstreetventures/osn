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
