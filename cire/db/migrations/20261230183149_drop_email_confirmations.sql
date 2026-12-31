-- What guest email confirmation left behind: no serving Worker names either.
-- Never rebuild `guests`: replies and account links cascade from it.
ALTER TABLE `guests` DROP COLUMN `email_confirm_after`;
--> statement-breakpoint
DROP TABLE `email_confirmations`;
