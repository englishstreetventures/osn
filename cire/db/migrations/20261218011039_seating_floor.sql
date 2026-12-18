-- Seating floor: the room a plan is laid out in, each table's shape and place
-- in it, each guest's chair, and the room's features (dance floor, stage, bar,
-- doors). Every column is nullable or has a default, so a Worker before this
-- file reads and writes as it did.
--
-- Value lists and centimetre bounds on the parent tables are trigger pairs,
-- not CHECKs, so a later file can widen them without rebuilding a table.
ALTER TABLE `seating_plans` ADD `room_ratio` text DEFAULT '3:2' NOT NULL;
--> statement-breakpoint
ALTER TABLE `seating_plans` ADD `room_width_cm` integer;
--> statement-breakpoint
ALTER TABLE `seating_plans` ADD `room_length_cm` integer;
--> statement-breakpoint
ALTER TABLE `seating_tables` ADD `kind` text DEFAULT 'round' NOT NULL;
--> statement-breakpoint
ALTER TABLE `seating_tables` ADD `x_cm` integer;
--> statement-breakpoint
ALTER TABLE `seating_tables` ADD `y_cm` integer;
--> statement-breakpoint
ALTER TABLE `seating_tables` ADD `rotation` integer DEFAULT 0 NOT NULL CONSTRAINT `seating_tables_rotation_ck` CHECK(rotation BETWEEN 0 AND 359);
--> statement-breakpoint
-- Chairs on side A of a long table. Readers clamp it to the capacity, so a
-- capacity a Worker before this file writes moves no guest across the table.
ALTER TABLE `seating_tables` ADD `seats_a` integer CONSTRAINT `seating_tables_seats_a_ck` CHECK(seats_a IS NULL OR seats_a BETWEEN 0 AND 100);
--> statement-breakpoint
-- A random id per chair-count change: its later statements run only where
-- this request's first statement wrote it.
ALTER TABLE `seating_tables` ADD `renumber_token` text;
--> statement-breakpoint
-- The guest's chair at their table, from 0, clockwise. NULL, or a chair at or
-- past the capacity, is "at the table, no chair yet".
ALTER TABLE `seating_assignments` ADD `seat` integer CONSTRAINT `seating_assignments_seat_ck` CHECK(seat IS NULL OR seat >= 0);
--> statement-breakpoint
CREATE TABLE `seating_features` (
	`id` text PRIMARY KEY NOT NULL,
	`wedding_id` text NOT NULL,
	`plan_id` text NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`x_cm` integer NOT NULL,
	`y_cm` integer NOT NULL,
	`rotation` integer DEFAULT 0 NOT NULL,
	`width_cm` integer NOT NULL,
	`length_cm` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`wedding_id`) REFERENCES `weddings`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`plan_id`) REFERENCES `seating_plans`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT `seating_features_kind_ck` CHECK(kind in ('dance','stage','bar','doors')),
	CONSTRAINT `seating_features_name_ck` CHECK(length(name) BETWEEN 1 AND 80),
	CONSTRAINT `seating_features_position_ck` CHECK(x_cm BETWEEN 0 AND 12000 AND y_cm BETWEEN 0 AND 12000),
	CONSTRAINT `seating_features_rotation_ck` CHECK(rotation BETWEEN 0 AND 359),
	CONSTRAINT `seating_features_size_ck` CHECK(width_cm BETWEEN 50 AND 12000 AND length_cm BETWEEN 50 AND 12000)
);
--> statement-breakpoint
CREATE INDEX `seating_features_plan_idx` ON `seating_features` (`plan_id`);
--> statement-breakpoint
CREATE INDEX `seating_features_wedding_idx` ON `seating_features` (`wedding_id`);
--> statement-breakpoint
-- Give every guest already seated a chair, in the chart's order, up to the
-- table's capacity. A guest past it keeps no chair. Before the triggers, so
-- the backfill is not checked row by row.
UPDATE `seating_assignments` SET `seat` = seat_ranked.n
FROM (
	SELECT seat_row.table_id AS table_id, seat_row.guest_id AS guest_id,
		row_number() OVER (
			PARTITION BY seat_row.table_id
			ORDER BY seat_family.family_name, seat_guest.family_id, seat_guest.sort_order, seat_guest.id
		) - 1 AS n
	FROM `seating_assignments` seat_row
	JOIN `guests` seat_guest ON seat_guest.id = seat_row.guest_id
	JOIN `families` seat_family ON seat_family.id = seat_guest.family_id
) AS seat_ranked
WHERE `seating_assignments`.`table_id` = seat_ranked.table_id
	AND `seating_assignments`.`guest_id` = seat_ranked.guest_id
	AND seat_ranked.n < (SELECT seat_cap.capacity FROM `seating_tables` seat_cap WHERE seat_cap.id = `seating_assignments`.`table_id`);
--> statement-breakpoint
CREATE TRIGGER `seating_plans_room_known` BEFORE INSERT ON `seating_plans`
WHEN NEW.`room_ratio` NOT IN ('1:1', '4:3', '3:2', '16:9', '2:1')
	OR (NEW.`room_width_cm` IS NULL) <> (NEW.`room_length_cm` IS NULL)
	OR NEW.`room_width_cm` NOT BETWEEN 400 AND 12000
	OR NEW.`room_length_cm` NOT BETWEEN 400 AND 12000
BEGIN
	SELECT RAISE(ABORT, 'seating room is not a known size');
