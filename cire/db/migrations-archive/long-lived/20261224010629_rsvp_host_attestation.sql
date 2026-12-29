-- A host's confirmation that a guest agreed, kept beside the consent record the
-- guest or their household made: when, on which wording, and which host. A reply
-- holds one only while its own record is the guest's or the household's, so every
-- reply stored before this file holds NULL in all three. A Worker before it reads
-- and writes none of the three: once a host's record exists, it may replace or
-- clear the record beside it and leave that one alone, which the daily run then
-- clears, and it counts only the first record as consent.
ALTER TABLE `rsvps` ADD `host_attested_at` integer;
--> statement-breakpoint
ALTER TABLE `rsvps` ADD `host_attested_version` text;
--> statement-breakpoint
ALTER TABLE `rsvps` ADD `host_attested_by_osn_profile_id` text;
