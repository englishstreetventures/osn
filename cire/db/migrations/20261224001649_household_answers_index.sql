-- A reply reads its household's answers at one event, so the index names both.
-- A lookup by household alone still uses it, as its first column. Nothing looks
-- answers up by event alone, and the delete of a question or its event finds its
-- answers by the primary key.
CREATE INDEX `rsvp_household_answers_family_event_idx` ON `rsvp_household_answers` (`family_id`, `event_id`);--> statement-breakpoint
DROP INDEX `rsvp_household_answers_family_idx`;--> statement-breakpoint
DROP INDEX `rsvp_household_answers_event_idx`;
