-- A no stores no dietary requirement. Replies declined before that was so may
-- still hold one: empty its text and picks. No other status is written, and a
-- second run changes nothing.
UPDATE `rsvps`
SET `dietary` = '', `dietary_presets` = ''
WHERE `status` = 'declined' AND (`dietary` <> '' OR `dietary_presets` <> '');
--> statement-breakpoint
-- Then the consent record of every no goes whole, unless it is on a wording that
-- names answers and one is still held under it: the guest's own, or, for anyone
-- but a plus-one, their household's at that event. With a record on such a
-- wording gone, `consent_source` names who wrote the reply, as it does wherever
-- the Worker drops one: an organiser, the household for its plus-one, or the
-- guest. After a dietary-only record it stays, since those go back to before a
-- reply said which organiser wrote it.
UPDATE `rsvps`
SET `dietary_consent_version` = NULL, `dietary_consent_at` = NULL, `dietary_attested_by_osn_profile_id` = NULL,
	`consent_source` = CASE
		WHEN `dietary_consent_version` IN ('2026-12-15', 'inviter-2026-12-15', 'organiser-2026-12-15', 'organiser-plus-one-2026-12-15') THEN CASE
			WHEN `recorded_by_osn_profile_id` IS NOT NULL THEN 'organiser_attested'
			WHEN EXISTS (SELECT 1 FROM `guests` WHERE `guests`.`id` = `rsvps`.`guest_id` AND `guests`.`plus_one_of_guest_id` IS NOT NULL) THEN 'inviter_attested'
			ELSE 'guest'
		END
		ELSE `consent_source`
	END
WHERE `status` = 'declined'
	AND (`dietary_consent_version` IS NOT NULL OR `dietary_consent_at` IS NOT NULL OR `dietary_attested_by_osn_profile_id` IS NOT NULL)
	AND (
		`dietary_consent_version` IS NULL
		OR `dietary_consent_version` NOT IN ('2026-12-15', 'inviter-2026-12-15', 'organiser-2026-12-15', 'organiser-plus-one-2026-12-15')
		OR NOT (
			EXISTS (
				SELECT 1 FROM `rsvp_answers`
				WHERE `rsvp_answers`.`guest_id` = `rsvps`.`guest_id` AND `rsvp_answers`.`event_id` = `rsvps`.`event_id`
			)
			OR EXISTS (
				SELECT 1 FROM `rsvp_household_answers`
				INNER JOIN `guests` ON `guests`.`family_id` = `rsvp_household_answers`.`family_id`
				WHERE `guests`.`id` = `rsvps`.`guest_id` AND `guests`.`plus_one_of_guest_id` IS NULL AND `rsvp_household_answers`.`event_id` = `rsvps`.`event_id`
			)
		)
	);
