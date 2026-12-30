-- The city an event is in, and the country that city is in. An event has both
-- or neither, so half a pair cannot be stored, nor can a blank city. Every event
-- starts with neither.
--
-- Both columns are nullable, so a Worker from before this file reads and writes
-- events as it did.
ALTER TABLE `events` ADD `city` text;
--> statement-breakpoint
ALTER TABLE `events` ADD `country` text CONSTRAINT `events_country_ck` CHECK(country IS NULL OR country GLOB '[A-Z][A-Z]') CONSTRAINT `events_city_country_ck` CHECK((city IS NULL) = (country IS NULL) AND trim(city) <> '');
