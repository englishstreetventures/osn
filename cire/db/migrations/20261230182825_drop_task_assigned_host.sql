-- `tasks.assigned_host_id` held a task's one assignee before `task_assignees`.
-- No serving Worker names it. SQLite refuses to drop an indexed column, so the
-- index goes first. Never rebuild `tasks`: its holder rows cascade from it.
DROP INDEX `tasks_assigned_host_idx`;
--> statement-breakpoint
ALTER TABLE `tasks` DROP COLUMN `assigned_host_id`;
