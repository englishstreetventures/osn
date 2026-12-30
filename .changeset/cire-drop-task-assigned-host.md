---
"@cire/db": patch
"@cire/api": patch
"@cire/host": patch
---

Drop `tasks.assigned_host_id` and its index, which nothing has used since a task could have several holders. The organiser portal no longer reads the old one-assignee task shape.
