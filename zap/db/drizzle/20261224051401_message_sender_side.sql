ALTER TABLE `messages` ADD `sender_side` text CONSTRAINT `messages_sender_side_ck` CHECK(sender_side IN ('consumer', 'business'));--> statement-breakpoint
ALTER TABLE `messages` ADD `client_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `messages_client_key_idx` ON `messages` (`chat_id`,`sender_profile_id`,`client_key`) WHERE client_key IS NOT NULL;--> statement-breakpoint
DROP INDEX `chat_members_chat_idx`;--> statement-breakpoint
DROP INDEX `messages_chat_idx`;