END;
--> statement-breakpoint
CREATE TRIGGER `seating_plans_room_known_update` BEFORE UPDATE OF `room_ratio`, `room_width_cm`, `room_length_cm` ON `seating_plans`
WHEN (NEW.`room_ratio` IS NOT OLD.`room_ratio` OR NEW.`room_width_cm` IS NOT OLD.`room_width_cm` OR NEW.`room_length_cm` IS NOT OLD.`room_length_cm`)
	AND (NEW.`room_ratio` NOT IN ('1:1', '4:3', '3:2', '16:9', '2:1')
	OR (NEW.`room_width_cm` IS NULL) <> (NEW.`room_length_cm` IS NULL)
	OR NEW.`room_width_cm` NOT BETWEEN 400 AND 12000
	OR NEW.`room_length_cm` NOT BETWEEN 400 AND 12000)
BEGIN
	SELECT RAISE(ABORT, 'seating room is not a known size');
END;
--> statement-breakpoint
CREATE TRIGGER `seating_tables_layout_known` BEFORE INSERT ON `seating_tables`
WHEN NEW.`kind` NOT IN ('round', 'long', 'top')
	OR (NEW.`kind` = 'long' AND NEW.`seats_a` IS NULL)
	OR (NEW.`x_cm` IS NULL) <> (NEW.`y_cm` IS NULL)
	OR NEW.`x_cm` NOT BETWEEN 0 AND 12000
	OR NEW.`y_cm` NOT BETWEEN 0 AND 12000
BEGIN
	SELECT RAISE(ABORT, 'seating table layout is not a known shape or place');
END;
--> statement-breakpoint
CREATE TRIGGER `seating_tables_layout_known_update` BEFORE UPDATE OF `kind`, `seats_a`, `x_cm`, `y_cm` ON `seating_tables`
WHEN (NEW.`kind` IS NOT OLD.`kind` OR NEW.`seats_a` IS NOT OLD.`seats_a` OR NEW.`x_cm` IS NOT OLD.`x_cm` OR NEW.`y_cm` IS NOT OLD.`y_cm`)
	AND (NEW.`kind` NOT IN ('round', 'long', 'top')
	OR (NEW.`kind` = 'long' AND NEW.`seats_a` IS NULL)
	OR (NEW.`x_cm` IS NULL) <> (NEW.`y_cm` IS NULL)
	OR NEW.`x_cm` NOT BETWEEN 0 AND 12000
	OR NEW.`y_cm` NOT BETWEEN 0 AND 12000)
BEGIN
	SELECT RAISE(ABORT, 'seating table layout is not a known shape or place');
END;
--> statement-breakpoint
CREATE TRIGGER `seating_features_plan_of_wedding` BEFORE INSERT ON `seating_features`
WHEN NOT EXISTS (
	SELECT 1 FROM `seating_plans` seat_feature_plan
	WHERE seat_feature_plan.id = NEW.`plan_id` AND seat_feature_plan.wedding_id = NEW.`wedding_id`
)
BEGIN
	SELECT RAISE(ABORT, 'seating feature plan is not a plan of its wedding');
END;
--> statement-breakpoint
CREATE TRIGGER `seating_features_plan_of_wedding_update` BEFORE UPDATE OF `plan_id`, `wedding_id` ON `seating_features`
WHEN NOT EXISTS (
	SELECT 1 FROM `seating_plans` seat_feature_plan
	WHERE seat_feature_plan.id = NEW.`plan_id` AND seat_feature_plan.wedding_id = NEW.`wedding_id`
)
BEGIN
	SELECT RAISE(ABORT, 'seating feature plan is not a plan of its wedding');
END;
--> statement-breakpoint
-- One guest per chair. The API's own WHEREs refuse first; this is the backstop.
CREATE TRIGGER `seating_assignments_one_per_chair` AFTER INSERT ON `seating_assignments`
WHEN NEW.`seat` IS NOT NULL AND EXISTS (
	SELECT 1 FROM `seating_assignments` seat_other
	WHERE seat_other.table_id = NEW.`table_id` AND seat_other.seat = NEW.`seat` AND seat_other.guest_id <> NEW.`guest_id`
)
BEGIN
	SELECT RAISE(ABORT, 'seating chair is taken');
END;
--> statement-breakpoint
CREATE TRIGGER `seating_assignments_one_per_chair_update` AFTER UPDATE OF `seat` ON `seating_assignments`
WHEN NEW.`seat` IS NOT NULL AND EXISTS (
	SELECT 1 FROM `seating_assignments` seat_other
	WHERE seat_other.table_id = NEW.`table_id` AND seat_other.seat = NEW.`seat` AND seat_other.guest_id <> NEW.`guest_id`
)
BEGIN
	SELECT RAISE(ABORT, 'seating chair is taken');
END;
--> statement-breakpoint
-- A Worker before this file moves a guest by table alone, carrying their
-- chair over. Where that chair is taken, or past the new table's capacity,
-- the guest arrives with no chair rather than the move failing.
CREATE TRIGGER `seating_assignments_move_drops_chair` AFTER UPDATE OF `table_id` ON `seating_assignments`
WHEN NEW.`seat` IS NOT NULL AND NEW.`seat` IS OLD.`seat` AND NEW.`table_id` IS NOT OLD.`table_id` AND (
	NEW.`seat` >= (SELECT seat_moved_to.capacity FROM `seating_tables` seat_moved_to WHERE seat_moved_to.id = NEW.`table_id`)
	OR EXISTS (
		SELECT 1 FROM `seating_assignments` seat_other
		WHERE seat_other.table_id = NEW.`table_id` AND seat_other.seat = NEW.`seat` AND seat_other.guest_id <> NEW.`guest_id`
	)
)
BEGIN
	UPDATE `seating_assignments` SET `seat` = NULL WHERE `table_id` = NEW.`table_id` AND `guest_id` = NEW.`guest_id`;
END;
