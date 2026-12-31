UPDATE `rsvps` SET `submitted_via_link` = 0 WHERE `submitted_via_link` = 1 AND (`submitted_by_guest_id` IS NULL OR `submitted_by_guest_id` NOT IN (SELECT `guest_id` FROM `guest_account_links`));
