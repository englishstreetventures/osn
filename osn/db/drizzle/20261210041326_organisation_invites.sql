CREATE TABLE `organisation_invites` (
	`id` text PRIMARY KEY NOT NULL,
	`organisation_id` text NOT NULL,
	`profile_id` text NOT NULL,
	`invited_by` text NOT NULL,
	`kind` text NOT NULL,
	`role` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	CONSTRAINT `fk_organisation_invites_organisation_id_organisations_id_fk` FOREIGN KEY (`organisation_id`) REFERENCES `organisations`(`id`),
	CONSTRAINT `fk_organisation_invites_profile_id_users_id_fk` FOREIGN KEY (`profile_id`) REFERENCES `users`(`id`),
	CONSTRAINT `fk_organisation_invites_invited_by_users_id_fk` FOREIGN KEY (`invited_by`) REFERENCES `users`(`id`),
	CONSTRAINT `org_invites_pair_idx` UNIQUE(`organisation_id`,`profile_id`),
	CONSTRAINT "organisation_invites_role_ck" CHECK(role IN ('admin', 'member')),
	CONSTRAINT "organisation_invites_kind_ck" CHECK(kind IN ('member', 'ownership')),
	CONSTRAINT "organisation_invites_offer_role_ck" CHECK(kind <> 'ownership' OR role = 'admin')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `org_invites_one_offer_idx` ON `organisation_invites` (`organisation_id`) WHERE "organisation_invites"."kind" = 'ownership';--> statement-breakpoint
CREATE INDEX `org_invites_profile_idx` ON `organisation_invites` (`profile_id`);--> statement-breakpoint
CREATE INDEX `org_invites_invited_by_idx` ON `organisation_invites` (`invited_by`);--> statement-breakpoint
CREATE INDEX `org_invites_expires_idx` ON `organisation_invites` (`expires_at`);