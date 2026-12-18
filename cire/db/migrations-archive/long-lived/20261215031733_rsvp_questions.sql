-- Questions an organiser asks guests with their RSVP, per event: free text,
-- one choice, yes or no, or a meal (person scope only, at most one live per
-- event). Options belong to a choice or meal question. A person answer keys on
-- (question, guest), a household answer on (question, family); each holds
-- exactly one value and names who wrote it. Retired questions and options keep
-- their answers.
CREATE TABLE `rsvp_answers` (
	`question_id` text NOT NULL,
	`event_id` text NOT NULL,
	`guest_id` text NOT NULL,
	`option_id` text,
	`text_value` text,
	`bool_value` integer,
	`answered_by` text NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `rsvp_answers_pk` PRIMARY KEY(`question_id`, `guest_id`),
	CONSTRAINT `fk_rsvp_answers_question_id_event_id_rsvp_questions_id_event_id_fk` FOREIGN KEY (`question_id`,`event_id`) REFERENCES `rsvp_questions`(`id`,`event_id`) ON DELETE CASCADE,
	CONSTRAINT `fk_rsvp_answers_guest_id_event_id_guest_events_guest_id_event_id_fk` FOREIGN KEY (`guest_id`,`event_id`) REFERENCES `guest_events`(`guest_id`,`event_id`) ON DELETE CASCADE,
	CONSTRAINT `fk_rsvp_answers_question_id_option_id_rsvp_question_options_question_id_id_fk` FOREIGN KEY (`question_id`,`option_id`) REFERENCES `rsvp_question_options`(`question_id`,`id`),
	CONSTRAINT "rsvp_answers_answered_by_ck" CHECK(answered_by in ('guest','household','organiser')),
	CONSTRAINT "rsvp_answers_one_value_ck" CHECK((option_id IS NOT NULL) + (text_value IS NOT NULL) + (bool_value IS NOT NULL) = 1)
);
--> statement-breakpoint
CREATE TABLE `rsvp_household_answers` (
	`question_id` text NOT NULL,
	`event_id` text NOT NULL,
	`family_id` text NOT NULL,
	`option_id` text,
	`text_value` text,
	`bool_value` integer,
	`answered_by` text NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `rsvp_household_answers_pk` PRIMARY KEY(`question_id`, `family_id`),
	CONSTRAINT `fk_rsvp_household_answers_family_id_families_id_fk` FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_rsvp_household_answers_question_id_event_id_rsvp_questions_id_event_id_fk` FOREIGN KEY (`question_id`,`event_id`) REFERENCES `rsvp_questions`(`id`,`event_id`) ON DELETE CASCADE,
	CONSTRAINT `fk_rsvp_household_answers_question_id_option_id_rsvp_question_options_question_id_id_fk` FOREIGN KEY (`question_id`,`option_id`) REFERENCES `rsvp_question_options`(`question_id`,`id`),
	CONSTRAINT "rsvp_household_answers_answered_by_ck" CHECK(answered_by in ('guest','household','organiser')),
	CONSTRAINT "rsvp_household_answers_one_value_ck" CHECK((option_id IS NOT NULL) + (text_value IS NOT NULL) + (bool_value IS NOT NULL) = 1)
);
--> statement-breakpoint
CREATE TABLE `rsvp_question_options` (
	`id` text PRIMARY KEY NOT NULL,
	`question_id` text NOT NULL,
	`label` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`retired_at` integer,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_rsvp_question_options_question_id_rsvp_questions_id_fk` FOREIGN KEY (`question_id`) REFERENCES `rsvp_questions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `rsvp_questions` (
	`id` text PRIMARY KEY NOT NULL,
	`wedding_id` text NOT NULL,
	`event_id` text NOT NULL,
	`kind` text NOT NULL,
	`scope` text NOT NULL,
	`prompt` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`rev` integer DEFAULT 0 NOT NULL,
	`retired_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_rsvp_questions_event_id_wedding_id_events_id_wedding_id_fk` FOREIGN KEY (`event_id`,`wedding_id`) REFERENCES `events`(`id`,`wedding_id`) ON DELETE CASCADE,
	CONSTRAINT "rsvp_questions_kind_ck" CHECK(kind in ('text','single_choice','yes_no','meal')),
	CONSTRAINT "rsvp_questions_scope_ck" CHECK(scope in ('person','household')),
	CONSTRAINT "rsvp_questions_meal_scope_ck" CHECK(kind <> 'meal' OR scope = 'person')
);
--> statement-breakpoint
CREATE INDEX `rsvp_answers_guest_event_idx` ON `rsvp_answers` (`guest_id`,`event_id`);--> statement-breakpoint
CREATE INDEX `rsvp_answers_event_idx` ON `rsvp_answers` (`event_id`);--> statement-breakpoint
CREATE INDEX `rsvp_household_answers_family_idx` ON `rsvp_household_answers` (`family_id`);--> statement-breakpoint
CREATE INDEX `rsvp_household_answers_event_idx` ON `rsvp_household_answers` (`event_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `rsvp_question_options_question_id_uniq` ON `rsvp_question_options` (`question_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `rsvp_questions_event_id_uniq` ON `rsvp_questions` (`event_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `rsvp_questions_one_live_meal_per_event` ON `rsvp_questions` (`event_id`) WHERE kind = 'meal' AND retired_at IS NULL;--> statement-breakpoint
CREATE INDEX `rsvp_questions_wedding_idx` ON `rsvp_questions` (`wedding_id`);